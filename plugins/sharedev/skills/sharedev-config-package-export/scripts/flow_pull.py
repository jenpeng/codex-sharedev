#!/usr/bin/env python3
"""按 list 结果逐个拉取流程完整定义并落盘（工作流 / 审批流）。

用法: python3 flow_pull.py <exportRoot> [<inventoryDir>]

落盘约定（与安装侧一致）:
  tenant-config/workflow/<sourceWorkflowId>/workflow.json   <- detail data.workflow
  tenant-config/approval/<srcWorkflowId>/workflow.json     <- detail data.workflow
  tenant-config/approval/<srcWorkflowId>/execution.json    <- detail data.execution
  tenant-config/approval/<srcWorkflowId>/rule.json         <- detail data.workflowRule

变量随定义体原样保留：workflow.variables / customVariableTable / custom_variable##。
结果写入 <inventoryDir>/flow-count.json，供 verify_package.py 对账。
"""
import json
import os
import re
import subprocess
import sys

root = (sys.argv[1] if len(sys.argv) > 1 else '.').rstrip('/')
inv = (sys.argv[2] if len(sys.argv) > 2 else f'{root}-work/_inventory').rstrip('/')
os.makedirs(inv, exist_ok=True)

HEX24 = re.compile(r'^[0-9a-f]{24}$')
DROP_KEYS = {'tenant_id', 'ruleId', 'modifyTime', 'createTime', 'creator', 'modifier'}


def rows(name):
    path = f'{inv}/{name}'
    if not os.path.exists(path):
        return []
    t = open(path, encoding='utf-8').read()
    i = t.find('{')
    if i < 0:
        return []
    try:
        d = json.loads(t[i:t.rfind('}') + 1])
    except Exception:
        return []
    data = d.get('data') or {}
    return data.get('datas') or data.get('result') or data.get('data') or []


def strip(o):
    """递归剔除服务端记录 id 与审计字段，保留业务结构与变量。"""
    if isinstance(o, dict):
        out = {}
        for k, v in o.items():
            if k in DROP_KEYS:
                continue
            if k == 'id' and isinstance(v, str) and HEX24.match(v):
                continue
            out[k] = strip(v)
        return out
    if isinstance(o, list):
        return [strip(x) for x in o]
    return o


def detail(cmd, sid):
    r = subprocess.run(['sharedev', cmd, 'detail', '--sourceWorkflowId', sid],
                       capture_output=True, text=True, timeout=180)
    t = r.stdout
    i = t.find('{')
    if i < 0:
        raise RuntimeError((r.stderr or t)[:200])
    d = json.loads(t[i:t.rfind('}') + 1])
    if not d.get('success'):
        raise RuntimeError(str(d.get('message'))[:200])
    return d.get('data') or {}


def dump(path, obj):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, 'w', encoding='utf-8') as f:
        json.dump(obj, f, ensure_ascii=False, indent=2)


def has_custom_var(obj):
    s = json.dumps(obj, ensure_ascii=False)
    return 'custom_variable##' in s or 'customVariableTable' in s


report = {
    'workflow': {'expected': 0, 'written': 0, 'custom_variable_flows': [], 'failed': []},
    'approval': {'expected': 0, 'written': 0, 'custom_variable_flows': [], 'failed': []},
    'bpm': {'expected': len(rows('bpm-list-all.log')), 'written': 0,
            'note': 'BPM detail 需数据库记录 id，目录约定未验证，未落盘'},
    'stage': {'expected': len(rows('stage-list-all.log')), 'written': 0,
              'note': '阶段推进器不支持自定义变量，安装侧目录约定未验证，未落盘'},
}

# 工作流
for r in rows('workflow-list-all.log'):
    sid = r.get('sourceWorkflowId')
    if not sid:
        continue
    report['workflow']['expected'] += 1
    try:
        body = strip(detail('workflow-dev', sid).get('workflow') or {})
        dump(f'{root}/tenant-config/workflow/{sid}/workflow.json', body)
        report['workflow']['written'] += 1
        if has_custom_var(body):
            report['workflow']['custom_variable_flows'].append(sid)
    except Exception as e:
        report['workflow']['failed'].append(f'{sid}: {e}')

# 审批流（list 字段名是 srcWorkflowId）
for r in rows('approval-list-all.log'):
    sid = r.get('srcWorkflowId') or r.get('sourceWorkflowId')
    if not sid:
        continue
    report['approval']['expected'] += 1
    try:
        data = detail('approval-dev', sid)
        for key, fname in (('workflow', 'workflow.json'), ('execution', 'execution.json'),
                           ('workflowRule', 'rule.json')):
            if isinstance(data.get(key), (dict, list)):
                dump(f'{root}/tenant-config/approval/{sid}/{fname}', strip(data[key]))
        report['approval']['written'] += 1
        if has_custom_var(strip(data.get('workflow') or {})):
            report['approval']['custom_variable_flows'].append(sid)
    except Exception as e:
        report['approval']['failed'].append(f'{sid}: {e}')

json.dump(report, open(f'{inv}/flow-count.json', 'w', encoding='utf-8'), ensure_ascii=False, indent=2)

print(f"工作流 {report['workflow']['written']}/{report['workflow']['expected']}，"
      f"审批流 {report['approval']['written']}/{report['approval']['expected']}"
      f"（含自定义变量 {len(report['workflow']['custom_variable_flows']) + len(report['approval']['custom_variable_flows'])} 条）")
for k in ('workflow', 'approval'):
    for e in report[k]['failed']:
        print(f"  [FAIL] {k} {e}")
if report['bpm']['expected'] or report['stage']['expected']:
    print(f"  [NOTE] BPM {report['bpm']['expected']} 条、阶段推进器 {report['stage']['expected']} 条未落盘定义（见 flow-count.json note）")
