#!/usr/bin/env python3
"""配置包依赖体检：输出包外缺失对象 / 疑似包外 APL 类 / 按钮与流程引用清单。

用法:
  python3 scan_pkg_deps.py <packageRoot> [--remote-apl] [--out <report.md>]

  --remote-apl   额外调用 `sharedev apl list`（须在 enterpriseRoot 下执行）比对远端已有函数

输出（stdout，同时可选写文件）:
  [缺失对象] 字段/groovy 引用但本地 dev-metadata 与包内均不存在的对象 api_name
  [疑似包外APL类] groovy 中以大写驼峰标识符为接收者、但既不在包内 meta/apl 也非内置的类
  [按钮引用] 每个按钮的 func_api_name / 映射规则引用
  [流程引用] workflow/approval 引用的函数、人员 id、角色 id
"""
import re, json, sys, glob, os, subprocess
from collections import defaultdict

pkg = sys.argv[1].rstrip('/')
remote_apl = '--remote-apl' in sys.argv
out_path = None
if '--out' in sys.argv:
    out_path = sys.argv[sys.argv.index('--out') + 1]

CDATA = re.compile(r'<!\[CDATA\[(.*)\]\]>\s*</', re.S)
BUILTIN = {'Fx', 'Context', 'context', 'logger', 'Logger', 'Object', 'String', 'Integer',
           'Long', 'Boolean', 'BigDecimal', 'Map', 'List', 'Set', 'Date', 'DateTime',
           'Number', 'Math', 'Collections', 'Arrays', 'Optional', 'Exception', 'RuntimeException',
           'StringBuilder', 'Pattern', 'Matcher', 'SimpleDateFormat', 'URL', 'URI',
           'HttpURLConnection', 'BufferedReader', 'InputStreamReader', 'File', 'Files',
           'Paths', 'Charset', 'StandardCharsets', 'GZIPInputStream', 'ByteArrayOutputStream',
           'InputStream', 'OutputStream', 'Scanner', 'Random', 'UUID', 'Base64', 'JSONArray',
           'JSONObject', 'TypeReference', 'Assert', 'Test', 'Before', 'After', 'GroovyTestCase',
           # APL 平台内置类型（编译期自动可用）
           'ActionAttribute', 'CreateAttribute', 'UpdateAttribute', 'SelectAttribute',
           'FQLAttribute', 'QueryOperator', 'QueryTemplate', 'QueryTemplateAttribute',
           'UIEvent', 'Remind', 'Request', 'StringBody', 'Token', 'JSON', 'Calendar',
           'Double', 'Float', 'Thread', 'Sleep', 'XmlSlurper', 'EncodingException',
           # 平台标准对象类（对象 api_name 去掉 __c 后的大写驼峰形式自动可用）
           'AccountObj', 'DepartmentObj', 'UserObj', 'OrderObj', 'ProductObj'}

# 1) 包内已有：APL meta + groovy 自定义类 + 本地 dev-metadata 对象清单
meta_apis = set()
for f in glob.glob(f'{pkg}/meta/apl/*.json'):
    try: meta_apis.add(json.load(open(f)).get('apiName'))
    except Exception: pass
groovy_files = glob.glob(f'{pkg}/**/script/*.groovy', recursive=True)
defined_classes = set()
for f in groovy_files:
    for m in re.finditer(r'class\s+([A-Za-z0-9_]+)', open(f).read()):
        defined_classes.add(m.group(1))

dm_dir = None
for cand in [f'{pkg}/../.sharedev/dev-metadata/objects',
             os.path.expanduser('~/.sharedev/dev-metadata/objects')]:
    if os.path.isdir(cand): dm_dir = cand; break
local_objs = set()
if dm_dir:
    local_objs = {os.path.basename(p)[:-3] for p in glob.glob(f'{dm_dir}/*.md')}

pkg_objs = set()
for f in glob.glob(f'{pkg}/tenant-config/objects/*', recursive=False):
    pkg_objs.add(os.path.basename(f))

# 2) 字段 target_api_name 引用
field_refs = defaultdict(set)   # obj -> {field,...}
obj_refs = set()
for f in glob.glob(f'{pkg}/tenant-config/objects/*/fields/*.field-meta.xml'):
    m = CDATA.search(open(f).read())
    if not m: continue
    j = json.loads(m.group(1))
    t = j.get('target_api_name') or j.get('related_list_api_name')
    if t:
        obj_refs.add(t)
        field_refs[t].add(j.get('api_name'))
    s = json.dumps(j, ensure_ascii=False)
    for m2 in re.finditer(r'"(target_describe_api_name|related_describe_api_name)":"([\w]+)"', s):
        obj_refs.add(m2.group(2))

# 3) groovy 引用：仅对象级上下文（Fx.object.xxx("obj") 与 *_api_name 键值），避免把字段名当对象
groovy_obj_refs, unknown_classes = set(), defaultdict(set)
OBJ_CALL = re.compile(r'Fx\.object\.\w+\(\s*["\']([a-z][a-z0-9_]*__c)["\']')
OBJ_KEY = re.compile(r'["\'](?:object_api_name|describe_api_name|ref_object_api_name|'
                     r'related_describe_api_name|target_describe_api_name|bind_object)["\']'
                     r'\s*[:=]\s*["\']([a-z][a-z0-9_]*__c)["\']')
