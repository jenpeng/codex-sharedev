#!/usr/bin/env python3
"""标准对象定制痕迹扫描：从本地 dev-metadata 字典筛出承载自定义字段的标准对象。

用途：**仅用于 manifest.json 给 standard 组打 `customized: true/false` 标注**，
不参与导出范围筛选——导出默认已含全部标准对象（见 SKILL.md「对象范围」）。

用法: python3 scan_std_candidates.py <enterpriseRoot>/.sharedev/dev-metadata/objects
判据（行级精确，避免 Summary 布局行/default__c 误报）:
  对象文件 = *.md（排除 objects.md 全局清单）；apiName 不以 __c 结尾 = 标准对象；
  字段表数据行同时满足「首单元格字段名以 __c 结尾」且「含 | custom |（define_type 列）」才算自定义字段。
输出: 每行「对象,自定义字段数」，仅列 count>=1 者。零远端调用。
"""
import sys, os, re, glob

d = (sys.argv[1] if len(sys.argv) > 1 else '.sharedev/dev-metadata/objects').rstrip('/')
if not os.path.isdir(d):
    sys.exit(f'目录不存在: {d}（先执行 sharedev dev-metadata download --all --output dev-metadata）')

FIELD_ROW = re.compile(r'^\|\s*([A-Za-z0-9_]+__c)\s*\|[^|]*\|[^|]*\|\s*custom\s*\|')
rows = []
for f in sorted(glob.glob(f'{d}/*.md')):
    name = os.path.basename(f)[:-3]
    if name == 'objects' or name.endswith('__c'):
        continue  # 全局清单文件 / 自定义对象本身
    n = 0
    for line in open(f, encoding='utf-8', errors='ignore'):
        m = FIELD_ROW.match(line)
        if m and m.group(1) not in ('',):
            n += 1
    if n:
        rows.append((name, n))

for name, n in rows:
    print(f'{name},{n}')
print(f'# 合计 {len(rows)} 个标准对象有定制痕迹')
