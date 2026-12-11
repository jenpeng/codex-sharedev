#!/usr/bin/env python3
"""导出 CRM 业务角色与系统管理角色（定义 + 功能权限 + 人员关系）。

背景：角色维度长期被导出技能排除（"BI、角色维度、OneFlow 不覆盖"），
但角色是数据权限、布局分配、流程处理人的上游引用，跨租户迁移时缺角色
会导致引用无法解析。本脚本补齐这一面。

数据来源（sharedev access role）：
  queryAllBusinessRoles          全部 CRM 业务角色（含空角色）
  queryAllManagementRoles        全部 facishare-system 管理角色
  queryBusinessRolePermissions   单角色功能权限（仅业务角色）
  queryBusinessRoleMembers       业务角色成员（批量）
  queryManagementRoleMembers     管理角色成员（批量）

用法:
  cd <enterpriseRoot> && python3 role_export.py \
      --export-root <exportRoot> --work <workDir> [--no-permissions] [--no-members]

产物:
  <exportRoot>/tenant-config/roles/roles.json   角色定义 + 权限 + 成员
  <workDir>/_inventory/roles.json               清单与引用 ID 汇总

设计约束（全部来自实测）：
  1. roleType 1=预置角色（不可创建/改名/删除），2=自定义角色。跨租户保留
     roleType 供安装侧判断"哪些只能匹配、哪些可以重建"。
  2. 预置角色的 roleCode 由服务端生成，跨租户不可复用 → 安装侧按 roleName
     匹配；自定义角色 roleCode 同理，导出只保留 sourceRoleCode 作追溯。
  3. 功能权限只对业务角色存在；管理角色没有功能权限查询，禁止臆造。
  4. 成员关系中的 userId 是租户级 ID，必须进 references 供安装侧 ID 映射。
"""
import argparse
import json
import os
import subprocess
import sys

BATCH = 5  # 成员查询按 5 个 roleCode 一批，避免长名折行与超限


def run(cmd, timeout=600):
    try:
        p = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout)
    except subprocess.TimeoutExpired:
        return False, {'error': 'timeout'}
    text = (p.stdout or '') + (p.stderr or '')
    return parse_payload(text)


def parse_payload(text):
    """扫描所有 '{' 起始位置，取第一个 success 字段的 JSON。

    CLI 会在 JSON 前后打印提示行，且成员查询可能一次返回多段 JSON，
    因此不能用 json.loads 整体解析。
    """
    dec = json.JSONDecoder()
    for i, ch in enumerate(text):
        if ch != '{':
            continue
        try:
            obj, _ = dec.raw_decode(text[i:])
        except json.JSONDecodeError:
            continue
        if isinstance(obj, dict) and 'success' in obj:
            return bool(obj.get('success')), obj
    return False, {'error': text.strip()[:400] or 'no output'}


def collect_roles(action):
    ok, p = run(['sharedev', 'access', 'role', action, '--data', '{}'])
    if not ok:
        return [], str(p.get('error'))[:200]
    result = (p.get('data') or {}).get('result')
    if not isinstance(result, list):
        return [], 'data.result is not a list'
    return result, None


def collect_permissions(role_code):
    """查询单个业务角色的功能权限，返回已启用的 funcCode 列表。"""
    ok, p = run(['sharedev', 'access', 'role', 'queryBusinessRolePermissions',
                 '--data', json.dumps({'roleCode': role_code}, ensure_ascii=False)])
    if not ok:
        return None, str(p.get('error'))[:160]
    data = p.get('data') or {}
    items = data if isinstance(data, list) else (data.get('result') or data.get('permissions') or [])
    codes = [x.get('funcCode') for x in items if isinstance(x, dict) and x.get('funcCode') and x.get('isEnabled', True)]
    return codes, None


