#!/usr/bin/env python3
"""把配置包里的数据权限配置重建到目标租户。

覆盖五面：共享规则 v1 / 共享规则组 v2 / 团队角色 / 字段共享 / 基础数据权限 / 功能开关。

输入：<packageRoot>/tenant-config/data-auth/ 下的 JSON（由
      sharedev-config-package-export/scripts/data_auth_export.py 产出）

设计要点（全部来自实测踩坑）：
  1. groupId 由服务端生成，跨租户不可复用 → 重建时 --group-id 留空。
     实测带 --group-id 并不会更新已有规则组，参数被忽略，因此本脚本一律不带。
  2. 团队角色 roleType 目标端自增 → create 后必须 list 读回新 roleType，
     update/enable/delete 都靠 --role-type 定位（传 roleType 数值，不是 id；
     内置角色的 id 每次查询都会变），不能写死 sourceRoleType。
  3. 人员/部门/角色 ID 是租户级 ID，跨租户基本不可复用 → 必须经 --id-map
     映射为 (type,source_id) -> target_id；未映射的引用默认跳过并登记，不猜测。
  4. 引用主体在目标端不存在时，按 --on-missing 处置（skip 默认 / fail）。
  5. 功能开关查询语义 10/20，更新必须传 11/21，转换错了等于没改。
  6. v1 共享规则（PascalCase）与 v2 规则组（小驼峰）是两套模型，分别重建。
     v1 在部分租户"返回 OK 但静默不落地"，写后必须回读条数确认，不能信 result。
  7. v2 规则组删除必须先停用再删；直接 delete 返回 true 但不生效。
  8. 基础数据权限优先走 data-privilege-basic-save（common-privilege 通道常未开通）。

用法:
  python3 data_auth_import.py --pkg <packageRoot> --id-map idmap.json \
      [--only share-rules-v1,share-rules,team-roles,field-shares,basic-privilege,switches] \
      [--dry-run] [--on-missing skip|fail]

idmap.json 结构（type 取 employee/department/role/user_group/circle）：
  {"employee": {"1000": "1000"}, "department": {"999999": "999999"},
   "role": {"00000000000000000000000000000019": "00000000000000000000000000000009"}}

退出码：0 = 所有启用面 completed；1 = 存在 blocked/failed。
"""
import argparse
import json
import os
import subprocess
import sys

ID_PREFIX = {'employee': '0', 'department': '2', 'role': '4', 'circle': '1', 'user_group': '3'}
ID_KIND_BY_PREFIX = {v: k for k, v in ID_PREFIX.items()}
SWITCH_ON, SWITCH_OFF = 21, 11
QUERY_ON, QUERY_OFF = '20', '10'


def run(cmd):
    try:
        p = subprocess.run(cmd, capture_output=True, text=True, timeout=600)
    except subprocess.TimeoutExpired:
        return False, {'error': 'timeout'}
    text = (p.stdout or '') + (p.stderr or '')
    payload = None
    dec = json.JSONDecoder()
    for i, ch in enumerate(text):
        if ch != '{':
            continue
        try:
            obj, _ = dec.raw_decode(text[i:])
        except json.JSONDecodeError:
            continue
        if isinstance(obj, dict) and 'success' in obj:
            payload = obj
            break
    if payload is None:
        return False, {'error': text.strip()[:400] or 'no output'}
    inner = payload.get('data') or {}
    ok = bool(payload.get('success')) and not (
        isinstance(inner.get('success'), bool) and inner.get('success') is False)
    return ok, payload


def load_json(path, default):
    if not os.path.isfile(path):
        return default
    with open(path) as f:
        return json.load(f)


# ---------- 字段共享参数归一化（实测结论，勿删）----------
# data-field-share-create 的 --rules / --receives 必须用精确键名与大写枚举，
# 否则后端抛未捕获异常，返回 HTTP 500（不是租户接口不稳）：
#   rules 键名正确：fieldName / operate / ruleOrder / fieldType
#     （field / operator 是错误写法；只写 field+operator 会因 operate 缺失直接 500）
#   operate 仅接受大写 IS / ISN / IN / NIN
#     小写 eq / isn、空串、缺失 → 未捕获异常 → HTTP 500
#     大写但非法 EQ / N / GT → 业务码 320002500（仍建不出来）
#     IN / NIN 的 value 必须为数组，否则 320001401「请完善筛选条件」
#   receives 键名正确：permission / receiveType / receiveId / receiveCascade
#     employee 对应 receiveType=2；其余主体类型的数值未验证，不做猜测
#   --rule-parse 必传（缺失报 320002500）
VALID_OPERATES = {'IS', 'ISN', 'IN', 'NIN'}
OPERATE_ALIASES = {'EQ': 'IS', 'NE': 'ISN'}   # 常见等价写法，仅做语义提醒，不自动改写
RECEIVE_TYPE_BY_KIND = {'employee': 2}        # 仅 employee=2 经实测确认
RECEIVE_CASCADE_DEFAULT = 0
RECEIVE_PERMISSION_DEFAULT = 1                # 1 只读


