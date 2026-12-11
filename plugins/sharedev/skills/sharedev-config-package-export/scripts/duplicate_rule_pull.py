#!/usr/bin/env python3
"""导出对象查重规则（duplicate-rule，NEW / TOOL 两类）。

背景（全部来自实测）：
  1. `duplicate-rule pull` 是**逐对象**命令，没有批量接口；全量导出必须逐对象调用。
  2. pull 会同时拉 NEW 与 TOOL 两类（`--types` 可筛选），落地到
     `tenant-config/objects/<obj>/duplicate-rules/<rule_api_name>.duplicate-rule-meta.xml`。
  3. CLI 的 pull 固定写 cwd，因此必须在 `<enterpriseRoot>` 下执行，拉完再复制进 exportRoot。
  4. 服务端规则体里 `show_num` / `show_fields` / `rules` 嵌套在 `pending_rules` 内；
     导出校验要按这个层级判定，顶层出现 `rules` 即为结构错误。
  5. 单对象 pull 失败（如该对象无查重、或接口对该对象报错）不中断整体，末尾汇总。

用法:
  cd <enterpriseRoot> && python3 duplicate_rule_pull.py \
      --export-root <exportRoot> --work <workDir> [--objects a,b] [--types NEW,TOOL] [--no-pull]

输出:
  <exportRoot>/tenant-config/objects/<obj>/duplicate-rules/*.duplicate-rule-meta.xml
  <workDir>/_inventory/duplicate-rules.json  清单：对象 / 规则 / 类型 / 条件 / 显示字段
"""
import argparse
import glob
import json
import os
import re
import shutil
import subprocess
import sys

BATCH = 10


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
        return None, None, str(e)
    m = re.search(r'CDATA\[(.*?)\]\]>', t, re.S)
    if not m:
        return None, None, 'no CDATA'
    st = re.search(r'<status>([^<]*)</status>', t)
    try:
        return json.loads(m.group(1)), (st.group(1) if st else None), None
    except json.JSONDecodeError as e:
        return None, None, f'json: {e}'