def collect_members(action, role_codes):
    """批量查询成员，返回 [{roleCode, userId, majorRole}]。"""
    merged, errors = [], []
    for i in range(0, len(role_codes), BATCH):
        chunk = role_codes[i:i + BATCH]
        ok, p = run(['sharedev', 'access', 'role', action,
                     '--data', json.dumps({'roleCodes': chunk}, ensure_ascii=False)])
        if not ok:
            errors.append(f'{chunk}: {str(p.get("error"))[:120]}')
            continue
        res = (p.get('data') or {}).get('result')
        if isinstance(res, list):
            merged.extend(res)
    return merged, errors


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--export-root', required=True)
    ap.add_argument('--work', required=True)
    ap.add_argument('--no-permissions', action='store_true', help='跳过功能权限查询（提速）')
    ap.add_argument('--no-members', action='store_true', help='跳过成员关系查询')
    args = ap.parse_args()

    out_dir = os.path.join(args.export_root, 'tenant-config/roles')
    inv_dir = os.path.join(args.work, '_inventory')
    os.makedirs(out_dir, exist_ok=True)
    os.makedirs(inv_dir, exist_ok=True)

    gaps, refs = [], {'employee': set(), 'role': set()}

    # ---------- 1. 业务角色 ----------
    biz_roles, biz_err = collect_roles('queryAllBusinessRoles')
    if biz_err:
        gaps.append({'scope': 'business_roles', 'type': 'query_failed', 'detail': biz_err,
                     'action': '确认 queryAllBusinessRoles 可用后重跑'})

    biz_members = []
    biz_member_errors = []
    if not args.no_members and biz_roles:
        biz_members, biz_member_errors = collect_members(
            'queryBusinessRoleMembers', [r['roleCode'] for r in biz_roles])
        for e in biz_member_errors:
            gaps.append({'scope': 'business_role_members', 'type': 'query_failed',
                         'detail': e, 'action': '确认成员查询可用后重跑'})

    member_by_role = {}
    for m in biz_members:
        member_by_role.setdefault(m.get('roleCode'), []).append({
            'userId': str(m.get('userId')),
            'major': bool(m.get('majorRole')),
        })
        if m.get('userId') is not None:
            refs['employee'].add(str(m.get('userId')))

    business = []
    perm_fail = []
    for r in biz_roles:
        code = r.get('roleCode')
        item = {
            'sourceRoleCode': code,
            'roleName': r.get('roleName'),
            'roleType': str(r.get('roleType')),
            'description': r.get('description') or '',
            'groupName': r.get('groupName') or '',
            'members': member_by_role.get(code, []),
        }
        refs['role'].add(code)
        if not args.no_permissions:
            codes, err = collect_permissions(code)
            if err:
                perm_fail.append(f'{code}: {err}')
                item['permissions'] = None
            else:
                item['permissions'] = codes
        business.append(item)

    if perm_fail:
        gaps.append({'scope': 'business_role_permissions', 'type': 'query_partial',
                     'detail': perm_fail[:5], 'count': len(perm_fail),
                     'action': '部分角色功能权限查询失败，确认 queryBusinessRolePermissions 后重跑'})

    # ---------- 2. 管理角色 ----------
    mgmt_roles, mgmt_err = collect_roles('queryAllManagementRoles')
    if mgmt_err:
        gaps.append({'scope': 'management_roles', 'type': 'query_failed', 'detail': mgmt_err,
                     'action': '确认 queryAllManagementRoles 可用后重跑'})

    mgmt_members = []
    if not args.no_members and mgmt_roles:
        mgmt_members, mgmt_member_errors = collect_members(
            'queryManagementRoleMembers', [r['roleCode'] for r in mgmt_roles])
        for e in mgmt_member_errors:
            gaps.append({'scope': 'management_role_members', 'type': 'query_failed',
                         'detail': e, 'action': '确认管理角色成员查询可用后重跑'})

    mgmt_by_role = {}
    for m in mgmt_members:
        mgmt_by_role.setdefault(m.get('roleCode'), []).append({'userId': str(m.get('userId'))})
        if m.get('userId') is not None:
            refs['employee'].add(str(m.get('userId')))

    management = []
    for r in mgmt_roles:
        code = r.get('roleCode')
        management.append({
            'sourceRoleCode': code,
            'roleName': r.get('roleName'),
            'roleType': str(r.get('roleType')),
            'description': r.get('description') or '',
            'groupName': r.get('groupName') or '',
            # 管理角色没有功能权限查询（实测 COMMAND 级差异），不写 permissions 字段
            'members': mgmt_by_role.get(code, []),
        })

    payload = {
        'businessRoles': business,
        'managementRoles': management,
    }
    with open(os.path.join(out_dir, 'roles.json'), 'w', encoding='utf-8') as f:
        json.dump(payload, f, ensure_ascii=False, indent=2)

    inventory = {
        'businessRoles': len(business),
        'managementRoles': len(management),
        'businessMembers': len(biz_members),
        'managementMembers': len(mgmt_members),
        'businessWithPermissions': sum(1 for x in business if x.get('permissions')),
        'presetBusinessRoles': sum(1 for x in business if x.get('roleType') == '1'),
        'customBusinessRoles': sum(1 for x in business if x.get('roleType') == '2'),
        'references': {k: sorted(v) for k, v in refs.items()},
        'gaps': gaps,
        'notes': [
            '预置角色（roleType=1）不可创建/改名/删除，安装侧只能按 roleName 匹配后跳过。',
            '自定义角色（roleType=2）可重建，但目标端 roleCode 由服务端重新生成。',
            '管理角色没有功能权限接口，permissions 字段不导出。',
            'members 的 userId 是租户级 ID，安装侧必须经 --id-map 映射。',
        ],
    }
    with open(os.path.join(inv_dir, 'roles.json'), 'w', encoding='utf-8') as f:
        json.dump(inventory, f, ensure_ascii=False, indent=2)

    print(f'ROLE EXPORT: {out_dir}/roles.json')
    print(f'  业务角色 {len(business)}（预置 {inventory["presetBusinessRoles"]} / 自定义 {inventory["customBusinessRoles"]}）'
          f' 管理角色 {len(management)}')
    print(f'  成员关系：业务 {len(biz_members)} / 管理 {len(mgmt_members)}')
    if not args.no_permissions:
        print(f'  已导出功能权限的业务角色：{inventory["businessWithPermissions"]}/{len(business)}')
    if gaps:
        print(f'  gaps: {len(gaps)} 项（见 _inventory/roles.json）')
    return 0 if (biz_roles or mgmt_roles) else 1


if __name__ == '__main__':
    sys.exit(main())