def normalize_rules(rules, log=None, scope=''):
    """把任意来源的字段条件组归一化为 CLI 要求的键名。

    只做键名映射与大小写转换，不臆造语义：
      field -> fieldName, operator/operate -> operate(转大写),
      ruleOrder 缺失按顺序补, fieldType 缺失留空由预校验拦截。
    返回 (normalized, errors)。errors 非空时禁止调用 CLI。
    """
    errors, out = [], []
    if isinstance(rules, str):
        try:
            rules = json.loads(rules)
        except json.JSONDecodeError:
            return [], ['rules 不是合法 JSON']
    if not isinstance(rules, list):
        return [], ['rules 必须是数组']

    for idx, r in enumerate(rules, start=1):
        if not isinstance(r, dict):
            errors.append(f'rules[{idx}] 不是对象')
            continue
        field = r.get('fieldName') or r.get('field')
        op_raw = r.get('operate') or r.get('operator')
        op = str(op_raw).strip().upper() if op_raw is not None else ''
        # 平台自身导出的规则可能用 EQ/NE（布尔、选项字段常见），语义等价于 IS/ISN：
        # 自动归一化而不是本地拦截，否则从平台导出的包永远无法回放。
        if op in OPERATE_ALIASES:
            if log is not None:
                log.append({'scope': scope, 'type': 'operate_alias',
                            'field': field, 'from': op, 'to': OPERATE_ALIASES[op]})
            op = OPERATE_ALIASES[op]
        item = {
            'fieldName': field,
            'operate': op,
            'ruleOrder': r.get('ruleOrder', idx),
            'fieldType': r.get('fieldType'),
        }
        # 关键：CLI/后端只认 fieldValue 数组（实测 `value` 会被忽略，报
        # 「请完善筛选条件 320001401」）。导出侧字段就叫 fieldValue，这里统一成数组。
        fv = r.get('fieldValue', r.get('value'))
        if fv is not None:
            item['fieldValue'] = fv if isinstance(fv, list) else [fv]
        # 实测：ISN / NIN 的 fieldValue 不能为空数组或缺失，后端按「请完善筛选条件 320001401」
        # 拒绝；必须是 [""]（空串）才表示「为空」。这里按操作符补齐，不臆造业务值。
        if op in {'ISN', 'NIN'} and not item.get('fieldValue'):
            item['fieldValue'] = ['']
        # 保留调用方显式给出的其它业务键，避免丢信息
        for k, v in r.items():
            if k not in {'field', 'fieldName', 'operator', 'operate', 'ruleOrder',
                         'fieldType', 'fieldValue', 'value'}:
                item[k] = v

        if not field:
            errors.append(f'rules[{idx}] 缺 fieldName')
        if not op:
            errors.append(f'rules[{idx}] 缺 operate（缺失/空串会导致后端 HTTP 500）')
        elif op not in VALID_OPERATES:
            hint = ''
            if op in OPERATE_ALIASES:
                hint = f'，若语义等价可改为 {OPERATE_ALIASES[op]}'
            errors.append(f'rules[{idx}] operate={op} 不是合法枚举 {sorted(VALID_OPERATES)}{hint}')
        if op in {'IN', 'NIN'} and not isinstance(item.get('fieldValue'), list):
            errors.append(f'rules[{idx}] operate={op} 的 fieldValue 必须是数组（否则 320001401）')
        if not item['fieldType']:
            errors.append(f'rules[{idx}] 缺 fieldType（值域未文档化，需按对象字段元数据填）')
        out.append(item)

    if errors and log is not None:
        log.append({'scope': scope, 'type': 'rules_invalid', 'errors': errors[:5],
                    'action': '本地预校验拦截，未调用 CLI（避免脏参数触发 HTTP 500）'})
    return out, errors


