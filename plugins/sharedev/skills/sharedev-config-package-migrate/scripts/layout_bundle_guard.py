#!/usr/bin/env python3
"""布局推送字段载荷守卫。

CLI 的 layout push 会把 fields/ 目录全部字段 XML 作为 describeData.fields 整包捎带，
服务端对整包做许可校验（如 object_reference 自定义字段上限）。未创建成功/暂缓的字段
留在 fields/ 会拖垮布局推送。本脚本把这些字段移入 .sharedev/tmp/ 留档（不动源包），
推送成功后可 --restore 回填。

用法:
  # 隔离：将列表内字段移出 fields/（或 --list-file 每行一个 api_name）
  python3 layout_bundle_guard.py quarantine --fields-dir tenant-config/objects/AccountObj/fields \
      --api-names a__c,b__c [--tmp-dir .sharedev/tmp/deferred-fields-YYYY-MM-DD]

  # 回填：把 tmp 目录下字段移回 fields/
  python3 layout_bundle_guard.py restore --fields-dir tenant-config/objects/AccountObj/fields \
      --tmp-dir .sharedev/tmp/deferred-fields-YYYY-MM-DD
"""
import sys, os, shutil, glob

args = sys.argv[1:]
action = args[0]


def opt(name):
    return args[args.index(name) + 1] if name in args else None


if action == 'quarantine':
    fd = opt('--fields-dir').rstrip('/')
    tmp = opt('--tmp-dir') or '.sharedev/tmp/quarantined-fields'
    names = []
    if '--api-names' in args:
        names += opt('--api-names').split(',')
    if '--list-file' in args:
        names += [l.strip() for l in open(opt('--list-file')) if l.strip()]
    os.makedirs(tmp, exist_ok=True)
    moved = 0
    for n in names:
        src = os.path.join(fd, f'{n}.field-meta.xml')
        if os.path.exists(src):
            shutil.move(src, os.path.join(tmp, f'{n}.field-meta.xml'))
            moved += 1
        else:
            print(f'skip(不存在): {n}')
    print(f'已隔离 {moved} 个字段 -> {tmp}')
elif action == 'restore':
    fd = opt('--fields-dir').rstrip('/')
    tmp = opt('--tmp-dir')
    moved = 0
    for src in glob.glob(os.path.join(tmp, '*.field-meta.xml')):
        shutil.move(src, os.path.join(fd, os.path.basename(src)))
        moved += 1
    print(f'已回填 {moved} 个字段 -> {fd}')
else:
    sys.exit('action 须为 quarantine|restore')
