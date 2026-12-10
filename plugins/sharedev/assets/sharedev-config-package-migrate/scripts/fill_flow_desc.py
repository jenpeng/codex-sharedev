#!/usr/bin/env python3
"""流程定义描述补全：description 缺失/null/空串/纯空白时填入默认文案。

用法: python3 fill_flow_desc.py [<enterpriseRoot>] [--dry-run] [--desc "文案"]

扫描: tenant-config/workflow/*/workflow.json
      tenant-config/approval/*/workflow.json
只补空值，不覆盖已有描述；幂等。
"""
import argparse
import glob
import json
import os
import sys

DEFAULT_DESC = '由配置包自动部署'


def blank(v):
    return v is None or (isinstance(v, str) and not v.strip())


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('root', nargs='?', default='.')
    ap.add_argument('--dry-run', action='store_true')
    ap.add_argument('--desc', default=DEFAULT_DESC)
    a = ap.parse_args()
    root = a.root.rstrip('/')

    files = sorted(glob.glob(f'{root}/tenant-config/workflow/*/workflow.json')
                   + glob.glob(f'{root}/tenant-config/approval/*/workflow.json'))
    if not files:
        print(f'[WARN] 未找到流程定义: {root}/tenant-config/{{workflow,approval}}/*/workflow.json')
        return 0

    filled = 0
    for p in files:
        sid = os.path.basename(os.path.dirname(p))
        try:
            d = json.load(open(p, encoding='utf-8'))
        except Exception as e:
            print(f'  [FAIL] {sid}: {e}')
            continue
        if not isinstance(d, dict):
            continue
        cur = d.get('description')
        if not blank(cur):
            continue
        filled += 1
        print(f"  [{'DRY' if a.dry_run else 'FILL'}] {sid}: {cur!r} -> {a.desc!r}")
        if not a.dry_run:
            d['description'] = a.desc
            with open(p, 'w', encoding='utf-8') as f:
                json.dump(d, f, ensure_ascii=False, indent=2)

    print(f"流程定义 {len(files)} 条，描述为空 {filled} 条"
          f"{'（dry-run 未写入）' if a.dry_run else '，已全部填充'}")
    return 0


if __name__ == '__main__':
    sys.exit(main())