def collect(base, only=None):
    """收集本地查重规则；以 CDATA 内容为权威。"""
    out = []
    for f in glob.glob(f'{base}/tenant-config/objects/*/duplicate-rules/*.duplicate-rule-meta.xml'):
        obj = f.split('/objects/')[1].split('/')[0]
        if only and obj not in only:
            continue
        d, st, err = read_meta(f)
        if err or d is None:
            out.append({'object': obj, 'file': os.path.relpath(f, base), 'error': err})
            continue
        pr = d.get('pending_rules') or {}
        rules = pr.get('rules') or []
        conds = [{'field': c.get('field_name'), 'match': c.get('field_value'),
                  'empty': c.get('empty_policy'), 'ci': c.get('case_insensitive')}
                 for r in rules for c in (r.get('conditions') or [])]
        issues = []
        if 'rules' in d:
            issues.append('顶层存在 rules（应在 pending_rules 内）')
        if 'show_num' in d or 'show_fields' in d:
            issues.append('顶层存在 show_num/show_fields（应在 pending_rules 内）')
        if not rules:
            issues.append('pending_rules.rules 为空（服务端会报 320001401）')
        t = d.get('type')
        if t == 'TOOL':
            if 'sort' in d:
                issues.append('TOOL 不应有 sort')
            if d.get('wheres') != '[]':
                issues.append('TOOL wheres 必须为 "[]"')
            if d.get('support_import') is not False:
                issues.append('TOOL support_import 必须 false')
            if d.get('allow_save_when_create') is not False or d.get('allow_save_when_update') is not False:
                issues.append('TOOL allow_save_when_* 必须 false')
        if t == 'NEW' and not isinstance(d.get('sort'), int):
            issues.append('NEW 缺少整数 sort')
        api = d.get('rule_api_name') or os.path.basename(f).replace('.duplicate-rule-meta.xml', '')
        if not str(api).endswith('__c'):
            issues.append('rule_api_name 未以 __c 结尾')
        out.append({
            'object': obj, 'ruleApiName': api, 'type': t, 'name': d.get('name'),
            'enable': d.get('enable'), 'sort': d.get('sort'),
            'supportImport': d.get('support_import'),
            'allowSaveWhenCreate': d.get('allow_save_when_create'),
            'allowSaveWhenUpdate': d.get('allow_save_when_update'),
            'conditions': conds, 'showNum': pr.get('show_num'),
            'showFields': pr.get('show_fields'), 'status': st,
            'hasServerId': bool(d.get('id')),
            'file': os.path.relpath(f, base), 'abs': f, 'issues': issues,
        })
    return sorted(out, key=lambda x: (x.get('object') or '', x.get('ruleApiName') or ''))


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--export-root', required=True)
    ap.add_argument('--work', default=None)
    ap.add_argument('--objects', default=None)
    ap.add_argument('--types', default='NEW,TOOL')
    ap.add_argument('--no-pull', action='store_true')
    args = ap.parse_args()
    root = args.export_root.rstrip('/')
    work = (args.work or f'{root}-work').rstrip('/')

    if args.objects:
        objs = [x.strip() for x in args.objects.split(',') if x.strip()]
        src = 'cli-args'
    else:
        md = glob.glob('.sharedev/dev-metadata/objects/*.md')
        objs = sorted(os.path.basename(p)[:-3] for p in md if os.path.basename(p) != 'objects.md')
        src = '.sharedev/dev-metadata/objects'

    print(f'[dup-rule] 对象来源={src} 数量={len(objs)} types={args.types}')
    inv = {'scanned_objects': len(objs), 'mode': 'no-pull' if args.no_pull else 'pull',
           'pulled': [], 'errors': [], 'objects_with_rules': []}

    if args.no_pull:
        inv['skipped_reason'] = '--no-pull：仅统计范围'
        os.makedirs(f'{work}/_inventory', exist_ok=True)
        json.dump(inv, open(f'{work}/_inventory/duplicate-rules.json', 'w', encoding='utf-8'),
                  ensure_ascii=False, indent=2)
        print('[dup-rule] --no-pull：仅统计范围')
        return 0

    eroot = os.getcwd()
    if not os.path.isfile(f'{eroot}/.sharedev/settings.json'):
        print(f'[dup-rule] 错误：当前目录不是企业工作区: {eroot}')
        return 2

    for i in range(0, len(objs), BATCH):
        for obj in objs[i:i + BATCH]:
            rc, out = run(['sharedev', 'object-dev', 'duplicate-rule', 'pull',
                           '--objectApiName', obj, '--types', args.types,
                           '--force', '--yes'])
            if rc is None:
                inv['errors'].append({'object': obj, 'error': 'timeout'})
            elif rc != 0:
                # 无查重规则的对象也可能返回非零，记录但继续
                inv['errors'].append({'object': obj, 'error': out.strip()[-240:]})

    found = collect(eroot)
    for x in found:
        if x.get('error'):
            continue
        dst = os.path.join(root, x['file'])
        os.makedirs(os.path.dirname(dst), exist_ok=True)
        shutil.copy2(x['abs'], dst)
        x['copied_to'] = x['file']
        x.pop('abs', None)
    inv['pulled'] = found
    inv['objects_with_rules'] = sorted({x['object'] for x in found if not x.get('error')})

    os.makedirs(f'{work}/_inventory', exist_ok=True)
    json.dump(inv, open(f'{work}/_inventory/duplicate-rules.json', 'w', encoding='utf-8'),
              ensure_ascii=False, indent=2)

    ok = [x for x in found if not x.get('error')]
    print(f'[dup-rule] 查出规则 {len(ok)} 条，涉及对象 {len(inv["objects_with_rules"])}')
    for x in ok:
        print(f"  {'NEW ' if x['type'] == 'NEW' else 'TOOL'} {x['object']}/{x['ruleApiName']}"
              f"  sort={x.get('sort')}  条件={len(x['conditions'])}"
              + (f"  ⚠ {x['issues'][0]}" if x['issues'] else ''))
    if inv['errors']:
        print(f"  ⚠ 拉取返回非零 {len(inv['errors'])} 个对象（多为无查重规则，见清单）")
    if not ok:
        print('[dup-rule] 该范围无查重规则（已落清单，属正常结果）')
    return 0


if __name__ == '__main__':
    sys.exit(main())
