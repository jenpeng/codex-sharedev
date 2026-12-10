#!/usr/bin/env python3
"""推送对象查重规则（duplicate-rule）到目标租户。

核心知识点（全部来自实测，写错会直接被服务端拒绝）：
  1. **`show_num` / `show_fields` / `rules` 必须嵌在 `pending_rules` 内**，不能放顶层。
     放到顶层时服务端读不到规则体，会报：
         BUSINESS_ERROR 本对象查重规则和联查查重规则不可以都为空 (business code 320001401)
     这个错误码容易被误读为"接口不可用"，实际是请求体结构错。
  2. `push` 内部固定先调 `duplicate-rule list` 做 pre-pull（对比远端决定 create/update），
     因此 list 不通时 push 必然失败；`--skipOverwriteConfirm` 只影响本地文件保留策略，
     **不能绕过 pre-pull**。
  3. `pull` / `push` 都是**逐对象**命令，没有批量接口。
  4. TOOL 类型：无 `sort`、`wheres` 必须 `"[]"`、`support_import` / `allow_save_when_*` 必须 false；
     NEW 类型必须有整数 `sort`，且同对象内不与已有 NEW 规则重复。
  5. `rule_api_name` 必须以 `__c` 结尾（推荐 `rule_<5位>__c`）。

用法:
  python3 duplicate_rule_push.py --pkg <packageRoot> [--only obj1,obj2] \
      [--dry-run] [--verify-only] [--no-precheck]

  --dry-run       只打印命令与结构体检结果
  --verify-only   只回读校验，不推送
  --no-precheck   跳过结构体检直接推送（不建议）

退出码：0 = 全部推送成功且回读一致；1 = 有失败或结构问题。
"""
import argparse
import glob
import json
import os
import re
import subprocess
import sys

PENDING_KEYS = ('show_num', 'show_fields', 'rules')


def run(cmd, timeout=300):
    try:
        p = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout)
    except subprocess.TimeoutExpired:
        return None, 'timeout'
    return p.returncode, (p.stdout or '') + (p.stderr or '')


def read_meta(path):
    try:
        t = open(path, encoding='utf-8').read()
    except OSError as e:
        return None, str(e)
    m = re.search(r'CDATA\[(.*?)\]\]>', t, re.S)
    if not m:
        return None, 'no CDATA'
    try:
        return json.loads(m.group(1)), None
    except json.JSONDecodeError as e:
        return None, f'json: {e}'


def collect(pkg, only=None):
    out = []
    for f in glob.glob(f'{pkg}/tenant-config/objects/*/duplicate-rules/*.duplicate-rule-meta.xml'):
        obj = f.split('/objects/')[1].split('/')[0]
        if only and obj not in only:
            continue
        d, err = read_meta(f)
        if err or not d:
            out.append({'object': obj, 'file': f, 'error': err})
            continue
        out.append({'object': obj, 'ruleApiName': d.get('rule_api_name'),
                    'type': d.get('type'), 'data': d, 'file': f})
    return out


def precheck(item):
    """结构体检：重点抓 pending_rules 嵌套错误（320001401 的根因）。"""
    d = item.get('data') or {}
    issues = []
    if 'pending_rules' not in d:
        issues.append('缺 pending_rules（规则体必须嵌在其内）')
    else:
        pr = d.get('pending_rules') or {}
        if not (pr.get('rules') or []):
            issues.append('pending_rules.rules 为空 → 服务端会报 320001401')
        if not pr.get('show_fields'):
            issues.append('pending_rules.show_fields 为空')
        if not isinstance(pr.get('show_num'), int):
            issues.append('pending_rules.show_num 非整数')
        for k in PENDING_KEYS:
            if k in d:
                issues.append(f'顶层也存在 {k}（必须只放 pending_rules 内）')
    t = d.get('type')
    if t not in ('NEW', 'TOOL'):
        issues.append(f"type 非 NEW/TOOL: {t!r}")
    api = d.get('rule_api_name') or ''
    if not api.endswith('__c'):
        issues.append('rule_api_name 未以 __c 结尾')
    if t == 'TOOL':
        if 'sort' in d:
            issues.append('TOOL 不应有 sort')
        if d.get('wheres') != '[]':
            issues.append('TOOL wheres 必须为 "[]"')
        for k in ('support_import', 'allow_save_when_create', 'allow_save_when_update'):
            if d.get(k) is not False:
                issues.append(f'TOOL {k} 必须 false')
    if t == 'NEW' and not isinstance(d.get('sort'), int):
        issues.append('NEW 缺少整数 sort')
    return issues


def push_one(obj, api, dry):
    cmd = ['sharedev', 'object-dev', 'duplicate-rule', 'push',
           '--objectApiName', obj, '--ruleApiNames', api]
    if dry:
        print('  [dry] ' + ' '.join(cmd))
        return True, 'dry-run'
    rc, out = run(cmd)
    ok = rc == 0 and 'SUCCESS' in out.upper()
    return ok, out.strip()[-300:]


