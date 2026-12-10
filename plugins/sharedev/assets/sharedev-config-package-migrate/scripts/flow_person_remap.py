#!/usr/bin/env python3
"""流程人员/角色重映射（B2 类）。

审批流节点 person 为源租户用户 id、role 为源租户角色 id，跨租户无意义。
本脚本把 person 统一改写为指定管理员 userId（从 certificate 解码，见 cert_userid.py），
role 节点改写为平台相对角色（ext_process，如 applicant_dept_leader），
然后可直接 approval-dev deploy。

用法:
  python3 flow_person_remap.py --dir tenant-config/approval \
      --admin-id 1000 [--relative-role applicant_dept_leader]
"""
import json, sys, glob, os

args = sys.argv[1:]


def opt(n, default=None):
    return args[args.index(n) + 1] if n in args else default


d = opt('--dir').rstrip('/')
admin = opt('--admin-id')
role = opt('--relative-role', 'applicant_dept_leader')

for f in sorted(glob.glob(os.path.join(d, '*', 'workflow.json'))):
    wf = json.load(open(f))
    n_p = n_r = 0

    def walk(o):
        global n_p, n_r
        if isinstance(o, dict):
            a = o.get('assignee')
            if isinstance(a, dict):
                if a.get('person'):
                    a['person'] = [admin]; n_p += 1
                if a.get('role'):
                    a.pop('role'); a['ext_process'] = [role]; n_r += 1
            for v in o.values(): walk(v)
        elif isinstance(o, list):
            for v in o: walk(v)
    walk(wf)
    open(f, 'w').write(json.dumps(wf, ensure_ascii=False, separators=(',', ':')))
    print(f'{os.path.dirname(f).split("/")[-1]}: person 节点 {n_p} 个 -> {admin}；role 节点 {n_r} 个 -> ext_process {role}')
