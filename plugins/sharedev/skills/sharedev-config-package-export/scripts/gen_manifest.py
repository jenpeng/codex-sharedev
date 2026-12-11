#!/usr/bin/env python3
"""生成导出包 manifest.json（安装侧契约清单）。

用法: python3 gen_manifest.py <exportRoot>
依赖: _inventory/{object-enum.json,counts.json,std-customized.txt}、_inventory/closure-scan.md、
      tenant-config/{objects,workflow,approval,object-mappings}。
"""
import json
import os
import re
import sys
from datetime import datetime

root = (sys.argv[1] if len(sys.argv) > 1 else '.').rstrip('/')
_args = sys.argv[1:]
work = _args[_args.index('--work') + 1].rstrip('/') if '--work' in _args else f'{root}-work'
inv = f'{work}/_inventory'


def load(name, default):
    try:
        return json.load(open(f'{inv}/{name}', encoding='utf-8'))
    except Exception:
        return default


enum = load('object-enum.json', {})
counts = load('counts.json', {})
custom = enum.get('custom', [])
standard = enum.get('standard', [])
inactive = enum.get('inactive_objects', [])

customized = {}
try:
    for line in open(f'{inv}/std-customized.txt', encoding='utf-8'):
        if line.strip() and not line.startswith('#'):
            name, _, n = line.strip().partition(',')
            customized[name] = int(n or 0)
except FileNotFoundError:
    pass

# 从闭包报告提取缺失对象与包外 APL 类
missing_objs, missing_funcs, external_classes = [], [], []
try:
    text = open(f'{inv}/closure-scan.md', encoding='utf-8').read()
    sec = ''
    for line in text.splitlines():
        if line.startswith('## '):
            sec = line
        m = re.match(r'^- `([^`]+)`', line)
        if not m:
            continue
        name = m.group(1)
        if '缺失对象' in sec:
            missing_objs.append(name)
        elif '缺失函数' in sec or '缺函数' in sec:
            missing_funcs.append(name)
        elif '包外 APL 类' in sec:
            external_classes.append(name)
except FileNotFoundError:
    pass


def dirs(p):
    return sorted(os.path.basename(x) for x in glob_dirs(p))


def glob_dirs(p):
    return [os.path.join(p, d) for d in os.listdir(p) if os.path.isdir(os.path.join(p, d))] if os.path.isdir(p) else []


# convert 按钮引用的映射规则是否真的入包
btn_refs = set()
for f in __import__('glob').glob(f'{root}/tenant-config/objects/*/buttons/*.xml'):
    btn_refs.update(re.findall(r'object_mapping_api_name[^A-Za-z0-9]{0,6}([A-Za-z0-9_]+__c)',
                               open(f, encoding='utf-8', errors='ignore').read()))
pkg_maps = {os.path.basename(p).replace('.object-mapping-meta.xml', '')
            for p in __import__('glob').glob(f'{root}/tenant-config/object-mappings/*.object-mapping-meta.xml')}
missing_maps = sorted(x for x in btn_refs - pkg_maps if x)

gaps = [
    {'item': 'UI 事件定义体（ui_event_ids 仅有引用）', 'where': 'detail/edit 布局',
     'action': '无 CLI 导出/导入能力，需在目标环境界面重建或由安装侧按 layout-spec 重建 events'},
    {'item': '业务类型（record_type）定义', 'where': '字段 record_type.options / 场景条件',
     'action': '无独立拉取命令，源端自定义业务类型需界面重建'},
    {'item': '包外引用对象不存在于源租户', 'where': 'closure-scan.md 第一节',
     'action': '源端 APL 引用了本租户不存在的对象；目标环境若同样缺失，相关函数运行期报错，需业务方确认'},
    {'item': '包外 APL 共享类', 'where': 'closure-scan.md 第二节',
     'action': 'class 级共享函数需随包导出或目标环境预置，否则编译期 undeclared'},
]
if missing_maps:
    gaps.append({'item': 'convert 按钮映射规则缺失', 'where': 'buttons/*.xml object_mapping_api_name',
                 'action': f'源端服务端也查不到这些规则 {missing_maps}；convert 按钮在目标端不可用，需业务方重建映射'})

