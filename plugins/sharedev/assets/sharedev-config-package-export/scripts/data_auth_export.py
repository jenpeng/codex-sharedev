#!/usr/bin/env python3
"""导出数据权限配置（共享规则组 v2 / 团队角色 / 字段共享 / 临时权限规则 / 功能开关）。

背景：数据权限的绝大部分命令是"操作中心直调"，没有本地文件通道；
只有 common-privilege 有 XML 本地文件，且该通道在部分租户未开通（报
COMMAND_NOT_FOUND Unknown subcommand "data-auth" for "sharedev access"）。
因此本脚本用 list 命令取全量，剥离租户/审计字段后落成可重放的 JSON。

用法:
  cd <enterpriseRoot> && python3 data_auth_export.py --out tenant-config/data-auth [--pages 200]

产物（均在 --out 下）:
  share-rules-v1.json        共享规则 v1（PascalCase 模型，与 v2 规则组不同套）
  share-rule-groups.json     共享规则组 v2（可重建）
  team-roles.json            团队角色（可重建；roleType 目标端自增，不写死）
  field-shares.json          字段共享规则列表
  field-shares-detail.json   字段共享规则明细（逐规则回读 rules/receives）
  temporary-privileges.json  临时权限规则（可重建）
  config-switches.json       功能开关现状（10/20 语义）
  common-privilege/          基础数据权限 XML（common-privilege pull 落盘）
  index.json                 汇总：各类数量、可用性、引用 ID 清单、不可导出项

退出码：0 = 至少成功导出 share-rule-groups/team-roles 之一；
        1 = 关键面全部失败（安装侧无法重建数据权限）。
"""
import argparse
import glob
import json
import os
import shutil
import subprocess
import sys

# 需要剥离的服务端托管/租户字段（保留业务语义字段）
AUDIT_KEYS = {'createTime', 'modifyTime', 'creator', 'modifier', 'tenantId',
              'tenant_id', 'last_modified_time', 'create_time', 'created_by', 'last_modified_by'}

# ID 前缀 → 主体类型（来自实测：0 员工 / 2 部门 / 4 角色；部门可带 _c 表示级联）
ID_PREFIX = {'0': 'employee', '2': 'department', '4': 'role', '1': 'circle', '3': 'user_group'}


def run(cmd):
    """执行 sharedev 命令，容忍前置提示行，返回 (ok, payload)。

    CLI 输出形如：
        - data-auth xxx ...
         sharedev JSON
          { ... }
    且部分命令会先打印日志再打印 JSON，因此扫描所有 '{' 起始位置逐个尝试。
    """
    try:
        p = subprocess.run(cmd, capture_output=True, text=True, timeout=600)
    except subprocess.TimeoutExpired:
        return False, {'error': 'timeout'}
    text = (p.stdout or '') + (p.stderr or '')
    payload = None
    decoder = json.JSONDecoder()
    for i, ch in enumerate(text):
        if ch != '{':
            continue
        try:
            obj, _ = decoder.raw_decode(text[i:])
        except json.JSONDecodeError:
            continue
        if isinstance(obj, dict) and 'success' in obj:
            payload = obj
            break
    if payload is None:
        return False, {'error': text.strip()[:400] or 'no output'}
    return bool(payload.get('success')), payload


def strip_audit(item):
    return {k: v for k, v in item.items() if k not in AUDIT_KEYS}