def verify_one(obj, api):
    """pull 回读，校验结构层级与服务端 id。"""
    rc, out = run(['sharedev', 'object-dev', 'duplicate-rule', 'pull',
                   '--objectApiName', obj, '--ruleApiNames', api,
                   '--force', '--yes'])
    if rc != 0:
        return False, f'pull 失败: {out.strip()[-200:]}'
    p = f'tenant-config/objects/{obj}/duplicate-rules/{api}.duplicate-rule-meta.xml'
    if not os.path.isfile(p):
        return False, f'回读文件不存在: {p}'
    d, err = read_meta(p)
    if err:
        return False, f'回读解析失败: {err}'
    issues = []
    if not d.get('id'):
        issues.append('缺服务端 id（可能未真正落库）')
    pr = d.get('pending_rules') or {}
    if not (pr.get('rules') or []):
        issues.append('pending_rules.rules 为空')
    if 'rules' in d:
        issues.append('顶层出现 rules')
    if d.get('type') == 'TOOL' and 'sort' in d:
        issues.append('TOOL 回读出现 sort')
    return (not issues), ('; '.join(issues) or f"ok (id={str(d.get('id'))[:12]}...)")


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--pkg', required=True)
    ap.add_argument('--only', default=None)
    ap.add_argument('--dry-run', action='store_true')
    ap.add_argument('--verify-only', action='store_true')
    ap.add_argument('--no-precheck', action='store_true')
    args = ap.parse_args()
    pkg = args.pkg.rstrip('/')
    only = {x.strip() for x in args.only.split(',')} if args.only else None

    if not os.path.isfile('.sharedev/settings.json'):
        print('错误：当前目录不是企业工作区（缺 .sharedev/settings.json）')
        return 2

    items = collect(pkg, only)
    print(f'[dup-rule-push] 包内查重规则 {len(items)} 条')
    if not items:
        print('[dup-rule-push] 包内无查重规则，无需推送')
        return 0

    # NEW 类型 sort 冲突检查（同对象内）
    by_obj_new = {}
    for it in items:
        if it.get('type') != 'NEW':
            continue
        by_obj_new.setdefault(it['object'], []).append(it['data'].get('sort'))

    results = []
    for it in items:
        obj, api = it['object'], it.get('ruleApiName')
        issues = precheck(it)
        if obj in by_obj_new and it.get('type') == 'NEW':
            sorts = [s for s in by_obj_new[obj] if s is not None]
            if len(sorts) != len(set(sorts)):
                issues.append('同对象 NEW 规则 sort 重复')
        if issues:
            print(f"  [FAIL] 结构体检 {obj}/{api}")
            for i in issues:
                print(f'         - {i}')
            if not args.no_precheck:
                results.append({'object': obj, 'apiName': api, 'type': it.get('type'),
                                'ok': False, 'action': 'precheck', 'issues': issues})
                continue

        if args.verify_only:
            ok, detail = verify_one(obj, api)
            results.append({'object': obj, 'apiName': api, 'type': it.get('type'),
                            'action': 'verify', 'ok': ok, 'detail': detail})
            print(f"  [{'PASS' if ok else 'FAIL'}] verify {obj}/{api}: {detail}")
            continue

        ok, detail = push_one(obj, api, args.dry_run)
        rec = {'object': obj, 'apiName': api, 'type': it.get('type'),
               'action': 'push', 'ok': ok, 'detail': detail}
        print(f"  [{'PASS' if ok else 'FAIL'}] push {obj}/{api} ({it.get('type')})")
        if not ok and '320001401' in detail:
            print('         ↳ 320001401 = pending_rules.rules 缺失/为空，不是接口不可用')
        if ok and not args.dry_run:
            vok, vdetail = verify_one(obj, api)
            rec['verify'] = {'ok': vok, 'detail': vdetail}
            print(f"  [{'PASS' if vok else 'FAIL'}] verify {obj}/{api}: {vdetail}")
            rec['ok'] = ok and vok
        results.append(rec)

    out_dir = f'{pkg}/tenant-config'
    os.makedirs(out_dir, exist_ok=True)
    json.dump({'results': results},
              open(f'{out_dir}/duplicate-rule-push-result.json', 'w'), ensure_ascii=False, indent=2)

    bad = [r for r in results if not r['ok']]
    print(f'--- {len(results) - len(bad)}/{len(results)} PASS ---')
    for r in bad:
        print(f"  ✗ {r['object']}/{r['apiName']}: {r.get('issues') or r.get('detail')}")
    return 1 if bad else 0


if __name__ == '__main__':
    sys.exit(main())
