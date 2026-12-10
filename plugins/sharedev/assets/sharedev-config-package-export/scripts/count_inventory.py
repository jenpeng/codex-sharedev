#!/usr/bin/env python3
"""统计导出包各面数量，替代逐对象 list 的远端枚举（提速关键）。

用法: python3 count_inventory.py <exportRoot> [--work <workDir>]
输出: <workDir>/_inventory/counts.json（默认 <exportRoot>-work），交付包内不落工作文件。
布局分型按文件名近似判定：edit_* → edit；list_layout_*/default_list_layout → list_layout；
含 mobile 或 list_* → list；其余 → detail。
"""
import glob
import json
import os
import re
import sys

args = sys.argv[1:]
root = (args[0] if args else '.').rstrip('/')
work = args[args.index('--work') + 1].rstrip('/') if '--work' in args else f'{root}-work'
obj_root = f'{root}/tenant-config/objects'
objs = sorted(os.path.basename(p) for p in glob.glob(f'{obj_root}/*') if os.path.isdir(p))


def n(pat):
    return len(glob.glob(pat))


def nfiles(pat):
    return len([x for x in glob.glob(pat, recursive=True) if os.path.isfile(x)])


def layout_type(f):
    b = os.path.basename(f)
    if b.startswith('edit_'):
        return 'edit'
    if b.startswith('list_layout_') or b.startswith('default_list_layout'):
        return 'list_layout'
    if 'mobile' in b or b.startswith('list_'):
        return 'list'
    return 'detail'


def layout_namespace(f):
    """按 CDATA 里的 namespace 判定；流程布局与普通 detail 是两套命名空间。

    文件名不可靠（流程布局也可能叫 detail_xxx），必须以内容为准。
    """
    try:
        t = open(f, encoding='utf-8').read()
    except OSError:
        return 'default'
    m = re.search(r'CDATA\[(.*?)\]\]>', t, re.S)
    if not m:
        return 'default'
    try:
        return (json.loads(m.group(1)).get('namespace') or 'default')
    except json.JSONDecodeError:
        return 'default'


faces = {'fields': 0, 'layouts': 0, 'layout_rules': 0, 'scenes': 0, 'buttons': 0,
         'validate_rules': 0, 'duplicate_rules': 0, 'import_settings': 0}
lt = {'detail': 0, 'edit': 0, 'list': 0, 'list_layout': 0}
ns = {'default': 0, 'flow': 0}
flow_by_obj = {}
empty_fields = []
for o in objs:
    d = f'{obj_root}/{o}'
    fc = n(f'{d}/fields/*.field-meta.xml')
    faces['fields'] += fc
    if not fc:
        empty_fields.append(o)
    faces['layouts'] += n(f'{d}/layouts/*.layout-meta.xml')
    for f in glob.glob(f'{d}/layouts/*.layout-meta.xml'):
        lt[layout_type(f)] += 1
        x = layout_namespace(f)
        ns[x] = ns.get(x, 0) + 1
        if x == 'flow':
            flow_by_obj[o] = flow_by_obj.get(o, 0) + 1
    faces['layout_rules'] += n(f'{d}/layout-rules/*.xml')
    faces['scenes'] += n(f'{d}/scenes/*.xml')
    faces['buttons'] += n(f'{d}/buttons/*.xml')
    faces['validate_rules'] += n(f'{d}/validate-rules/*.xml')
    faces['duplicate_rules'] += n(f'{d}/duplicate-rules/*.duplicate-rule-meta.xml')
    faces['import_settings'] += nfiles(f'{d}/import-settings/**/*')

data = {
    'objects': {'total': len(objs), 'custom': len([o for o in objs if o.endswith('__c')]),
                'standard': len([o for o in objs if not o.endswith('__c')]),
                'without_fields': empty_fields[:50]},
    'faces': dict(faces, layouts_by_type=lt, layouts_by_namespace=ns),
    'flow_layouts': {'total': ns.get('flow', 0),
                     'objects': sorted(flow_by_obj),
                     'by_object': flow_by_obj},
    'object_extensions': n(f'{root}/tenant-config/object-extensions/*.xml'),
    'object_plugins': nfiles(f'{root}/tenant-config/object-plugins/**/*'),
    'workflows': len([p for p in glob.glob(f'{root}/tenant-config/workflow/*') if os.path.isdir(p)]),
    'approvals': len([p for p in glob.glob(f'{root}/tenant-config/approval/*') if os.path.isdir(p)]),
    'object_mappings': n(f'{root}/tenant-config/object-mappings/*.object-mapping-meta.xml'),
    'option_sets': n(f'{root}/tenant-config/option-sets/*.xml'),
    'duplicate_rules': faces['duplicate_rules'],
    'data_auth': n(f'{root}/tenant-config/data-auth/*.json'),
    'apl_groovy': nfiles(f'{root}/package/fx/**/*.groovy'),
    'apl_meta': n(f'{work}/meta/apl/*.json'),
    'pwc_components': len([p for p in glob.glob(f'{root}/pwc/components/*') if os.path.isdir(p)]),
    'pwc_plugins': len([p for p in glob.glob(f'{root}/pwc/plugins/*') if os.path.isdir(p)]),
}
os.makedirs(f'{work}/_inventory', exist_ok=True)
json.dump(data, open(f'{work}/_inventory/counts.json', 'w', encoding='utf-8'), ensure_ascii=False, indent=2)
print(f"对象 {data['objects']['total']}（自定义 {data['objects']['custom']} / 标准 {data['objects']['standard']}）"
      f" 字段 {faces['fields']} 布局 {faces['layouts']}（流程布局 {ns.get('flow', 0)}）"
      f" 按钮 {faces['buttons']} 场景 {faces['scenes']}"
      f" 校验规则 {faces['validate_rules']} 布局规则 {faces['layout_rules']}"
      f" 查重规则 {faces['duplicate_rules']}"
      f" 流程 {data['workflows']} 审批 {data['approvals']} APL {data['apl_groovy']}")