# 数据权限导出脚本登记的能力缺口（如 common_privilege 通道未开通）并入 gaps
_da_idx = f'{root}/tenant-config/data-auth/index.json'
if os.path.exists(_da_idx):
    try:
        _da = json.load(open(_da_idx))
        for g in _da.get('gaps', []):
            scope = g.get('scope') or g.get('type') or 'data-auth'
            gaps.append({'item': f"数据权限 {scope}：{g.get('type', '')}".strip('：'),
                         'where': 'tenant-config/data-auth/index.json',
                         'action': g.get('action', '')})
    except Exception:
        pass


manifest = {
    'generated_at': datetime.now().strftime('%Y-%m-%d %H:%M:%S'),
    'export_root': root,
    'work_dir': work,
    'objects': {
        'custom': custom,
        'standard': [{'apiName': o, 'customized': customized.get(o, 0) > 0,
                      'custom_field_count': customized.get(o, 0)} for o in standard],
    },
    'inactive_objects': inactive,
    'counts': counts,
    'flows': {'workflow': dirs(f'{root}/tenant-config/workflow'),
              'approval': dirs(f'{root}/tenant-config/approval')},
    'prerequisite_objects': missing_objs,
    'missing_mapping_rules': missing_maps,
    'gaps': gaps,
    'closure': {'missing_objects': missing_objs, 'missing_functions': missing_funcs,
                'external_apl_classes': external_classes},
}
json.dump(manifest, open(f'{root}/manifest.json', 'w', encoding='utf-8'), ensure_ascii=False, indent=2)

readme = f"""# 配置包导出说明

生成时间：{manifest['generated_at']}

## 内容

- 对象：{len(custom)} 个自定义 + {len(standard)} 个预置/标准 = {len(custom) + len(standard)}（停用 {len(inactive)} 个未导出）
- 字段 {counts.get('faces', {}).get('fields', 0)} / 布局 {counts.get('faces', {}).get('layouts', 0)} / 按钮 {counts.get('faces', {}).get('buttons', 0)} / 场景 {counts.get('faces', {}).get('scenes', 0)} / 校验规则 {counts.get('faces', {}).get('validate_rules', 0)} / 布局规则 {counts.get('faces', {}).get('layout_rules', 0)} / 查重规则 {counts.get('faces', {}).get('duplicate_rules', 0)}
- 流程 {len(manifest['flows']['workflow'])} 个工作流、{len(manifest['flows']['approval'])} 个审批流；映射规则 {len(pkg_maps)} 条；选项集 {counts.get('option_sets', 0)} 个；数据权限 {counts.get('data_auth', 0)} 个 JSON
- APL {counts.get('apl_groovy', 0)} 个 groovy（安装元信息在包外工作目录 `{work}/meta/apl/`）
- 目录：tenant-config/（对象与配置）、package/fx/（APL 源码）、pwc/、manifest.json
- 交付包不含枚举/日志/元信息等中间产物，它们在包外 `{work}/`

## 安装建议顺序（交给 sharedev-config-package-migrate）

1. 先建前置对象：{', '.join(missing_objs[:8]) or '无'}（见 manifest.prerequisite_objects）
2. object push（含 fields/ 载荷）→ 布局/按钮/规则 → 场景与导入设置
3. APL 按 `{work}/meta/apl/` 的 namespace/returnType create/push → PWC → 流程与映射规则

## 已知缺口（需人工处理，详见 manifest.gaps）

- UI 事件定义体：布局只带 `ui_event_ids`，events 需按 layout-spec 重建
- 业务类型（record_type）定义：无 CLI 导出通道，需界面重建
- 基础数据权限（common-privilege）：本租户 CLI 通道未开通，见 `tenant-config/data-auth/index.json`
{('- convert 按钮映射规则缺失：' + ', '.join(missing_maps)) if missing_maps else ''}
- 包外 APL 共享类 {len(external_classes)} 个、引用但源端不存在的对象 {len(missing_objs)} 个

## 校验

`python3 <skill>/scripts/verify_package.py {root} --work {work}` 全项 PASS 视为完整。
"""
open(f'{root}/README.md', 'w', encoding='utf-8').write(readme)

print(f"manifest.json / README.md 写入完成：对象 {len(custom)}+{len(standard)}，前置对象 {len(missing_objs)}，"
      f"包外类 {len(external_classes)}，流程 {len(manifest['flows']['workflow'])}+{len(manifest['flows']['approval'])}，"
      f"缺映射 {len(missing_maps)}")