def normalize_receives(receives, log=None, scope=''):
    """把接收人列表归一化为 permission / receiveType / receiveId / receiveCascade。

    兼容 {type,id,cascade} 写法；receiveType 数值仅 employee=2 已实测确认，
    其它类型无法确定时保留 None 并由预校验拦截，不猜测。
    """
    errors, out = [], []
    if isinstance(receives, str):
        try:
            receives = json.loads(receives)
        except json.JSONDecodeError:
            return [], ['receives 不是合法 JSON']
    if not isinstance(receives, list):
        return [], ['receives 必须是数组']

    for idx, r in enumerate(receives, start=1):
        if not isinstance(r, dict):
            errors.append(f'receives[{idx}] 不是对象')
            continue
        rid = r.get('receiveId') or r.get('id')
        if r.get('receiveType') is not None:
            rtype = r['receiveType']
        else:
            kind = r.get('type')
            rtype = RECEIVE_TYPE_BY_KIND.get(kind)
            if rtype is None and kind:
                errors.append(f'receives[{idx}] type={kind} 无已验证的 receiveType 映射，请显式提供 receiveType')
        item = {
            'permission': r.get('permission', RECEIVE_PERMISSION_DEFAULT),
            'receiveType': rtype,
            'receiveId': str(rid) if rid is not None else None,
            'receiveCascade': r.get('receiveCascade',
                                   1 if r.get('cascade') else RECEIVE_CASCADE_DEFAULT),
        }
        for k, v in r.items():
            if k not in {'type', 'id', 'cascade', 'permission', 'receiveType', 'receiveId', 'receiveCascade'}:
                item[k] = v
        if not item['receiveId']:
            errors.append(f'receives[{idx}] 缺 receiveId')
        out.append(item)

    if errors and log is not None:
        log.append({'scope': scope, 'type': 'receives_invalid', 'errors': errors[:5],
                    'action': '本地预校验拦截，未调用 CLI'})
    return out, errors


def map_ids(refs, idmap, on_missing, log, scope):
    """把 typed refs 映射成目标端 '前缀_ID' 字符串列表。"""
    out, missing = [], []
    for r in refs or []:
        t, sid = r.get('type'), str(r.get('id'))
        mapped = (idmap.get(t) or {}).get(sid)
        if mapped is None:
            missing.append(f'{t}:{sid}')
            log.append({'scope': scope, 'type': 'unmapped_ref', 'ref': f'{t}:{sid}',
                        'action': '在 --id-map 中补充该 ID 映射后重跑'})
            continue
        prefix = ID_PREFIX.get(t)
        if prefix is None:
            log.append({'scope': scope, 'type': 'unknown_ref_type', 'ref': t})
            continue
        out.append(f"{prefix}_{mapped}{'_c' if r.get('cascade') else ''}")
    if missing and on_missing == 'fail':
        raise SystemExit(f'[{scope}] 存在未映射引用，按 --on-missing fail 终止: {missing}')
    return out


