#!/usr/bin/env python3
"""推送流程布局（layout_type=detail + namespace=flow）到目标租户。

为什么必须单独一个脚本（实测踩坑）：
  1. `layout push` 不带 `--namespace flow` 会按普通 detail 推送，流程布局会落到
     错误的命名空间或直接失败。CLI 参数与 XML 内的 namespace 必须一致。
  2. 流程布局**不走** `edit-status` / `enable-edit` / 角色布局分配，
     也不能套用普通 detail 的布局分配逻辑。
  3. `flow_ui_version` 不得降级：推送后必须 pull 回读，确认仍 ≥820 且 namespace=flow。
  4. 从对象 `multi_table` 组件依赖 `flow_layout_api_name` 指向**已部署**的从对象流程布局，
     因此必须先推从布局、回读确认，再推主布局。本脚本按依赖自动分组。

用法:
  python3 flow_layout_push.py --pkg <packageRoot> [--only obj1,obj2] \
      [--dry-run] [--verify-only]

  --dry-run      只打印命令序列与依赖顺序
  --verify-only  只做回读校验，不推送

退出码：0 = 全部推送并通过回读；1 = 有失败或回读不符。
"""
import argparse
import glob
import json
import os
import re
import subprocess
import sys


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
    """收集包内流程布局，返回 {object: [meta...]}。"""
    out = {}
    for f in glob.glob(f'{pkg}/tenant-config/objects/*/layouts/*.layout-meta.xml'):
        obj = f.split('/objects/')[1].split('/')[0]
        if only and obj not in only:
            continue
        meta, err = read_meta(f)
        if err or not meta or meta.get('namespace') != 'flow':
            continue
        meta['_file'] = f
        out.setdefault(obj, []).append(meta)
    return out


def has_multi_table(meta):
    """主布局是否引用从对象（依赖从布局先落地）。"""
    for c in meta.get('components') or []:
        if c.get('type') == 'multi_table':
            return True
    return False


def dependency_order(layouts):
    """从布局（无 multi_table）先推，主布局后推。"""
    flat = [(obj, m) for obj, ms in layouts.items() for m in ms]
    child = [(o, m) for o, m in flat if not has_multi_table(m)]
    master = [(o, m) for o, m in flat if has_multi_table(m)]
    return child + master


def push_one(obj, meta, dry):
    """推送单个流程布局。

    注意「远端已保存但本地同步失败」这一实测坑：部分对象（如从对象）push 会返回
    非零退出码并报 `Remote layout saved, but local synchronization failed:
    Saved field is missing from remote describe: object_describe_id`。
    此时**远端其实已保存成功**，不能按失败处理，必须靠后续 pull 回读判定。
    """
    api = meta.get('api_name')
    cmd = ['sharedev', 'object-dev', 'layout', 'push',
           '--objectApiName', obj, '--layoutApiName', api,
           '--type', 'detail', '--namespace', 'flow']
    if dry:
        print('  [dry] ' + ' '.join(cmd))
        return True, 'dry-run', False
    rc, out = run(cmd)
    if 'Remote layout saved' in out:
        # 远端已保存，本地同步失败；标记 need_verify 交给回读裁决
        return True, 'remote-saved(local-sync-failed)', True
    ok = rc == 0 and 'SUCCESS' in out.upper()
    return ok, out.strip()[-300:], False


