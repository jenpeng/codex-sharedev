#!/usr/bin/env python3
"""把配置包里的角色定义、功能权限与人员关系重建到目标租户。

输入：<packageRoot>/tenant-config/roles/roles.json
      （由 sharedev-config-package-export/scripts/role_export.py 产出）

覆盖：
  1. 自定义业务角色（roleType=2）创建 → 回读 roleCode
  2. 业务角色功能权限增量授予（increment-update-func，先查当前权限算差异）
  3. 人员关系追加（业务角色 / 管理角色），userId 经 --id-map 映射

不覆盖（如实登记，不做假动作）：
  - 预置角色（roleType=1）不可创建/改名/删除，只按 roleName 匹配后跳过；
  - 管理角色（facishare-system）没有 create/delete 接口，只处理成员关系；
  - 人员关系写 Action 在部分 CLI 版本返回 ACTION_CONFIRMATION_REQUIRED 且
    --yes 无效（实测），因此每条都做写后回读校验，未生效判 failed，
    不能凭 OK 判定成功。

用法:
  python3 role_import.py --pkg <packageRoot> --id-map idmap.json \
      [--only roles,permissions,members] [--dry-run] [--on-missing skip|fail]

idmap.json 结构：
  {"employee": {"1000": "1001"},
   "role": {"<源roleCode>": "<目标roleCode>"}}

退出码：0 = 所有启用面 completed；1 = 存在 blocked/incomplete。
"""
import argparse
import json
import os
import subprocess
import sys

BATCH_MEMBERS = 30  # 单个写 Action 关系数上限（技能规则）


def run(cmd, timeout=600):
    try:
        p = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout)
    except subprocess.TimeoutExpired:
        return False, {'error': 'timeout'}
    return parse_payload((p.stdout or '') + (p.stderr or ''))


def parse_payload(text):
    dec = json.JSONDecoder()
    for i, ch in enumerate(text):
        if ch != '{':
            continue
        try:
            obj, _ = dec.raw_decode(text[i:])
        except json.JSONDecodeError:
            continue
        if isinstance(obj, dict) and 'success' in obj:
            inner = obj.get('data')
            # 业务失败信封：data.success === false
            ok = bool(obj.get('success')) and not (
                isinstance(inner, dict) and inner.get('success') is False)
            return ok, obj
    return False, {'error': text.strip()[:400] or 'no output'}


def load_json(path, default):
    if not os.path.isfile(path):
        return default
    with open(path, encoding='utf-8') as f:
        return json.load(f)


def list_business_roles():
    ok, p = run(['sharedev', 'access', 'role', 'queryAllBusinessRoles', '--data', '{}'])
    if not ok:
        return [], str(p.get('error'))[:160]
    return (p.get('data') or {}).get('result') or [], None


def list_management_roles():
    ok, p = run(['sharedev', 'access', 'role', 'queryAllManagementRoles', '--data', '{}'])
    if not ok:
        return [], str(p.get('error'))[:160]
    return (p.get('data') or {}).get('result') or [], None


def role_permissions(role_code):
    ok, p = run(['sharedev', 'access', 'role', 'queryBusinessRolePermissions',
                 '--data', json.dumps({'roleCode': role_code}, ensure_ascii=False)])
    if not ok:
        return None
    data = p.get('data') or {}
    items = data if isinstance(data, list) else (data.get('result') or data.get('permissions') or [])
    return [x.get('funcCode') for x in items
            if isinstance(x, dict) and x.get('funcCode') and x.get('isEnabled', True)]


def role_members_business(role_code):
    ok, p = run(['sharedev', 'access', 'role', 'queryBusinessRoleMembers',
                 '--data', json.dumps({'roleCodes': [role_code]}, ensure_ascii=False)])
    if not ok:
        return None
    return [str(m.get('userId')) for m in ((p.get('data') or {}).get('result') or [])]


def map_user(uid, idmap, on_missing, log, scope):
    mapped = (idmap.get('employee') or {}).get(str(uid))
    if mapped is None:
        log.append({'scope': scope, 'type': 'unmapped_ref', 'ref': f'employee:{uid}',
                    'action': '在 --id-map 的 employee 段补充该人员映射后重跑'})
        return None
    return str(mapped)