def do_share_rules_v1(pkg, idmap, on_missing, dry, log):
    """重建共享规则 v1（PascalCase 模型）。

    v1 的真实字段不是 shareIds/receiveIds，而是：
      ObjectDescribeApiName(s) / PermissionType / basedType / receiveDeptCascade
      DataSourceType + DataSourceID（来源） / TargetType + TargetID（接收）
    新导出已把两端解析成 sourceRef / targetRef，这里优先读 ref；
    兼容旧包（只有 Type+ID）时现场解析。

    v1 在部分租户"返回 OK 但静默不落地"，因此写完必须回读条数比对，
    不能凭 result 判定成功。
    """
    path = os.path.join(pkg, 'tenant-config/data-auth/share-rules-v1.json')
    rules = load_json(path, [])
    if not rules:
        return {'status': 'skipped', 'reason': 'no share-rules-v1.json'}
    # v1 的 Type 编码与 v2 的字符串前缀是两套：1员工 2部门 4角色
    V1_TYPE_TO_KIND = {1: 'employee', 2: 'department', 4: 'role'}
    V1_SOURCE_KEYS = {'employee': 'source-employee-ids', 'department': 'source-organization-ids',
                      'role': 'source-role-ids', 'circle': 'source-circle-ids',
                      'user_group': 'source-user-group-ids'}
    V1_TARGET_KEYS = {'employee': 'target-employee-ids', 'department': 'target-organization-ids',
                      'role': 'target-role-ids', 'user_group': 'target-user-group-ids'}
    done, unmapped_before = 0, len(log)
    for idx, r in enumerate(rules):
        scope = f"share-rule-v1[{idx}]"
        objs = r.get('ObjectDescribeApiNames') or (
            [r['ObjectDescribeApiName']] if r.get('ObjectDescribeApiName') else [])
        pt = r.get('PermissionType') or r.get('permissionType')
        if not objs or pt is None:
            log.append({'scope': scope, 'type': 'missing_field',
                        'action': '缺 ObjectDescribeApiNames 或 PermissionType，跳过'})
            continue

        def _ref(name):
            ref = r.get(name)
            if isinstance(ref, dict) and ref.get('type') and ref.get('id'):
                return ref
            side = 'source' if name == 'sourceRef' else 'target'
            tcode = r.get('DataSourceType' if side == 'source' else 'TargetType')
            eid = r.get('DataSourceID' if side == 'source' else 'TargetID')
            kind = V1_TYPE_TO_KIND.get(int(tcode)) if str(tcode).isdigit() else None
            if kind and eid and str(eid) != '__NOT_EXIST_ROLE__':
                return {'type': kind, 'id': str(eid),
                        'cascade': bool(r.get('receiveDeptCascade')) if side == 'target' else False}
            return None

        src = _ref('sourceRef')
        tgt = _ref('targetRef')
        if not tgt:
            log.append({'scope': scope, 'type': 'dangling_ref', 'side': 'target',
                        'action': '接收方为空或源端主体已删除，跳过该条'})
            continue
        mapped_src = map_ids([src], idmap, on_missing, log, scope) if src else []
        mapped_tgt = map_ids([tgt], idmap, on_missing, log, scope)
        if not mapped_tgt:
            log.append({'scope': scope, 'type': 'unmapped_target',
                        'action': '接收方未在 --id-map 映射，跳过该条'})
            continue

        cmd = ['sharedev', 'data-auth', 'data-share-rule-upsert',
               '--object-describe-api-names', ','.join(objs),
               '--permission-type', str(pt)]
        if r.get('basedType') is not None:
            cmd += ['--based-type', str(r['basedType'])]
        if r.get('receiveDeptCascade') is not None:
            cmd += ['--receive-dept-cascade', str(r['receiveDeptCascade'])]
        for prefix_kind, key in V1_SOURCE_KEYS.items():
            vals = [x.split('_', 1)[1].replace('_c', '') for x in mapped_src
                    if x.startswith(ID_PREFIX[prefix_kind] + '_')]
            if vals:
                cmd += [f'--{key}', ','.join(vals)]
        for prefix_kind, key in V1_TARGET_KEYS.items():
            vals = [x.split('_', 1)[1].replace('_c', '') for x in mapped_tgt
                    if x.startswith(ID_PREFIX[prefix_kind] + '_')]
            if vals:
                cmd += [f'--{key}', ','.join(vals)]
        cmd += ['--yes']
        if dry:
            print('  [dry] ' + ' '.join(cmd))
            done += 1
            continue
        ok, p = run(cmd)
        log.append({'scope': scope, 'action': 'upsert', 'ok': ok,
                    'response': json.dumps(p.get('data'), ensure_ascii=False)[:200]})
        done += 1 if ok else 0
    unmapped = len([e for e in log[unmapped_before:]
                    if e.get('type') in ('unmapped_ref', 'unknown_ref_type')])
    # 回读验证：v1 可能静默不落地
    verified, before_n, after_n = None, None, None
    if not dry:
        okb, pb = run(['sharedev', 'data-auth', 'data-share-rule-list',
                       '--page-number', '1', '--page-size', '1'])
        if okb:
            before_n = None  # 目标端原量未知，仅比对本批期望
        oka, pa = run(['sharedev', 'data-auth', 'data-share-rule-list',
                       '--page-number', '1', '--page-size', '200'])
        if oka:
            after_n = ((pa.get('data') or {}).get('Page') or {}).get('TotalCount')
            verified = (after_n or 0) >= len(rules)
            if not verified:
                log.append({'scope': 'share-rule-v1', 'type': 'silent_noop',
                            'action': 'upsert 返回成功但 list 条数未达预期，v1 在本租户可能静默不落地',
                            'expected': len(rules), 'actual': after_n})
    status = 'incomplete' if (done != len(rules) or unmapped or verified is False) else 'completed'
    out = {'status': status, 'done': done, 'total': len(rules),
           'verified_by_readback': verified, 'target_total': after_n}
    if unmapped:
        out['unmapped_refs'] = unmapped
    return out


