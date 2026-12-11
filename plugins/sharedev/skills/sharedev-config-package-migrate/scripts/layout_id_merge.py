#!/usr/bin/env python3
"""布局更新路径 _id 合并。

包内布局携带源租户 _id，推送远端已存在的布局（更新路径）会报 301114009。
本脚本先对目标端执行 layout pull（pre-pull 落地远端 _id/version），再把包内
业务内容合并远端 _id 后写回本地布局文件，最后由标准 layout push 推送。

用法（在 enterpriseRoot 下执行）:
  python3 layout_id_merge.py --pkg <packageRoot>/tenant-config/objects/<obj>/layouts \
      --work tenant-config/objects/<obj>/layouts \
      --object AccountObj --apis a.layout-meta.xml,b.layout-meta.xml \
      --types detail,edit,list,list_layout

流程: 对每个 --apis/--types 组合执行
  sharedev object-dev layout pull --objectApiName <obj> --layoutApiName <api> --type <type> --force --yes
然后以 pull 产物的 _id/version 覆盖包内容对应键，写回工作目录。
"""
import re, json, sys, subprocess, os

CDATA = re.compile(r'<!\[CDATA\[(.*)\]\]>\s*</', re.S)
AUDIT = {'tenant_id', 'tenantId', 'create_time', 'createTime', 'created_by', 'createBy',
         'last_modified_by', 'last_modified_time', 'lastModifiedTime', 'modifyTime',
         'lastModifiedBy', 'modifier', 'creator', 'is_deleted'}


def opt(n):
    return args[args.index(n) + 1] if n in args else None


args = sys.argv[1:]
pkg = opt('--pkg').rstrip('/')
work = opt('--work').rstrip('/')
obj = opt('--object')
apis = opt('--apis').split(',')
types = opt('--types').split(',')
rm_uei = '--remove-ui-event-ids' in args
deal_ui = '--deal-ui' in args

for api, typ in zip(apis, types):
    # 1) 拉远端最新 _id
    r = subprocess.run(['sharedev', 'object-dev', 'layout', 'pull', '--objectApiName', obj,
                        '--layoutApiName', api, '--type', typ, '--force', '--yes'],
                       capture_output=True, text=True, timeout=300)
    if 'SUCCESS' not in r.stdout + r.stderr:
        print(f'[skip] {api} pull 失败（远端可能不存在，走新建路径）: {api}')
        continue
    wf = os.path.join(work, f'{api}.layout-meta.xml')
    rj = json.loads(CDATA.search(open(wf).read()).group(1))
    # 2) 包内内容合并远端 _id
    pf = os.path.join(pkg, f'{api}.layout-meta.xml')
    if not os.path.exists(pf):
        print(f'[warn] 包内无 {api}，跳过'); continue
    c = open(pf).read()
    m = CDATA.search(c)
    pre, pj, post = c[:m.start(1)], json.loads(m.group(1)), c[m.end(1):]
    for k in AUDIT: pj.pop(k, None)
    if rm_uei:
        pj.pop('ui_event_ids', None)
        if deal_ui: pj['is_deal_ui'] = True
    pj['_id'] = rj['_id']
    pj['version'] = rj.get('version')
    open(wf, 'w').write(pre + json.dumps(pj, ensure_ascii=False, separators=(',', ':')) + post)
    print(f'[merged] {api} -> _id={rj["_id"]} version={rj.get("version")}')
print('完成。可执行: sharedev object-dev layout push --objectApiName <obj> --layoutApiName <api> --type <type>')
