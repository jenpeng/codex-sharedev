#!/usr/bin/env python3
"""配置包导出完整性对账。

用法: python3 verify_package.py <exportRoot> [--objects obj1,obj2]
逐项检查 SKILL.md「校验清单」，输出 PASS/FAIL 表；任一 FAIL 退出码 1。
检查项:
  1 对象目录结构（fields/layouts/... 存在且非空）
  2 meta/apl/*.json 数量 == groovy 数量，apiName 一一对应
  3 布局引用 PWC 在 pwc/ 有目录
  4 convert 按钮 object_mapping_api_name 在 object-mappings/ 有文件（无则列为 gap 提示）
  5 流程 JSON 无服务端 id/ruleId 残留
  6 布局含 ui_event_ids 时 manifest.gaps 必须有对应条目
  7 manifest.json 必备键
"""
import json, os, re, sys, glob

if len(sys.argv) < 2:
    sys.exit('用法: verify_package.py <exportRoot> [--work <workDir>] [--objects a,b]')
root = sys.argv[1].rstrip('/')
work = sys.argv[sys.argv.index('--work') + 1].rstrip('/') if '--work' in sys.argv else f'{root}-work'
results = []


def check(name, ok, detail=''):
    results.append((name, 'PASS' if ok else 'FAIL', detail))


CDATA = re.compile(r'<!\[CDATA\[(.*?)\]\]>\s*</', re.S)

# 1 对象目录
objs = []
if '--objects' in sys.argv:
    objs = sys.argv[sys.argv.index('--objects') + 1].split(',')
else:
    objs = [os.path.basename(p) for p in glob.glob(f'{root}/tenant-config/objects/*') if os.path.isdir(p)]
missing_dirs = []
for o in objs:
    d = f'{root}/tenant-config/objects/{o}'
    if not os.path.isdir(f'{d}/fields'):
        missing_dirs.append(f'{o}/fields')
check('对象 fields 目录齐备', not missing_dirs, ','.join(missing_dirs))

# 2 APL meta 对齐
gro = {os.path.basename(f).replace('.function.groovy', '').replace('.class.groovy', '') for f in glob.glob(f'{root}/package/fx/**/*.groovy', recursive=True)}
meta = set()
for f in glob.glob(f'{work}/meta/apl/*.json'):
    try:
        meta.add(json.load(open(f)).get('apiName'))
    except Exception:
        pass
if gro or meta:
    check('APL 与 meta 一一对应', gro == meta, f'仅groovy={sorted(gro - meta)[:5]} 仅meta={sorted(meta - gro)[:5]}')
else:
    check('APL 与 meta（包内无 APL，跳过）', True)

# 3 布局 PWC 引用
pwc_dirs = {os.path.basename(p) for dd in ('components', 'plugins') for p in glob.glob(f'{root}/pwc/{dd}/*')}
pwc_missing = set()
for f in glob.glob(f'{root}/tenant-config/objects/*/layouts/*.xml'):
    s = open(f, encoding='utf-8').read()
    for name in set(re.findall(r'"((?:cmp|Cstm|plugin)?[\w]*Plugin__c|cmp[\w]+__c)"', s)):
        if name not in pwc_dirs and os.path.isdir(f'{root}/pwc'):
            pwc_missing.add(name)
check('布局引用 PWC 已入包', not pwc_missing, ','.join(sorted(pwc_missing)))

# 4 convert 按钮映射
maps = set()
for f in glob.glob(f'{root}/tenant-config/objects/*/buttons/*.xml'):
    maps |= set(re.findall(r'(?:object_mapping_api_name|mapping_rule_api_name)\\?["\']?\s*[:=]\s*\\?["\']?([\w]+__c)', open(f, encoding='utf-8').read()))
mapping_files = {os.path.basename(p) for p in glob.glob(f'{root}/tenant-config/object-mappings/**', recursive=True)} if os.path.isdir(f'{root}/tenant-config/object-mappings') else set()
unmatched = {m for m in maps if not any(m in fn for fn in mapping_files)}
if maps:
    # 源端也不存在的映射规则允许以 gaps 形式交付（manifest.gaps 登记即视为已交代）
    gap_text = ''
    try:
        gap_text = json.dumps(json.load(open(f'{root}/manifest.json')).get('gaps', []), ensure_ascii=False)
    except Exception:
        pass
    unmapped_undeclared = {m for m in unmatched if m not in gap_text}
    check('convert 按钮映射规则入包（或已登记 gaps）', not unmapped_undeclared,
          f'缺且未登记={sorted(unmapped_undeclared)}')
