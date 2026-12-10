#!/usr/bin/env python3
"""全量对象枚举：当前租户全部对象（自定义 + 预置/标准）。

数据源 = `sharedev dev-metadata download --all` 落盘的 object describe 字典
（`.sharedev/dev-metadata/objects/*.md`）。**不用 `object list` 表格解析**——
该表格 apiName 列固定 34 字符宽会把长名截断（实测
CustomerServiceStatusChangeRecordObj → CustomerServiceStatusChangeRecordO），
按截断名 pull 必失败。

用法（在 enterpriseRoot 下执行）:
  python3 enumerate_objects.py                     # 打印 CUSTOM=/STANDARD=/ALL=
  python3 enumerate_objects.py --json out.json     # 另存 JSON 清单
  python3 enumerate_objects.py --print all|custom|standard
  python3 enumerate_objects.py --meta-dir <dir>    # 指定字典目录（默认 .sharedev/dev-metadata/objects）
  python3 enumerate_objects.py --verify-remote     # 与 object list 总数对账（只看数量，不取 apiName）

判据: Define Type = custom → 自定义对象；其余（package/standard/default）→ 标准/预置对象；
      Active = false 的对象跳过（服务端未启用，pull 无意义）。
"""
import argparse
import glob
import json
import os
import re
import subprocess
import sys

ROW = re.compile(r'^\|\s*([^|]+?)\s*\|\s*([^|]+?)\s*\|', re.M)
SUMMARY = re.compile(r'## Summary(.*?)(?:\n## |\Z)', re.S)


def summary_kv(txt):
    """只解析 Summary 段——对象 md 的 Layouts/Fields 段里也有「| API Name | layout_xxx |」行，
    全局取末次匹配会把布局名当对象名。"""
    seg = SUMMARY.search(txt)
    if not seg:
        return {}
    return {k.strip(): v.strip() for k, v in ROW.findall(seg.group(1))}


def load(meta_dir):
    if not os.path.isdir(meta_dir):
        sys.exit(f'字典目录不存在: {meta_dir}\n先执行: sharedev dev-metadata download --all --output .sharedev/dev-metadata')
    custom, standard, inactive = [], [], []
    for f in glob.glob(f'{meta_dir}/*.md'):
        name = os.path.basename(f)[:-3]
        if name == 'objects':
            continue
        kv = summary_kv(open(f, encoding='utf-8', errors='ignore').read())
        api = kv.get('API Name') or name
        if kv.get('Active', 'true').lower() == 'false':
            inactive.append(api)
            continue
        (custom if kv.get('Define Type') == 'custom' else standard).append(api)
    return sorted(set(custom)), sorted(set(standard)), sorted(set(inactive))


def main():
    p = argparse.ArgumentParser()
    p.add_argument('--meta-dir', default='.sharedev/dev-metadata/objects')
    p.add_argument('--json')
    p.add_argument('--print', dest='mode', choices=['all', 'custom', 'standard'])
    p.add_argument('--verify-remote', action='store_true')
    a = p.parse_args()

    custom, standard, inactive = load(a.meta_dir)
    data = {'custom': custom, 'standard': standard, 'inactive': inactive,
            'total': len(custom) + len(standard)}
    if a.json:
        json.dump(data, open(a.json, 'w', encoding='utf-8'), ensure_ascii=False, indent=2)

    if a.verify_remote:
        out = subprocess.run(['sharedev', 'object-dev', 'object', 'list'],
                             capture_output=True, text=True)
        n = len(re.findall(r'\s(package|custom)\s+\d{4}-\d{2}-\d{2}', out.stdout))
        print(f'# 远端 object list 行数={n}，字典启用对象={data["total"]}，'
              f'{"一致" if n == data["total"] else "不一致（以字典为准，必要时重跑 dev-metadata download）"}',
              file=sys.stderr)

    if a.mode == 'all':
        print(','.join(custom + standard))
    elif a.mode:
        print(','.join(data[a.mode]))
    else:
        print(f'# 自定义 {len(custom)} / 标准 {len(standard)} / 停用 {len(inactive)} / 合计 {data["total"]}',
              file=sys.stderr)
        print('CUSTOM=' + ','.join(custom))
        print('STANDARD=' + ','.join(standard))
        print('ALL=' + ','.join(custom + standard))


if __name__ == '__main__':
    main()