def do_roles(pkg, idmap, on_missing, dry, log):
    """创建自定义业务角色（roleType=2），预置角色只匹配不创建。"""
    data = load_json(os.path.join(pkg, 'tenant-config/roles/roles.json'), {})
    biz = data.get('businessRoles') or []
    if not biz:
        return {'status': 'skipped', 'reason': 'no businessRoles in roles.json'}

    existing, err = list_business_roles()
    if err:
        return {'status': 'blocked', 'reason': f'queryAllBusinessRoles 失败: {err}'}
    by_name = {}
    for r in existing:
        by_name.setdefault(r.get('roleName'), []).append(r)

    created, skipped, failed = 0, 0, []
    for r in biz:
        name = r.get('roleName')
        scope = f'role[{name}]'
        if name in by_name:
            log.append({'scope': scope, 'action': 'skip-exists',
                        'targetRoleCode': by_name[name][0].get('roleCode'),
                        'targetRoleType': by_name[name][0].get('roleType')})
            skipped += 1
            continue
        if str(r.get('roleType')) == '1':
            log.append({'scope': scope, 'action': 'skip-preset',
                        'action_detail': '预置角色（roleType=1）不可创建，目标端无同名角色时只能人工处理'})
            skipped += 1
            continue
        cmd = ['sharedev', 'access', 'role', 'create',
               '--data', json.dumps({'roleName': name,
                                     'description': r.get('description') or ''},
                                    ensure_ascii=False), '--yes']
        if dry:
            print('  [dry] ' + ' '.join(cmd))
            created += 1
            continue
        ok, p = run(cmd)
        log.append({'scope': scope, 'action': 'create', 'ok': ok,
                    'response': json.dumps(p.get('data'), ensure_ascii=False)[:200]})
        if not ok:
            failed.append(scope)
            continue
        # 读回新 roleCode（服务端生成，不可写死源端值）
        after, _ = list_business_roles()
        hit = [x for x in after if x.get('roleName') == name]
        if hit:
            log.append({'scope': scope, 'action': 'readback',
                        'targetRoleCode': hit[0].get('roleCode'),
                        'targetRoleType': hit[0].get('roleType')})
            created += 1
        else:
            log.append({'scope': scope, 'action': 'readback_failed',
                        'action_detail': 'create 返回成功但 list 查不到，判失败'})
            failed.append(scope)

    status = 'completed' if not failed else 'incomplete'
    return {'status': status, 'created': created, 'skipped': skipped,
            'failed': failed[:10], 'total': len(biz)}


def resolve_target_code(src_code, src_name, idmap, target_by_name, log, scope):
    """优先用 idmap 映射；否则按 roleName 在目标端匹配。"""
    mapped = (idmap.get('role') or {}).get(str(src_code))
    if mapped:
        return str(mapped)
    if src_name and src_name in target_by_name:
        return target_by_name[src_name][0].get('roleCode')
    log.append({'scope': scope, 'type': 'unresolved_role',
                'ref': f'{src_name}({src_code})',
                'action': '该角色在目标端不存在且未映射，跳过其权限与成员'})
    return None


def do_permissions(pkg, idmap, on_missing, dry, log):
    """增量授予业务角色功能权限（先查当前权限算差异，禁止整体覆盖）。"""
    data = load_json(os.path.join(pkg, 'tenant-config/roles/roles.json'), {})
    biz = data.get('businessRoles') or []
    targets = [r for r in biz if r.get('permissions')]
    if not targets:
        return {'status': 'skipped', 'reason': '包内无角色功能权限数据'}

    existing, err = list_business_roles()
    if err:
        return {'status': 'blocked', 'reason': f'queryAllBusinessRoles 失败: {err}'}
    by_name = {}
    for r in existing:
        by_name.setdefault(r.get('roleName'), []).append(r)

    applied, skipped, failed, no_baseline = 0, 0, [], []
    for r in targets:
        scope = f"perm[{r.get('roleName')}]"
        code = resolve_target_code(r.get('sourceRoleCode'), r.get('roleName'), idmap, by_name, log, scope)
        if not code:
            skipped += 1
            continue
        want = [c for c in (r.get('permissions') or []) if c]
        cur = role_permissions(code)
        if cur is None:
            log.append({'scope': scope, 'type': 'permission_query_failed',
                        'action': 'queryBusinessRolePermissions 不可用，无法计算增量；'
                                  '该租户的权限增量能力不可用，登记为 gap'})
            no_baseline.append(scope)
            continue
        add = [c for c in want if c not in cur]
        if not add:
            log.append({'scope': scope, 'action': 'skip-uptodate', 'have': len(cur)})
            skipped += 1
            continue
        cmd = ['sharedev', 'access', 'role', 'increment-update-func',
               '--data', json.dumps({'roleCode': code, 'addFuncCodes': add},
                                    ensure_ascii=False), '--yes']
        if dry:
            print(f'  [dry] ' + ' '.join(cmd) + f'  # 新增 {len(add)} 项')
            applied += 1
            continue
        ok, p = run(cmd)
        log.append({'scope': scope, 'action': 'increment', 'ok': ok, 'added': add[:20],
                    'count': len(add)})
        if ok:
            after = role_permissions(code)
            gained = set(after or []) >= set(want)
            log.append({'scope': scope, 'action': 'verify', 'gained_all': gained})
            applied += 1 if gained else 0
            if not gained:
                failed.append(scope)
        else:
            failed.append(scope)

    status = 'completed' if not failed and not no_baseline else 'incomplete'
    out = {'status': status, 'applied': applied, 'skipped': skipped,
           'failed': failed[:10], 'total': len(targets)}
    if no_baseline:
        out['no_permission_baseline'] = no_baseline[:10]
        out['reason'] = 'queryBusinessRolePermissions 不可用，权限增量无法安全计算（禁止整体覆盖）'
    return out