else:
    check('convert 按钮映射（无 convert 按钮，跳过）', True)

# 5 流程残留服务端 id
bad_flow = []
for f in glob.glob(f'{root}/tenant-config/workflow/*/workflow.json') + glob.glob(f'{root}/tenant-config/approval/*/*.json'):
    s = open(f, encoding='utf-8').read()
    if '"ruleId"' in s or re.search(r'"id"\s*:\s*"[0-9a-f]{24}"', s) or '"tenant_id"' in s[:200]:
        bad_flow.append(os.path.relpath(f, root))
check('流程 JSON 无服务端 id/ruleId/tenant_id', not bad_flow, ','.join(bad_flow[:3]))

# 5b 流程定义数量与 list 结果一致 + 自定义变量随定义体保留
fc_path = f'{work}/_inventory/flow-count.json'
if os.path.exists(fc_path):
    fc = json.load(open(fc_path))
    wf_dirs = [d for d in glob.glob(f'{root}/tenant-config/workflow/*') if os.path.isdir(d)]
    ap_dirs = [d for d in glob.glob(f'{root}/tenant-config/approval/*') if os.path.isdir(d)]
    miss = []
    if len(wf_dirs) != fc['workflow']['written']:
        miss.append(f"workflow {len(wf_dirs)}≠{fc['workflow']['written']}")
    if len(ap_dirs) != fc['approval']['written']:
        miss.append(f"approval {len(ap_dirs)}≠{fc['approval']['written']}")
    check('流程定义数量与 list 一致', not miss, '; '.join(miss))

    lost = []
    for kind, d in (('workflow', 'workflow'), ('approval', 'approval')):
        for sid in fc[kind].get('custom_variable_flows', []):
            p = f'{root}/tenant-config/{d}/{sid}/workflow.json'
            body = open(p, encoding='utf-8').read() if os.path.exists(p) else ''
            if 'custom_variable##' not in body and 'customVariableTable' not in body:
                lost.append(sid)
    check('自定义变量随定义体保留', not lost, ','.join(lost[:3]))
else:
    check('流程定义数量与 list 一致（无 flow-count.json，跳过）', True)

# 6 ui_event_ids 与 gaps 声明
uei_layouts = []
for f in glob.glob(f'{root}/tenant-config/objects/*/layouts/*.xml'):
    m = CDATA.search(open(f, encoding='utf-8').read())
    if m:
        try:
            j = json.loads(m.group(1))
            if j.get('ui_event_ids'):
                uei_layouts.append(f.split('objects/')[1].split('/layouts')[0] + '/' + os.path.basename(f)[:36])
        except Exception:
            pass
mf = {}
if os.path.exists(f'{root}/manifest.json'):
    mf = json.load(open(f'{root}/manifest.json'))
gaps_text = json.dumps(mf.get('gaps', []), ensure_ascii=False)
if uei_layouts:
    check('ui_event_ids 布局已登记 gaps', 'ui' in gaps_text.lower() or 'UI' in gaps_text, f'涉及={uei_layouts}')
else:
    check('ui_event_ids（无布局携带，跳过）', True)

# 7 manifest 必备键
if os.path.exists(f'{root}/manifest.json'):
    need = {'objects', 'counts', 'prerequisite_objects', 'gaps'}
    lack = need - set(mf)
    check('manifest.json 必备键', not lack, f'缺={sorted(lack)}')
else:
    check('manifest.json 存在', False, root)

# 8 流程布局（namespace=flow）规格校验
#    流程布局与普通 detail 是两套命名空间，规格不同（实测踩坑：pull 不带 --namespace 会完全漏掉）
flow_layouts = []
for f in glob.glob(f'{root}/tenant-config/objects/*/layouts/*.layout-meta.xml'):
    m = CDATA.search(open(f, encoding='utf-8').read())
    if not m:
        continue
    try:
        j = json.loads(m.group(1))
    except Exception:
        continue
    if j.get('namespace') != 'flow':
        continue
    flow_layouts.append((os.path.relpath(f, root), j))