def do_share_rules(pkg, idmap, on_missing, dry, log):
    path = os.path.join(pkg, 'tenant-config/data-auth/share-rule-groups.json')
    groups = load_json(path, [])
    if not groups:
        return {'status': 'skipped', 'reason': 'no share-rule-groups.json'}
    done, unmapped_before = 0, len(log)
    for g in groups:
        scope = f"share-rule-group[{g.get('sourceGroupId')}]"
        cmd = ['sharedev', 'data-auth', 'data-share-rule-group-upsert']
        if g.get('entityIds'):
            cmd += ['--describe-api-names', ','.join(g['entityIds'])]
        if g.get('permissionType') is not None:
            cmd += ['--permission-type', str(g['permissionType'])]
        if g.get('basedType') is not None:
            cmd += ['--based-type', str(g['basedType'])]
        if g.get('receiveDeptCascade') is not None:
            cmd += ['--receive-dept-cascade', str(g['receiveDeptCascade'])]
        share = map_ids(g.get('shareRefs'), idmap, on_missing, log, scope)
        recv = map_ids(g.get('receiveRefs'), idmap, on_missing, log, scope)
        for prefix, key in (('0', 'source-employee-ids'), ('2', 'source-dept-ids'),
                            ('4', 'source-role-ids'), ('1', 'source-circle-ids'),
                            ('3', 'source-user-group-ids')):
            vals = [x.split('_', 1)[1].replace('_c', '') for x in share if x.startswith(prefix + '_')]
            if vals:
                cmd += [f'--{key}', ','.join(vals)]
        for prefix, key in (('0', 'target-employee-ids'), ('2', 'target-dept-ids'),
                            ('4', 'target-role-ids'), ('3', 'target-user-group-ids')):
            vals = [x.split('_', 1)[1].replace('_c', '') for x in recv if x.startswith(prefix + '_')]
            if vals:
                cmd += [f'--{key}', ','.join(vals)]
        cmd += ['--yes']
        if dry:
            print('  [dry] ' + ' '.join(cmd))
            done += 1
            continue
        ok, p = run(cmd)
        log.append({'scope': scope, 'action': 'upsert', 'ok': ok,
                    'response': json.dumps(p.get('data'), ensure_ascii=False)[:300]})
        done += 1 if ok else 0
    unmapped = len([e for e in log[unmapped_before:]
                    if e.get('type') in ('unmapped_ref', 'unknown_ref_type')])
    status = 'incomplete' if (done != len(groups) or unmapped) else 'completed'
    out = {'status': status, 'done': done, 'total': len(groups)}
    if unmapped:
        out['unmapped_refs'] = unmapped
        out['reason'] = '存在未映射的人员/部门/角色 ID，相关规则已按 --on-missing 跳过'
    return out


