#!/usr/bin/env python3
"""导出流程布局（layout_type=detail + namespace=flow）。

背景（全部来自实测踩坑）：
  1. `layout pull` 不带 `--namespace` 时只取普通 detail 布局，**流程布局完全不会被导出**。
     流程布局必须显式 `--type detail --namespace flow`，与普通 detail 是两套命名空间。
  2. `layout list --namespace flow` 的表格里 api_name 列宽固定，长名会被折行
     （实测 `layout_flow_sdve` / `rify__c` 分处两行），按行正则解析会漏、会错。
     因此本脚本**不解析 list 表格**，改为 pull 之后扫本地文件、读 CDATA 里的
     `namespace` 字段判定——以落盘产物为唯一权威。
  3. 不能凭"该对象有审批流"推断一定有流程布局
     （实测：客户/销售订单都有审批流，但都没有流程布局）。
  4. 流程布局的 `flow_ui_version` 不得降级；导出原样保留，安装侧推送后必须复核。

用法:
  cd <enterpriseRoot> && python3 flow_layout_pull.py \
      --export-root <exportRoot> --work <workDir> [--objects a,b] [--no-pull]

  --no-pull   只统计对象范围、不拉取（用于范围确认）
输出:
  <exportRoot>/tenant-config/objects/<obj>/layouts/<api>.layout-meta.xml（CLI pull 落地）
  <workDir>/_inventory/flow-layouts.json  清单：对象 / apiName / displayName / flow_ui_version
"""
import argparse
import glob
import json
import os
import re
import subprocess
import sys

BATCH = 8


def run(cmd, timeout=300):
    try:
        p = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout)
    except subprocess.TimeoutExpired:
        return None, 'timeout'
    return p.returncode, (p.stdout or '') + (p.stderr or '')


def read_meta(path):
    """从 layout-meta.xml 的 CDATA 取 JSON。"""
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


def collect_flow_layouts(base):
    """扫布局文件，按 JSON 里的 namespace 判定流程布局（权威方式）。"""
    out = []
    for f in glob.glob(f'{base}/tenant-config/objects/*/layouts/*.layout-meta.xml'):
        meta, err = read_meta(f)
        if err or meta is None:
            continue
        if meta.get('namespace') != 'flow':
            continue
        obj = f.split('/objects/')[1].split('/')[0]
        out.append({
            'object': obj,
            'apiName': meta.get('api_name') or os.path.basename(f).replace('.layout-meta.xml', ''),
            'displayName': meta.get('display_name'),
            'layoutType': meta.get('layout_type'),
            'flowUiVersion': (meta.get('layout_structure') or {}).get('flow_ui_version'),
            'isDefault': meta.get('is_default'),
            'enableMobileLayout': meta.get('enable_mobile_layout'),
            'file': os.path.relpath(f, base),
            'abs': f,
        })
    return sorted(out, key=lambda x: (x['object'], x['apiName']))


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--export-root', required=True)
    ap.add_argument('--work', default=None)
    ap.add_argument('--objects', default=None, help='逗号分隔对象清单，缺省=本地字典全量')
    ap.add_argument('--no-pull', action='store_true')
    args = ap.parse_args()
    root = args.export_root.rstrip('/')
    work = (args.work or f'{root}-work').rstrip('/')

    if args.objects:
        objs = [x.strip() for x in args.objects.split(',') if x.strip()]
        src = 'cli-args'
    else:
        # 与 enumerate_objects.py 同源，避免解析 object list 表头（34 字符截断）
        md = glob.glob('.sharedev/dev-metadata/objects/*.md')
        objs = sorted(os.path.basename(p)[:-3] for p in md
                      if os.path.basename(p) not in ('objects.md',))
        src = '.sharedev/dev-metadata/objects'

    print(f'[flow-layout] 对象来源={src} 数量={len(objs)}')
    inventory = {'scanned_objects': len(objs), 'mode': 'no-pull' if args.no_pull else 'pull',
                 'pulled': [], 'errors': [], 'skipped_reason': None}

    if args.no_pull:
        inventory['skipped_reason'] = '--no-pull：仅统计范围，未拉取（流程布局必须靠 pull 才能判定）'
        os.makedirs(f'{work}/_inventory', exist_ok=True)
        json.dump(inventory, open(f'{work}/_inventory/flow-layouts.json', 'w', encoding='utf-8'),
                  ensure_ascii=False, indent=2)
        print('[flow-layout] --no-pull：仅统计对象范围，未拉取')
        return 0

    # CLI 的 pull 固定写入 cwd 的 tenant-config/，因此必须在 enterpriseRoot 下执行，
    # 拉完再把流程布局文件复制进 exportRoot（与 pull_all.sh 的隔离策略一致）。
    eroot = os.getcwd()
    if not os.path.isfile(f'{eroot}/.sharedev/settings.json'):
        print(f'[flow-layout] 错误：当前目录不是企业工作区（缺 .sharedev/settings.json）: {eroot}')
        return 2

    for i in range(0, len(objs), BATCH):
        chunk = objs[i:i + BATCH]
        rc, out = run(['sharedev', 'object-dev', 'layout', 'pull',
                       '--objectApiNames', ','.join(chunk),
                       '--type', 'detail', '--namespace', 'flow',
                       '--force', '--yes'])
        if rc is None:
            inventory['errors'].append({'batch': chunk, 'error': 'timeout'})
            continue
        if rc != 0:
            inventory['errors'].append({'batch': chunk, 'error': out.strip()[-300:]})

    found = collect_flow_layouts(eroot)
    # 复制进 exportRoot，保持交付包与工作区隔离
    import shutil
    for x in found:
        dst = os.path.join(root, x['file'])
        os.makedirs(os.path.dirname(dst), exist_ok=True)
        shutil.copy2(x['abs'], dst)
        x['copied_to'] = x['file']
        x.pop('abs', None)

    inventory['pulled'] = found
    inventory['flow_layout_objects'] = sorted({x['object'] for x in found})

    os.makedirs(f'{work}/_inventory', exist_ok=True)
    json.dump(inventory, open(f'{work}/_inventory/flow-layouts.json', 'w', encoding='utf-8'),
              ensure_ascii=False, indent=2)

    print(f'[flow-layout] 流程布局数量={len(found)}，涉及对象={len(inventory["flow_layout_objects"])}')
    for x in found:
        print(f"  ✓ {x['object']}/{x['apiName']}  flow_ui_version={x['flowUiVersion']}  "
              f"is_default={x['isDefault']}")
    if inventory['errors']:
        print(f"  ⚠ 拉取错误 {len(inventory['errors'])} 批（见 flow-layouts.json）")
    if not found:
        print('[flow-layout] 该租户无流程布局（已落清单，属正常结果）')
    return 0


if __name__ == '__main__':
    sys.exit(main())