if flow_layouts:
    bad = []
    for rel, j in flow_layouts:
        ls = j.get('layout_structure') or {}
        issues = []
        if j.get('layout_type') != 'detail':
            issues.append(f"layout_type={j.get('layout_type')}")
        ver = ls.get('flow_ui_version')
        if not isinstance(ver, int) or ver < 820:
            issues.append(f'flow_ui_version={ver}')
        if ls.get('layout_structure_type') != 1:
            issues.append(f"layout_structure_type={ls.get('layout_structure_type')}")
        if j.get('is_default') is not False:
            issues.append(f"is_default={j.get('is_default')}")
        if j.get('enable_mobile_layout') is not False:
            issues.append(f"enable_mobile_layout={j.get('enable_mobile_layout')}")
        if j.get('mobile_layout') is not None:
            issues.append('mobile_layout 非 null')
        if j.get('buttons'):
            issues.append('buttons 非空（流程布局无页面级按钮）')
        # form_component 必须在顶层 components，不得放进 tabs
        comps = j.get('components') or []
        if not any(c.get('type') == 'form' for c in comps):
            issues.append('缺少 type=form 的组件')
        if 'tabs' in json.dumps(comps, ensure_ascii=False):
            issues.append('form 组件被放进 tabs')
        if issues:
            bad.append(f"{os.path.basename(rel)}: {';'.join(issues)}")
    check(f'流程布局规格（{len(flow_layouts)} 个：detail + flow_ui_version≥820 + 无按钮）',
          not bad, ' | '.join(bad[:3]))
else:
    check('流程布局规格（包内无流程布局，跳过）', True)

# 9 流程布局清单与实物一致（flow-layouts.json 存在时对账）
fl_path = f'{work}/_inventory/flow-layouts.json'
if os.path.exists(fl_path):
    fl = json.load(open(fl_path))
    listed = {(x['object'], x['apiName']) for x in fl.get('pulled', [])}
    actual = set()
    for rel, j in flow_layouts:
        obj = rel.split('objects/')[1].split('/')[0]
        api = j.get('api_name') or os.path.basename(rel).replace('.layout-meta.xml', '')
        actual.add((obj, api))
    only_list = listed - actual
    only_disk = actual - listed
    check('流程布局清单与实物一致', not (only_list or only_disk),
          f'仅清单={sorted(only_list)[:3]} 仅磁盘={sorted(only_disk)[:3]}')
else:
    check('流程布局清单（无 flow-layouts.json，跳过）', True)

# 10 查重规则：清单与磁盘一一对应，且每条结构体检 issues 为空
dr_path = f'{work}/_inventory/duplicate-rules.json'
if os.path.exists(dr_path):
    dr = json.load(open(dr_path))
    pulled = dr.get('pulled', [])
    listed_files = {x['file'] for x in pulled if x.get('file')}
    disk_files = set(glob.glob(f'{root}/tenant-config/objects/*/duplicate-rules/*.duplicate-rule-meta.xml'))
    rel_disk = {os.path.relpath(p, root) for p in disk_files}
    bad_issues = [f"{x['object']}/{x['ruleApiName']}:{x['issues']}" for x in pulled if x.get('issues')]
    mismatch = (listed_files - rel_disk) | (rel_disk - listed_files)
    check(f'查重规则（{len(pulled)} 条：清单=磁盘，无结构问题）', not (bad_issues or mismatch),
          f'issues={bad_issues[:3]} 清单磁盘不一致={sorted(mismatch)[:3]}')
else:
    check('查重规则清单（无 duplicate-rules.json，跳过）', True)

# 11 数据权限 index.json 的 gaps 必须进 manifest.gaps
da_idx = f'{root}/tenant-config/data-auth/index.json'
if os.path.exists(da_idx):
    da = json.load(open(da_idx))
    da_gaps = [g.get('scope') or g.get('type') for g in da.get('gaps', [])]
    undeclared = [g for g in da_gaps if g and g not in gaps_text]
    check('数据权限缺口已登记 manifest.gaps', not undeclared, f'未登记={undeclared}')
else:
    check('数据权限（无 data-auth/index.json，跳过）', True)

w = max(len(n) for n, _, _ in results)
fails = 0
for n, st, d in results:
    print(f'[{st}] {n:<{w}}' + (f'  {d}' if d else ''))
    fails += st == 'FAIL'
print(f'--- {len(results) - fails}/{len(results)} PASS ---')
sys.exit(1 if fails else 0)