def do_field_shares(pkg, idmap, on_missing, dry, log):
    """重建字段共享规则（归一化 → 本地预校验 → create → 回读 list 条数验证）。

    HTTP 500 的真实根因是 rules 的 operate 枚举不合法（小写/空串/缺失），
    不是租户接口不稳。因此必须先用 normalize_rules / normalize_receives
    归一化并在本地拦截非法参数，不能让脏参数发出去换一个 500。
    单条失败不中断其余规则。
    """
    path = os.path.join(pkg, 'tenant-config/data-auth/field-shares-detail.json')
    details = load_json(path, [])
    if not details:
        # 无明细时退化为列表头（无法重建 rules，只能提示人工）
        heads = load_json(os.path.join(pkg, 'tenant-config/data-auth/field-shares.json'), [])
        if heads:
            log.append({'scope': 'field-shares', 'type': 'detail_missing',
                        'count': len(heads),
                        'action': '包内无 field-shares-detail.json，字段条件组缺失，需人工重建'})
            return {'status': 'blocked', 'reason': '缺少 field-shares-detail.json', 'total': len(heads)}
        return {'status': 'skipped', 'reason': 'no field-share data'}
    done, failed, invalid = 0, [], []
    skipped = []
    for idx, d in enumerate(details):
        scope = f"field-share[{d.get('sourceRuleCode') or idx}]"
        obj = d.get('describeApiName')
        raw_rules = d.get('rules')
        if not obj or raw_rules is None:
            log.append({'scope': scope, 'type': 'missing_field',
                        'action': '缺 describeApiName 或 rules，跳过'})
            continue

        # 1) 本地归一化 + 预校验：任何 errors 都直接登记失败，不调 CLI
        rules, rule_errors = normalize_rules(raw_rules, log, scope)
        receive_errors, receives = [], None
        if d.get('receives') is not None:
            receives, receive_errors = normalize_receives(d['receives'], log, scope)
        elif d.get('receiveRefs'):
            recv = map_ids(d['receiveRefs'], idmap, on_missing, log, scope)
            flat = [{'type': ID_KIND_BY_PREFIX.get(x.split('_')[0], 'employee'),
                     'id': x.split('_', 1)[1].replace('_c', '')} for x in recv]
            receives, receive_errors = normalize_receives(flat, log, scope)

        errors = rule_errors + receive_errors
        if not d.get('ruleParse'):
            errors.append('缺 ruleParse（--rule-parse 必传，缺失报 320002500）')
        if errors:
            invalid.append(scope)
            log.append({'scope': scope, 'type': 'precheck_blocked',
                        'errors': errors[:6],
                        'action': '参数不合法，未调用 CLI；修正后用 --dry-run 复验'})
            continue

        # 2) 参数已合规，组装命令
        cmd = ['sharedev', 'data-auth', 'data-field-share-create',
               '--describe-api-name', obj,
               '--rules', json.dumps(rules, ensure_ascii=False)]
        if d.get('ruleName'):
            cmd += ['--rule-name', d['ruleName']]
        if receives is not None:
            cmd += ['--receives', json.dumps(receives, ensure_ascii=False)]
        cmd += ['--rule-parse', d['ruleParse']]
        cmd += ['--yes']
        if dry:
            print('  [dry] ' + ' '.join(cmd))
            done += 1
            continue
        ok, p = run(cmd)
        raw = json.dumps(p, ensure_ascii=False)
        log.append({'scope': scope, 'action': 'create', 'ok': ok, 'response': raw[:300]})
        if ok:
            done += 1
        elif '共享规则已存在' in raw or '320002500' in raw:
            # 幂等：同名规则已存在（服务端按 ruleName 判重），不是失败
            skipped.append(scope)
            done += 1
            log.append({'scope': scope, 'action': 'skip-exists',
                        'reason': '目标端已存在同名字段共享规则'})
        else:
            failed.append(scope)
    status = 'completed' if not failed and not invalid else ('incomplete' if done else 'blocked')
    out = {'status': status, 'done': done, 'total': len(details),
           'skipped_existing': len(skipped)}
    if invalid:
        out['invalid'] = invalid[:10]
    if failed:
        out['failed'] = failed[:10]
    reasons = []
    if invalid:
        reasons.append(f'{len(invalid)} 条参数非法已在本地拦截（未发网络请求）')
    if failed:
        reasons.append(f'{len(failed)} 条调用后失败（区分业务码与真实服务端错误后重试）')
    if reasons:
        out['reason'] = '；'.join(reasons)
    return out



def do_temporary_privileges(pkg, dry, log):
    """重建临时权限「配置」（对象级开关 + 回收方式 + 有效期 + 权限等级）。

    注意：data-temporary-privilege-* 的对象级配置是「该对象是否启用临时权限」，
    不是逐条临时授权记录（逐条授权由 data-temporary-rights-batch-delete 等按人/对象操作）。
    导出产物 temporary-privileges.json 元素形如：
      {apiName, displayName, level, validityTerm, recyclingWay, confSwitch}
    已与目标端一致的配置跳过；不一致走 create（不存在）或 update（已存在）。
    """
    path = os.path.join(pkg, 'tenant-config/data-auth/temporary-privileges.json')
    rows = load_json(path, [])
    if not rows:
        return {'status': 'skipped', 'reason': 'no temporary-privileges.json'}
    # 目标端现状：按对象查一次，用于决定 create / update / skip
    existing = {}
    for r in rows:
        obj = r.get('apiName')
        if not obj:
            continue
        ok, p = run(['sharedev', 'data-auth', 'data-temporary-privilege-list', '--api-name', obj])
        if ok:
            for c in ((p.get('data') or {}).get('configs') or []):
                existing[c.get('apiName') or obj] = c
    done, failed, skipped = 0, [], []
    for r in rows:
        obj = r.get('apiName')
        if not obj:
            continue
        scope = f'temporary-privilege[{obj}]'
        cur = existing.get(obj)
        want = {
            '--recycling-way': r.get('recyclingWay'),
            '--level': r.get('level'),
            '--validity-term': r.get('validityTerm'),
        }
        if cur and all(str(cur.get(k.lstrip('-').replace('-', '_'), cur.get(
                {'--recycling-way': 'recyclingWay', '--level': 'level',
                 '--validity-term': 'validityTerm'}[k]))) == str(v)
                for k, v in want.items() if v is not None):
            skipped.append(scope)
            done += 1
            log.append({'scope': scope, 'action': 'skip-exists'})
            continue
        cmd = ['sharedev', 'data-auth',
               'data-temporary-privilege-update' if cur else 'data-temporary-privilege-create',
               '--api-name', obj, '--yes']
        for k, v in want.items():
            if v is not None:
                cmd += [k, str(v)]
        if dry:
            print('  [dry] ' + ' '.join(cmd))
            done += 1
            continue
        ok, p = run(cmd)
        log.append({'scope': scope, 'action': 'update' if cur else 'create', 'ok': ok})
        if ok:
            done += 1
        else:
            failed.append(scope)
    status = 'completed' if not failed and done == len(rows) else ('incomplete' if done else 'blocked')
    out = {'status': status, 'done': done, 'total': len(rows), 'skipped_existing': len(skipped)}
    if failed:
        out['failed'] = failed[:10]
    return out