def verify_one(obj, api):
    """pull 回读，校验 namespace / flow_ui_version / 结构。"""
    rc, out = run(['sharedev', 'object-dev', 'layout', 'pull',
                   '--objectApiName', obj, '--layoutApiName', api,
                   '--type', 'detail', '--namespace', 'flow', '--force', '--yes'])
    if rc != 0:
        return False, f'pull 失败: {out.strip()[-200:]}'
    # CLI 固定写 cwd，直接读企业工作区下的文件
    p = f'tenant-config/objects/{obj}/layouts/{api}.layout-meta.xml'
    if not os.path.isfile(p):
        return False, f'回读文件不存在: {p}'
    meta, err = read_meta(p)
    if err:
        return False, f'回读解析失败: {err}'
    issues = []
    if meta.get('namespace') != 'flow':
        issues.append(f"namespace={meta.get('namespace')!r}")
    ver = (meta.get('layout_structure') or {}).get('flow_ui_version')
    if not isinstance(ver, int) or ver < 820:
        issues.append(f'flow_ui_version={ver}')
    if meta.get('is_default') is not False:
        issues.append(f"is_default={meta.get('is_default')}")
    if meta.get('enable_mobile_layout') is not False:
        issues.append(f"enable_mobile_layout={meta.get('enable_mobile_layout')}")
    if meta.get('buttons'):
        issues.append('buttons 非空')
    if not any(c.get('type') == 'form' for c in meta.get('components') or []):
        issues.append('缺 type=form 组件')
    return (not issues), ('; '.join(issues) or 'ok')


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--pkg', required=True)
    ap.add_argument('--only', default=None, help='逗号分隔对象，仅推这些对象的布局')
    ap.add_argument('--dry-run', action='store_true')
    ap.add_argument('--verify-only', action='store_true')
    args = ap.parse_args()
    pkg = args.pkg.rstrip('/')
    only = {x.strip() for x in args.only.split(',')} if args.only else None

    if not os.path.isfile('.sharedev/settings.json'):
        print('错误：当前目录不是企业工作区（缺 .sharedev/settings.json）')
        return 2

    layouts = collect(pkg, only)
    total = sum(len(v) for v in layouts.values())
    print(f'[flow-layout-push] 包内流程布局 {total} 个，涉及对象 {len(layouts)} 个')
    if not total:
        print('[flow-layout-push] 包内无流程布局，无需推送')
        return 0

    order = dependency_order(layouts)
    print(f'[flow-layout-push] 依赖顺序：从布局 {sum(1 for _, m in order if not has_multi_table(m))} 个'
          f' → 主布局 {sum(1 for _, m in order if has_multi_table(m))} 个')

    results = []
    for obj, meta in order:
        api = meta.get('api_name')
        tag = 'master' if has_multi_table(meta) else 'child'
        if args.verify_only:
            ok, detail = verify_one(obj, api)
            results.append({'object': obj, 'apiName': api, 'kind': tag,
                            'action': 'verify', 'ok': ok, 'detail': detail})
            print(f"  [{'PASS' if ok else 'FAIL'}] verify {obj}/{api}: {detail}")
            continue
        ok, detail, need_verify = push_one(obj, meta, args.dry_run)
        rec = {'object': obj, 'apiName': api, 'kind': tag, 'action': 'push',
               'ok': ok, 'detail': detail, 'remote_saved_local_sync_failed': need_verify}
        flag = ' (远端已存,本地同步失败→回读裁决)' if need_verify else ''
        print(f"  [{'PASS' if ok else 'FAIL'}] push {obj}/{api} ({tag}){flag}")
        if ok and not args.dry_run:
            vok, vdetail = verify_one(obj, api)
            rec['verify'] = {'ok': vok, 'detail': vdetail}
            print(f"  [{'PASS' if vok else 'FAIL'}] verify {obj}/{api}: {vdetail}")
            ok = ok and vok
            rec['ok'] = ok
        results.append(rec)

    out_dir = f'{pkg}/tenant-config'
    os.makedirs(out_dir, exist_ok=True)
    json.dump({'results': results}, open(f'{pkg}/tenant-config/flow-layout-push-result.json', 'w'),
              ensure_ascii=False, indent=2)

    bad = [r for r in results if not r['ok']]
    print(f'--- {len(results) - len(bad)}/{len(results)} PASS ---')
    if bad:
        for r in bad:
            print(f"  ✗ {r['object']}/{r['apiName']}: {r.get('detail')}")
        return 1
    return 0


if __name__ == '__main__':
    sys.exit(main())