def parse_entity_ids(ids):
    """把 '0_1000' / '2_999999_c' / '4_<roleCode>' 拆成结构化引用。

    返回 (typed, unknown_prefixes)。typed 形如
    [{'type': 'employee', 'id': '1000', 'cascade': False}, ...]
    """
    typed, unknown = [], set()
    for raw in ids or []:
        s = str(raw)
        prefix, _, rest = s.partition('_')
        if not rest:
            unknown.add(prefix or s)
            continue
        cascade = rest.endswith('_c')
        if cascade:
            rest = rest[:-2]
        kind = ID_PREFIX.get(prefix)
        if kind is None:
            unknown.add(prefix)
            continue
        typed.append({'type': kind, 'id': rest, 'cascade': cascade})
    return typed, sorted(unknown)


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--out', default='tenant-config/data-auth')
    ap.add_argument('--pages', type=int, default=200, help='分页查询每页条数')
    args = ap.parse_args()
    out = args.out
    os.makedirs(out, exist_ok=True)

    index = {'exported': {}, 'availability': {}, 'references': {}, 'gaps': []}
    refs = {'employee': set(), 'department': set(), 'role': set(),
            'user_group': set(), 'circle': set(), 'object': set()}

    # ---------- 0. 共享规则 v1（PascalCase 模型，与 v2 规则组不同套）----------
    # v1 在部分租户"返回 OK 但静默不落地"（result:[] 且 list 恒为 0）；
    # 导出按 list 实际内容为准，不因 upsert 的历史假成功而臆造数据。
    # 实测 v1 list 的真实字段（不是 shareIds/receiveIds）：
    #   ObjectDescribeApiName(单数) / PermissionType / basedType / receiveDeptCascade
    #   DataSourceType + DataSourceID（来源） / TargetType + TargetID（接收） / SharedEntity
    # DataSourceType 实测 1=员工 2=部门 4=角色（与 v2 字符串前缀 0/2/4 是两套编码，不能混用）。
    V1_ENTITY_TYPE = {1: 'employee', 2: 'department', 4: 'role'}

    def v1_ref(type_code, entity_id, cascade=0):
        """把 v1 的 Type+ID 转成 typed ref；未知类型返回 (None, 原因)。"""
        if not entity_id:
            return None, 'empty_id'
        if str(entity_id) == '__NOT_EXIST_ROLE__':
            return None, 'dangling_role'
        kind = V1_ENTITY_TYPE.get(int(type_code)) if str(type_code).isdigit() else None
        if kind is None:
            return None, f'unknown_type_{type_code}'
        return {'type': kind, 'id': str(entity_id), 'cascade': bool(cascade)}, None

    share_rules_v1, v1_pages = [], 1
    while True:
        ok, p = run(['sharedev', 'data-auth', 'data-share-rule-list',
                     '--page-number', str(v1_pages), '--page-size', str(args.pages)])
        if not ok:
            index['availability']['share_rules_v1'] = 'failed: ' + str(p.get('error'))[:160]
            index['gaps'].append({
                'type': 'endpoint_unavailable',
                'scope': 'share_rule_v1',
                'action': 'data-share-rule-list 查询失败，v1 共享规则无法导出',
            })
            break
        data = p.get('data') or {}
        batch = data.get('SharedObjectInfos') or []
        for r in batch:
            item = strip_audit(r)
            # SharedEntity 是源端规则记录 id，跨租户无意义：改名仅作追溯
            item['sourceSharedEntityId'] = r.get('SharedEntity')
            item.pop('SharedEntity', None)
            # 对象统一成数组，兼容安装侧读 ObjectDescribeApiNames
            objs = r.get('ObjectDescribeApiNames') or (
                [r['ObjectDescribeApiName']] if r.get('ObjectDescribeApiName') else [])
            if objs:
                item['ObjectDescribeApiNames'] = objs
                for e in objs:
                    refs['object'].add(e)
            # 来源 / 接收
            src, src_err = v1_ref(r.get('DataSourceType'), r.get('DataSourceID'))
            tgt, tgt_err = v1_ref(r.get('TargetType'), r.get('TargetID'), r.get('receiveDeptCascade') or 0)
            if src:
                item['sourceRef'] = src
                refs[src['type']].add(src['id'])
            if tgt:
                item['targetRef'] = tgt
                refs[tgt['type']].add(tgt['id'])
            for err, raw, side in ((src_err, r.get('DataSourceID'), 'source'),
                                   (tgt_err, r.get('TargetID'), 'target')):
                if err and err != 'empty_id':
                    index['gaps'].append({
                        'type': 'dangling_ref' if err == 'dangling_role' else 'unknown_id_type',
                        'scope': 'share_rule_v1', 'side': side,
                        'value': raw, 'reason': err,
                        'action': '源端引用的主体已删除或类型未实测；安装侧跳过该条，需人工确认',
                    })
            share_rules_v1.append(item)
        total = (data.get('Page') or {}).get('TotalCount', len(share_rules_v1))
        if len(share_rules_v1) >= total or not batch:
            break
        v1_pages += 1
    if 'share_rules_v1' not in index['availability']:
        index['availability']['share_rules_v1'] = 'ok'
    with open(f'{out}/share-rules-v1.json', 'w') as f:
        json.dump(share_rules_v1, f, ensure_ascii=False, indent=2)
    index['exported']['share_rules_v1'] = len(share_rules_v1)

    # ---------- 1. 共享规则组 v2 ----------
    groups, failed = [], False
    page = 1
    while True:
        ok, p = run(['sharedev', 'data-auth', 'data-share-rule-group-list',
                     '--page-number', str(page), '--page-size', str(args.pages)])
        if not ok:
            failed = True
            index['availability']['share_rule_groups'] = 'failed: ' + str(p.get('error'))[:160]
            break
        data = p.get('data') or {}
        batch = data.get('SharedGroupInfos') or []
        for g in batch:
            item = strip_audit(g)
            # groupId 由服务端生成且跨租户无意义：改名为 sourceGroupId 仅作追溯线索
            item['sourceGroupId'] = g.get('groupId')
            item.pop('groupId', None)
            item['shareRefs'], u1 = parse_entity_ids(g.get('shareIds'))
            item['receiveRefs'], u2 = parse_entity_ids(g.get('receiveIds'))
            if u1 or u2:
                index['gaps'].append({
                    'type': 'unknown_id_prefix',
                    'scope': 'share_rule_group',
                    'groupId': g.get('groupId'),
                    'prefixes': sorted(set(u1) | set(u2)),
                    'action': '人工确认该前缀对应主体类型后补入 ID_PREFIX',
                })
            for r in item['shareRefs'] + item['receiveRefs']:
                if r['type'] in refs:
                    refs[r['type']].add(r['id'])
            for e in g.get('entityIds') or []:
                refs['object'].add(e)
            groups.append(item)
        total = (data.get('Page') or {}).get('TotalCount', len(groups))
        if len(groups) >= total or not batch:
            break
        page += 1
    if not failed:
        index['availability']['share_rule_groups'] = 'ok'
    with open(f'{out}/share-rule-groups.json', 'w') as f:
        json.dump(groups, f, ensure_ascii=False, indent=2)
    index['exported']['share_rule_groups'] = len(groups)

    # ---------- 2. 团队角色 ----------
    ok, p = run(['sharedev', 'data-auth', 'team-role-list'])
    team_roles = []
    if ok:
        for r in (p.get('data') or {}).get('teamRoleList') or []:
            item = strip_audit(r)
            item.pop('id', None)          # 服务端 id 不复用
            # roleType 目标端自增，不写死；保留作为源端线索
            item['sourceRoleType'] = r.get('roleType')
            for e in r.get('entityIds') or []:
                if e != '0':              # 0 = 全部对象
                    refs['object'].add(e)
            team_roles.append(item)
        index['availability']['team_roles'] = 'ok'
    else:
        index['availability']['team_roles'] = 'failed: ' + str(p.get('error'))[:160]
    with open(f'{out}/team-roles.json', 'w') as f:
        json.dump(team_roles, f, ensure_ascii=False, indent=2)
    index['exported']['team_roles'] = len(team_roles)

    # ---------- 3. 字段共享 ----------
    ok, p = run(['sharedev', 'data-auth', 'data-field-share-list',
                 '--out-receive', 'false', '--describe-api-name', '-1',
                 '--permission', '-1', '--status', '-1',
                 '--page-number', '1', '--page-size', str(args.pages)])
    field_shares = []
    if ok:
        for r in (p.get('data') or {}).get('SharedObjectInfos') or []:
            field_shares.append(strip_audit(r))
        index['availability']['field_shares'] = 'ok'
    else:
        index['availability']['field_shares'] = 'failed: ' + str(p.get('error'))[:160]
        index['gaps'].append({
            'type': 'endpoint_unavailable',
            'scope': 'field_share',
            'action': '该租户字段共享接口不可用（create 常返 HTTP 500），无法导出',
        })
    with open(f'{out}/field-shares.json', 'w') as f:
        json.dump(field_shares, f, ensure_ascii=False, indent=2)
    index['exported']['field_shares'] = len(field_shares)

    # ---------- 3b. 字段共享明细（逐规则回读 rules/receives，供安装侧重建）----------
    # list 只给规则头，真正的字段条件组与接收人需要 detail 才拿得到。
    field_shares_detail, detail_fail = [], []
    for r in field_shares:
        code = r.get('ruleCode') or r.get('ruleCodes') or r.get('rule_code')
        obj = r.get('entityId') or r.get('describeApiName') or r.get('describe_api_name') or r.get('objectDescribeApiName')
        if not code:
            continue
        cmd = ['sharedev', 'data-auth', 'data-field-share-detail', '--rule-codes', str(code)]
        if obj:
            cmd += ['--describe-api-name', obj]
        okd, pd = run(cmd)
        if not okd:
            detail_fail.append(f'{code}: {str(pd.get("error"))[:120]}')
            continue
        infos = (pd.get('data') or {}).get('SharedObjectInfos') or []
        for info in infos:
            field_shares_detail.append({
                'sourceRuleCode': code,
                'describeApiName': obj,
                **strip_audit(info),
            })
    if detail_fail:
        index['gaps'].append({
            'type': 'detail_partial', 'scope': 'field_share',
            'detail': detail_fail[:5], 'count': len(detail_fail),
            'action': '部分字段共享规则明细查询失败，安装侧只能按列表头重建或人工补全',
        })
    with open(f'{out}/field-shares-detail.json', 'w') as f:
        json.dump(field_shares_detail, f, ensure_ascii=False, indent=2)
    index['exported']['field_shares_detail'] = len(field_shares_detail)

    # ---------- 4. 临时权限规则 ----------
    # 实测坑：data-available-object-list 返回 174 个对象，但不含 AccountObj/ContactObj
    # （内置对象被排除），逐个查会漏掉真实配置。改为「可选对象清单 ∪ dev-metadata 对象
    # ∪ 已知内置对象」，且对每个对象做一次全量查询。
    ok_obj, p = run(['sharedev', 'data-auth', 'data-available-object-list'])
    candidates = []
    if ok_obj:
        for o in (p.get('data') or {}).get('objects') or []:
            name = o.get('api_name') or o.get('store_table_name')
            if name:
                candidates.append(name)
    # 补：本地 dev-metadata 全量对象（含 AccountObj/ContactObj 等内置对象）
    dm_dir = os.path.join('.sharedev', 'dev-metadata', 'objects')
    if os.path.isdir(dm_dir):
        for f in glob.glob(os.path.join(dm_dir, '*.md')):
            candidates.append(os.path.basename(f)[:-3])
    # 补：临时权限常见内置对象兜底（防止 dev-metadata 未下载）
    candidates += ['AccountObj', 'ContactObj', 'LeadsObj', 'NewOpportunityObj', 'SalesOrderObj']
    seen, ordered = set(), []
    for c in candidates:
        if c and c not in seen:
            seen.add(c); ordered.append(c)
    temp_rules, temp_failed = [], False
    for obj in ordered:
        ok, p = run(['sharedev', 'data-auth', 'data-temporary-privilege-list', '--api-name', obj])
        if not ok:
            temp_failed = True
            continue
        data = p.get('data') or {}
        # 兼容单对象 config 与列表两种回包
        items = data.get('configs') or data.get('list') or ([data['config']] if data.get('config') else [])
        for c in items:
            if not isinstance(c, dict):
                continue
            item = strip_audit(c)
            item['apiName'] = c.get('apiName') or obj
            temp_rules.append(item)
    if temp_failed and not temp_rules:
        index['availability']['temporary_privileges'] = 'failed: 后端拒绝 data-temporary-privilege-list'
        index['gaps'].append({
            'type': 'endpoint_unavailable',
            'scope': 'temporary_privilege',
            'action': 'data-temporary-privilege-list 后端拒绝，无法枚举规则；如需迁移请回源手工记录',
        })
    else:
        index['availability']['temporary_privileges'] = 'ok'
    with open(f'{out}/temporary-privileges.json', 'w') as f:
        json.dump(temp_rules, f, ensure_ascii=False, indent=2)
    index['exported']['temporary_privileges'] = len(temp_rules)

    # ---------- 5. 功能开关 ----------
    ok, p = run(['sharedev', 'data-auth', 'data-auth-config-query'])
    switches = (p.get('data') or {}) if ok else {}
    if ok:
        index['availability']['config_switches'] = 'ok'
    else:
        index['availability']['config_switches'] = 'failed: ' + str(p.get('error'))[:160]
    with open(f'{out}/config-switches.json', 'w') as f:
        json.dump(switches, f, ensure_ascii=False, indent=2)
    index['exported']['config_switches'] = len(switches)

    # ---------- 6. 基础数据权限（XML 通道优先，不可用时降级为 list）----------
    # 实测坑：common-privilege pull 的 XML 写在 **cwd 的 tenant-config/data-auth/common-privilege/**，
    # 不是 --out；而且命令成功时也可能没有 JSON 回包，run() 会判 False。
    # 因此判据改为「cwd 产物目录有 XML」，再把目录归位到导出目录，最后清理 cwd 残留。
    cp_dir = f'{out}/common-privilege'
    cwd_cp_dir = os.path.join('tenant-config', 'data-auth', 'common-privilege')
    run(['sharedev', 'data-auth', 'common-privilege', 'pull', '--all'])
    pulled = glob.glob(os.path.join(cwd_cp_dir, '*.xml'))
    if pulled:
        os.makedirs(cp_dir, exist_ok=True)
        for src in pulled:
            shutil.copy2(src, os.path.join(cp_dir, os.path.basename(src)))
        index['availability']['common_privilege'] = f'ok（pull 落盘 {len(pulled)} 个 XML，已归位导出目录）'
        index['exported']['common_privilege'] = len(pulled)
        # 清理 cwd 残留：先确认与导出目录一致，避免误删
        if not os.listdir(os.path.join(cwd_cp_dir)) or all(
                os.path.exists(os.path.join(cp_dir, os.path.basename(f)))
                for f in glob.glob(os.path.join(cwd_cp_dir, '*.xml'))):
            shutil.rmtree(os.path.join('tenant-config', 'data-auth'), ignore_errors=True)
    else:
        # 降级：list 只读查询全量基础权限，转 JSON 供安装侧走 data-privilege-basic-save
        okL, pL = run(['sharedev', 'data-auth', 'common-privilege', 'list'])
        if okL:
            data = pL.get('data')
            rows = data if isinstance(data, list) else (data or {}).get('result') or (data or {}).get('list') or []
            basic = [strip_audit(x) for x in rows if isinstance(x, dict)]
            with open(f'{out}/common-privilege.json', 'w') as f:
                json.dump(basic, f, ensure_ascii=False, indent=2)
            index['exported']['common_privilege'] = len(basic)
            index['availability']['common_privilege'] = 'pull 不可用，已用 list 导出 %d 条（安装侧走 data-privilege-basic-save）' % len(basic)
        else:
            index['availability']['common_privilege'] = 'unavailable: ' + str(pL.get('error'))[:160]
            index['gaps'].append({
                'type': 'channel_unavailable',
                'scope': 'common_privilege',
                'action': 'common-privilege pull/list 均不可用，基础数据权限无法导出；'
                          '如需迁移，目标端用 data-privilege-basic-save 按业务清单重建',
            })

    # ---------- 7. 引用 ID 清单（安装侧映射输入）----------
    index['references'] = {k: sorted(v) for k, v in refs.items()}
    index['notes'] = [
        '所有 *Ids 字段已拆为 typed refs（type: employee/department/role/user_group/circle + id + cascade）。',
        'groupId 由服务端生成，重建时 --group-id 留空（实测：带 groupId 不会更新，只会新增或无效）。',
        '团队角色 roleType 目标端自增，重建后必须 list 读回，不可写死 sourceRoleType；'
        '且 --role-type 传的是 roleType 数值，不是 list 返回的 id（内置角色 id 每次查询都会变）。',
        '功能开关查询语义 10/20，更新需传 11/21。',
        'v1 共享规则与 v2 共享规则组是两套模型（v1 PascalCase / v2 小驼峰），分开导出、分开重建。',
        'v2 共享规则组删除必须先停用（--status 0）再 delete，直接删除返回 true 但不生效。',
    ]
    with open(f'{out}/index.json', 'w') as f:
        json.dump(index, f, ensure_ascii=False, indent=2)

    print(f'DATA-AUTH EXPORT: {out}')
    for k, v in index['exported'].items():
        print(f'  {k} = {v}')
    print('  availability:')
    for k, v in index['availability'].items():
        print(f'    {k}: {v}')
    if index['references']:
        print('  需要目标端映射的引用 ID:')
        for k, v in index['references'].items():
            if v:
                print(f'    {k}: {len(v)} 个')
    if index['gaps']:
        print(f'  gaps: {len(index["gaps"])} 项（见 index.json）')

    critical = index['availability'].get('share_rule_groups') == 'ok' or \
               index['availability'].get('team_roles') == 'ok'
    return 0 if critical else 1


if __name__ == '__main__':
    sys.exit(main())
