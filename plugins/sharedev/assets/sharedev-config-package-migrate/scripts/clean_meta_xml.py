#!/usr/bin/env python3
"""本地落位清洗：剥离服务端托管键 + F 类摘除 + 布局三件套 + 按钮 actions/roles 处置。

用法（ flags 可组合，作用于指定目录下所有 *-meta.xml / *.xml 的 CDATA JSON）:
  python3 clean_meta_xml.py <dir> \
      [--keep-id]              # 布局推送必须保留 _id（更新路径按 _id 匹配）；默认剥除
      [--remove-ui-event-ids]  # detail/edit 布局摘除 ui_event_ids 键
      [--deal-ui]              # 同层补 is_deal_ui:true（配合 --remove-ui-event-ids）
      [--rebuild-actions]      # 按钮 button.actions 从 post_actions[].id 重建（CLI 必填，自洽配对）
      [--clear-roles]          # 按钮 roles 清空（源端角色 id 跨租户无意义）
      [--audit-keys]           # 剥离 tenant/审计键（默认开启，--no-audit 关闭）

示例:
  # 布局目录（保留 _id + 三件套）
  python3 clean_meta_xml.py tenant-config/objects/AccountObj/layouts --keep-id --remove-ui-event-ids --deal-ui
  # 按钮目录
  python3 clean_meta_xml.py tenant-config/objects/AccountObj/buttons --rebuild-actions --clear-roles
"""
import re, json, sys, glob, os

args = sys.argv[1:]
d = args[0].rstrip('/')
keep_id = '--keep-id' in args
rm_uei = '--remove-ui-event-ids' in args
deal_ui = '--deal-ui' in args
rebuild_actions = '--rebuild-actions' in args
clear_roles = '--clear-roles' in args
strip_audit = '--no-audit' not in args

AUDIT = {'tenant_id', 'tenantId', 'create_time', 'createTime', 'created_by', 'createBy',
         'last_modified_by', 'last_modified_time', 'lastModifiedTime', 'modifyTime',
         'lastModifiedBy', 'modifier', 'creator', 'is_deleted'}

CDATA = re.compile(r'<!\[CDATA\[(.*)\]\]>\s*</', re.S)
changed = 0
for f in sorted(glob.glob(os.path.join(d, '**', '*.xml'), recursive=True)):
    c = open(f).read()
    m = CDATA.search(c)
    if not m: continue
    pre, j, post = c[:m.start(1)], json.loads(m.group(1)), c[m.end(1):]
    orig = json.dumps(j, sort_keys=True)

    if strip_audit:
        targets = [j] if isinstance(j, dict) else []
        for t in targets:
            for k in list(t.keys()):
                if k in AUDIT: t.pop(k)
        # button 顶层 button 对象同样处理
        if isinstance(j.get('button'), dict):
            for k in list(j['button'].keys()):
                if k in AUDIT: j['button'].pop(k)
    if not keep_id and isinstance(j, dict):
        j.pop('_id', None)
    if rm_uei and isinstance(j, dict):
        j.pop('ui_event_ids', None)
        if deal_ui: j['is_deal_ui'] = True
    if isinstance(j, dict) and j.get('button') is not None:
        b = j['button']
        pa = j.get('post_actions') or []
        if rebuild_actions:
            b['actions'] = [a['id'] for a in pa if a.get('id')]
        if clear_roles:
            j['roles'] = []
    new = json.dumps(j, sort_keys=True)
    if new != orig:
        open(f, 'w').write(pre + json.dumps(j, ensure_ascii=False, separators=(',', ':')) + post)
        changed += 1
        print(f'cleaned: {os.path.relpath(f, d)}')
print(f'共清洗 {changed} 个文件')