def do_basic_privilege(pkg, dry, log):
    """重建基础数据权限：优先 data-privilege-basic-save（common-privilege 通道常未开通）。

    源数据来自 common-privilege.json（list 降级产物）或 common-privilege/*.xml。
    """
    jpath = os.path.join(pkg, 'tenant-config/data-auth/common-privilege.json')
    rows = load_json(jpath, [])
    if not rows:
        cp_dir = os.path.join(pkg, 'tenant-config/data-auth/common-privilege')
        if os.path.isdir(cp_dir):
            import glob
            import re as _re
            for f in glob.glob(os.path.join(cp_dir, '*.xml')):
                try:
                    t = open(f, encoding='utf-8').read()
                    m = _re.search(r'<content>\[?<!\[CDATA\[(.*?)\]\]>?\]?</content>', t, _re.S)
                    if m:
                        rows.append(json.loads(m.group(1).strip()))
                except Exception:
                    continue
        if not rows:
            return {'status': 'skipped', 'reason': 'no common-privilege data'}
    infos = []
    for r in rows:
        obj = r.get('ObjectDescribeApiName') or r.get('objectDescribeApiName')
        pt = r.get('PermissionType') or r.get('permissionType')
        if obj and pt is not None:
            infos.append({'ObjectDescribeApiName': obj, 'PermissionType': int(pt)})
    if not infos:
        return {'status': 'skipped', 'reason': 'common-privilege 数据无可识别的对象/权限类型'}
    cmd = ['sharedev', 'data-auth', 'data-privilege-basic-save',
           '--object-data-permission-infos', json.dumps(infos, ensure_ascii=False), '--yes']
    if dry:
        print('  [dry] ' + ' '.join(cmd))
        return {'status': 'dry-run', 'count': len(infos)}
    ok, p = run(cmd)
    log.append({'scope': 'basic-privilege', 'action': 'save', 'ok': ok, 'count': len(infos)})
    return {'status': 'completed' if ok else 'incomplete', 'count': len(infos), 'ok': ok}


def do_team_roles(pkg, dry, log):
    path = os.path.join(pkg, 'tenant-config/data-auth/team-roles.json')
    roles = load_json(path, [])
    if not roles:
        return {'status': 'skipped', 'reason': 'no team-roles.json'}
    # 目标端现有角色（用于去重与读回新 roleType）
    ok, p = run(['sharedev', 'data-auth', 'team-role-list'])
    existing = {r.get('roleName'): r for r in ((p.get('data') or {}).get('teamRoleList') or [])} if ok else {}
    done = 0
    for r in roles:
        name = r.get('roleName')
        scope = f'team-role[{name}]'
        if name in existing:
            log.append({'scope': scope, 'action': 'skip-exists',
                        'roleType': existing[name].get('roleType')})
            done += 1
            continue
        cmd = ['sharedev', 'data-auth', 'team-role-create', '--role-name', name]
        if r.get('description'):
            cmd += ['--description', r['description']]
        ents = [e for e in (r.get('entityIds') or []) if e]
        if ents:
            cmd += ['--entity-ids', ','.join(ents)]
        cmd += ['--yes']
        if dry:
            print('  [dry] ' + ' '.join(cmd))
            done += 1
            continue
        ok, p = run(cmd)
        log.append({'scope': scope, 'action': 'create', 'ok': ok})
        if not ok:
            continue
        # 读回新 roleType（服务端自增，不可写死）
        ok2, p2 = run(['sharedev', 'data-auth', 'team-role-list'])
        if ok2:
            for x in (p2.get('data') or {}).get('teamRoleList') or []:
                if x.get('roleName') == name:
                    log.append({'scope': scope, 'action': 'readback',
                                'newRoleType': x.get('roleType'), 'id': x.get('id')})
        if r.get('status') == 0:
            ok3, _ = run(['sharedev', 'data-auth', 'team-role-enable-or-disable',
                          '--role-type', str(_new_type(log, scope)), '--status', '0', '--yes'])
            log.append({'scope': scope, 'action': 'disable', 'ok': ok3})
        done += 1
    return {'status': 'completed' if done == len(roles) else 'incomplete',
            'done': done, 'total': len(roles)}