for f in groovy_files:
    s = open(f).read()
    groovy_obj_refs |= set(OBJ_CALL.findall(s)) | set(OBJ_KEY.findall(s))
    for m in re.finditer(r'\b([A-Z][A-Za-z0-9_]{2,})\s*\.', s):
        name = m.group(1)
        if name not in BUILTIN and name not in defined_classes and name not in meta_apis \
           and not name.endswith('__c') and not name.startswith(('Fx', 'Http', 'Json')):
            unknown_classes[name].add(os.path.basename(f))
    for m in re.finditer(r'func_api_name\\?[\'\"]\s*:\s*\\?[\'\"]([\w]+)', s):
        pass  # 函数引用以 meta 为准

# 4) 按钮引用
btn_refs = []
for f in glob.glob(f'{pkg}/tenant-config/objects/*/buttons/*.button-meta.xml'):
    s = open(f).read()
    btn = os.path.basename(f).replace('.button-meta.xml', '')
    funcs = set(re.findall(r'func_api_name\\?["\']\s*:\s*\\?["\']([\w]+)', s))
    maps = set(re.findall(r'(?:object_mapping_api_name|rule_api_name)\\?["\']\s*:\s*\\?["\']([\w]+)', s))
    if funcs or maps: btn_refs.append((btn, sorted(funcs), sorted(maps)))

# 5) 流程引用
flow_refs = []
for f in glob.glob(f'{pkg}/tenant-config/workflow/*/workflow.json') + \
         glob.glob(f'{pkg}/tenant-config/approval/*/workflow.json'):
    s = open(f).read()
    funcs = set(re.findall(r'func_api_name\\?["\']\s*:\s*\\?["\']([\w]+)', s)) | \
            set(re.findall(r'"(?:api_name|functionApiName)":"((?:Btn|Proc|CstmCtrl|UIEvt|Scope)[\w]+__c)"', s))
    persons = set(re.findall(r'"person":\s*\["(\d+)"\]', s))
    roles = set(re.findall(r'"role":\s*\["([0-9a-f]{24}|[\w]+__c)"\]', s))
    flow_refs.append((os.path.dirname(f).split('/')[-1], sorted(funcs), sorted(persons), sorted(roles)))

# 汇总缺失对象
all_obj_refs = obj_refs | groovy_obj_refs
missing_objs = sorted(o for o in all_obj_refs if o not in pkg_objs and o not in local_objs)

# groovy 逐文件命中（仅对象级引用，供报告展示）
gro_hits = {o: [] for o in groovy_obj_refs}
for f in groovy_files:
    s = open(f).read()
    for o in OBJ_CALL.findall(s) + OBJ_KEY.findall(s):
        gro_hits.setdefault(o, []).append(os.path.basename(f))

lines = ['# 配置包依赖体检报告', '']
lines.append('## 包外缺失对象（需目标端补建或回源导出）')
for o in missing_objs:
    fld = sorted(field_refs.get(o, set()))
    gro = sorted(set(gro_hits.get(o, [])) | {os.path.basename(f) for f in groovy_files if f'"{o}"' in open(f).read()})
    lines.append(f'- `{o}` — 字段引用: {fld or "-"}；groovy 引用: {gro or "-"}')
if not missing_objs: lines.append('- （无）')
lines.append('\n## 疑似包外 APL 类（编译期会报 undeclared，需回源导出）')
for name, fs in sorted(unknown_classes.items()):
    lines.append(f'- `{name}` — 使用于: {sorted(fs)}')
if not unknown_classes: lines.append('- （无）')
lines.append('\n## 按钮引用（函数 / 映射规则）')
for btn, funcs, maps in btn_refs:
    lines.append(f'- `{btn}` — 函数: {funcs or "-"}；映射规则: {maps or "-"}')
if not btn_refs: lines.append('- （无）')
lines.append('\n## 流程引用（函数 / 源端人员 id / 角色 id）')
for fid, funcs, persons, roles in flow_refs:
    lines.append(f'- `{fid}` — 函数: {funcs or "-"}；人员: {persons or "-"}；角色: {roles or "-"}')
if not flow_refs: lines.append('- （无）')

report = '\n'.join(lines)
if remote_apl:
    try:
        r = subprocess.run(['sharedev', 'apl', 'list'], capture_output=True, text=True, timeout=120)
        remote = {l.split()[0] for l in r.stdout.splitlines() if re.match(r'^[A-Za-z]\w+__c\s', l)}
        gone = sorted(n for n, _ in unknown_classes.items() if n in remote)
        if gone:
            report += '\n\n## 远端比对\n以下疑似类在目标端已存在，可忽略:\n' + '\n'.join(f'- {n}' for n in gone)
    except Exception as e:
        report += f'\n\n## 远端比对失败: {e}'

print(report)
if out_path:
    open(out_path, 'w').write(report)