def do_members(pkg, idmap, on_missing, dry, log):
    """追加人员关系（业务角色 + 管理角色），写后回读校验。"""
    data = load_json(os.path.join(pkg, 'tenant-config/roles/roles.json'), {})
    biz = data.get('businessRoles') or []
    mgmt = data.get('managementRoles') or []
    if not biz and not mgmt:
        return {'status': 'skipped', 'reason': '包内无角色成员数据'}

    existing_b, err = list_business_roles()
    existing_m, _ = list_management_roles()
    if err:
        return {'status': 'blocked', 'reason': f'queryAllBusinessRoles 失败: {err}'}
    by_name_b, by_name_m = {}, {}
    for r in existing_b:
        by_name_b.setdefault(r.get('roleName'), []).append(r)
    for r in existing_m:
        by_name_m.setdefault(r.get('roleName'), []).append(r)

    changed, skipped, failed, no_effect = 0, 0, [], []

    # ---- 业务角色成员 ----
    for r in biz:
        members = r.get('members') or []
        if not members:
            continue
        scope = f"member-b[{r.get('roleName')}]"
        code = resolve_target_code(r.get('sourceRoleCode'), r.get('roleName'), idmap, by_name_b, log, scope)
        if not code:
            skipped += 1
            continue
        cur = role_members_business(code)
        if cur is None:
            log.append({'scope': scope, 'type': 'member_query_failed'})
            failed.append(scope)
            continue
        majors = [m for m in members if m.get('major')]
        to_add = []
        for m in members:
            uid = map_user(m.get('userId'), idmap, on_missing, log, scope)
            if uid and uid not in cur:
                to_add.append((uid, bool(m.get('major'))))
        if not to_add:
            skipped += 1
            continue
        # 按 major 分流：有主角色的用 addBusinessRolesToPerson，无主角色的单角色用 addPeopleToBusinessRole
        # 这里保守处理：同一角色下统一走 addPeopleToBusinessRole（仅当该角色将成为主角色且人员无主角色）
        for uid, is_major in to_add:
            if is_major:
                cmd = ['sharedev', 'access', 'role', 'addBusinessRolesToPerson',
                       '--data', json.dumps({'userIds': [uid], 'crmRoleCodes': [code],
                                             'majorRoleCode': code}, ensure_ascii=False), '--yes']
            else:
                cmd = ['sharedev', 'access', 'role', 'addPeopleToBusinessRole',
                       '--data', json.dumps({'userIds': [uid], 'crmRoleCodes': [code],
                                             'majorRoleCode': code}, ensure_ascii=False), '--yes']
            if dry:
                print('  [dry] ' + ' '.join(cmd))
                changed += 1
                continue
            ok, p = run(cmd)
            log.append({'scope': scope, 'action': 'add-member', 'userId': uid, 'ok': ok})
            if not ok:
                failed.append(scope)
                continue
            after = role_members_business(code) or []
            if uid in after:
                changed += 1
            else:
                log.append({'scope': scope, 'action': 'silent_noop', 'userId': uid,
                            'action_detail': '写 Action 返回成功但成员未出现（--yes 可能未生效），判失败'})
                no_effect.append(scope)
                failed.append(scope)

    # ---- 管理角色成员 ----
    for r in mgmt:
        members = r.get('members') or []
        if not members:
            continue
        scope = f"member-m[{r.get('roleName')}]"
        hit = by_name_m.get(r.get('roleName'))
        if not hit:
            log.append({'scope': scope, 'type': 'unresolved_role',
                        'action': '目标端无同名管理角色，跳过'})
            skipped += 1
            continue
        code = hit[0].get('roleCode')
        okc, pc = run(['sharedev', 'access', 'role', 'queryManagementRoleMembers',
                       '--data', json.dumps({'roleCodes': [code]}, ensure_ascii=False)])
        cur = {str(x.get('userId')) for x in ((pc.get('data') or {}).get('result') or [])} if okc else set()
        for m in members:
            uid = map_user(m.get('userId'), idmap, on_missing, log, scope)
            if not uid or uid in cur:
                continue
            cmd = ['sharedev', 'access', 'role', 'addPeopleToManagementRole',
                   '--data', json.dumps({'userIds': [uid], 'systemRoleCodes': [code]},
                                        ensure_ascii=False), '--yes']
            if dry:
                print('  [dry] ' + ' '.join(cmd))
                changed += 1
                continue
            ok, p = run(cmd)
            log.append({'scope': scope, 'action': 'add-member', 'userId': uid, 'ok': ok})
            if not ok:
                failed.append(scope)
                continue
            # 管理角色写入异步：最多 3 次、间隔 2 秒复查
            import time
            seen = False
            for _ in range(3):
                time.sleep(2)
                oka, pa = run(['sharedev', 'access', 'role', 'queryManagementRoleMembers',
                               '--data', json.dumps({'roleCodes': [code]}, ensure_ascii=False)])
                now = {str(x.get('userId')) for x in ((pa.get('data') or {}).get('result') or [])} if oka else set()
                if uid in now:
                    seen = True
                    break
            if seen:
                changed += 1
            else:
                log.append({'scope': scope, 'action': 'unknown', 'userId': uid,
                            'action_detail': '管理角色写入 3 次复查仍未收敛，判 unknown'})
                failed.append(scope)

    status = 'completed' if not failed else 'incomplete'
    out = {'status': status, 'changed': changed, 'skipped': skipped,
           'failed': failed[:10]}
    if no_effect:
        out['write_ineffective'] = no_effect[:10]
        out['reason'] = '人员关系写 Action 返回成功但关系未落地（--yes 未透传），该能力在本 CLI 不可用'
    return out


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--pkg', required=True)
    ap.add_argument('--id-map', default=None)
    ap.add_argument('--only', default='roles,permissions,members')
    ap.add_argument('--on-missing', choices=['skip', 'fail'], default='skip')
    ap.add_argument('--dry-run', action='store_true')
    args = ap.parse_args()

    idmap = load_json(args.id_map, {}) if args.id_map else {}
    only = {x.strip() for x in args.only.split(',') if x.strip()}
    log, result = [], {}

    if 'roles' in only:
        result['roles'] = do_roles(args.pkg, idmap, args.on_missing, args.dry_run, log)
    if 'permissions' in only:
        result['permissions'] = do_permissions(args.pkg, idmap, args.on_missing, args.dry_run, log)
    if 'members' in only:
        result['members'] = do_members(args.pkg, idmap, args.on_missing, args.dry_run, log)

    print('ROLE IMPORT')
    for k, v in result.items():
        print(f'  {k}: {v}')
    unmapped = [e for e in log if e.get('type') in ('unmapped_ref', 'unresolved_role')]
    if unmapped:
        print(f'  未映射/未解析引用 {len(unmapped)} 条:')
        for e in unmapped[:20]:
            print(f"    - {e.get('ref')} ({e.get('scope')})")

    out_dir = os.path.join(args.pkg, 'tenant-config/roles')
    os.makedirs(out_dir, exist_ok=True)
    with open(os.path.join(out_dir, 'import-result.json'), 'w', encoding='utf-8') as f:
        json.dump({'result': result, 'log': log}, f, ensure_ascii=False, indent=2)

    bad = [k for k, v in result.items() if v.get('status') in ('blocked', 'incomplete')]
    return 1 if bad else 0


if __name__ == '__main__':
    sys.exit(main())