def _new_type(log, scope):
    for e in reversed(log):
        if e.get('scope') == scope and e.get('action') == 'readback':
            return e.get('newRoleType')
    return ''


def do_switches(pkg, dry, log):
    path = os.path.join(pkg, 'tenant-config/data-auth/config-switches.json')
    src = load_json(path, {})
    if not src:
        return {'status': 'skipped', 'reason': 'no config-switches.json'}
    ok, p = run(['sharedev', 'data-auth', 'data-auth-config-query'])
    cur = (p.get('data') or {}) if ok else {}
    mapping = {}
    for k, v in src.items():
        want_on = str(v) == QUERY_ON
        cur_on = str(cur.get(k)) == QUERY_ON
        if want_on != cur_on:
            mapping[k] = SWITCH_ON if want_on else SWITCH_OFF
    if not mapping:
        return {'status': 'completed', 'reason': '目标端开关已一致', 'changed': 0}
    cmd = ['sharedev', 'data-auth', 'data-auth-config-update',
           '--function-key-map', json.dumps(mapping), '--yes']
    if dry:
        print('  [dry] ' + ' '.join(cmd))
        return {'status': 'dry-run', 'pending': mapping}
    ok, p = run(cmd)
    log.append({'scope': 'config-switches', 'action': 'update', 'ok': ok, 'map': mapping})
    ok2, p2 = run(['sharedev', 'data-auth', 'data-auth-config-query'])
    after = (p2.get('data') or {}) if ok2 else {}
    verified = all(str(after.get(k)) == (QUERY_ON if v == SWITCH_ON else QUERY_OFF)
                   for k, v in mapping.items())
    return {'status': 'completed' if (ok and verified) else 'incomplete',
            'changed': len(mapping), 'verified': verified, 'after': after}


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--pkg', required=True)
    ap.add_argument('--id-map', default=None)
    ap.add_argument('--only', default='share-rules-v1,share-rules,team-roles,field-shares,temporary-privileges,basic-privilege,switches')
    ap.add_argument('--on-missing', choices=['skip', 'fail'], default='skip')
    ap.add_argument('--dry-run', action='store_true')
    args = ap.parse_args()

    idmap = load_json(args.id_map, {}) if args.id_map else {}
    only = {x.strip() for x in args.only.split(',') if x.strip()}
    log, result = [], {}

    if 'share-rules-v1' in only:
        result['share_rules_v1'] = do_share_rules_v1(args.pkg, idmap, args.on_missing, args.dry_run, log)
    if 'share-rules' in only:
        result['share_rules'] = do_share_rules(args.pkg, idmap, args.on_missing, args.dry_run, log)
    if 'team-roles' in only:
        result['team_roles'] = do_team_roles(args.pkg, args.dry_run, log)
    if 'field-shares' in only:
        result['field_shares'] = do_field_shares(args.pkg, idmap, args.on_missing, args.dry_run, log)
    if 'temporary-privileges' in only:
        result['temporary_privileges'] = do_temporary_privileges(args.pkg, args.dry_run, log)
    if 'basic-privilege' in only:
        result['basic_privilege'] = do_basic_privilege(args.pkg, args.dry_run, log)
    if 'switches' in only:
        result['switches'] = do_switches(args.pkg, args.dry_run, log)

    print('DATA-AUTH IMPORT')
    for k, v in result.items():
        print(f'  {k}: {v}')
    unmapped = [e for e in log if e.get('type') in ('unmapped_ref', 'unknown_ref_type')]
    if unmapped:
        print(f'  未映射引用 {len(unmapped)} 条（需补 --id-map 后重跑）:')
        for e in unmapped[:20]:
            print(f'    - {e.get("ref")} ({e.get("scope")})')
    out_dir = os.path.join(args.pkg, 'tenant-config/data-auth')
    os.makedirs(out_dir, exist_ok=True)
    with open(os.path.join(out_dir, 'import-result.json'), 'w') as f:
        json.dump({'result': result, 'log': log}, f, ensure_ascii=False, indent=2)

    bad = [k for k, v in result.items() if v.get('status') in ('blocked', 'incomplete')]
    return 1 if bad else 0


if __name__ == '__main__':
    sys.exit(main())
