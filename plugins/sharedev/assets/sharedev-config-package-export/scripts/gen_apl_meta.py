#!/usr/bin/env python3
"""为导出包生成 meta/apl/<ApiName>.json（安装侧 apl create 的元信息契约）。

用法: python3 gen_apl_meta.py <exportRoot> [func1,func2,...]
  不传清单时自动取 <exportRoot>/package/fx/**/*.groovy 的 apiName。
  必须在 enterpriseRoot 下执行（依赖 sharedev apl info）。
解析 apl info 的 Summary 键值 + Parameters 段；解析失败项记入 stderr 并跳过。
"""
import subprocess, sys, os, re, json, glob

export = sys.argv[1].rstrip('/')
outdir = f'{export}-work/meta/apl'
pos, i = [], 2
while i < len(sys.argv):
    if sys.argv[i] == '--out':
        outdir = sys.argv[i + 1].rstrip('/'); i += 2
    else:
        pos.append(sys.argv[i]); i += 1
if pos and pos[0]:
    funcs = pos[0].split(',')
else:
    funcs = [os.path.basename(f).replace('.function.groovy', '').replace('.class.groovy', '')
             for f in glob.glob(f'{export}/package/fx/**/*.groovy', recursive=True)]
os.makedirs(outdir, exist_ok=True)

# apl info 对 class 级函数无返回；用 apl list 的 namespace 列兜底
ns_map = {}
try:
    lst = subprocess.run(['sharedev', 'apl', 'list'], capture_output=True, text=True, timeout=120).stdout
    for line in lst.splitlines():
        m = re.match(r'^(\S+)\s+.*?\s+(fx\.[\w.]+)\s*(\d*)\s*$', line)
        if m:
            ns_map[m.group(1)] = m.group(2)
except Exception:
    pass

done = skipped = 0
for api in funcs:
    try:
        r = subprocess.run(['sharedev', 'apl', 'info', api], capture_output=True, text=True, timeout=120)
        s = r.stdout
        if 'API Name' not in s:
            if api in ns_map:  # class 级函数兜底：type=class，元信息取 groovy 头注解
                meta = {'apiName': api, 'functionName': api, 'package': '', 'type': 'class',
                        'namespace': ns_map[api].lower(), 'returnType': '', 'bindingObject': None,
                        'isActive': None, 'parameters': [], 'remark': '', 'version': ''}
                json.dump(meta, open(f'{outdir}/{api}.json', 'w'), ensure_ascii=False, indent=2)
                done += 1
                continue
            print(f'[skip] {api}: info 无输出', file=sys.stderr); skipped += 1; continue
        def g(key):
            m = re.search(rf'^- {key}: (.*)$', s, re.M)
            return m.group(1).strip() if m else ''
        params = []
        psec = re.search(r'\nParameters\n(.*)', s, re.S)
        if psec and '(none)' not in psec.group(1)[:12]:
            for line in psec.group(1).splitlines():
                m = re.match(r'^- (\S+)\s*\((\w[\w<>]*)\)', line) or re.match(r'^-\s*(\S+):\s*(\S+)', line)
                if m:
                    params.append({'name': m.group(1), 'type': m.group(2)})
        meta = {
            'apiName': api,
            'functionName': g('Function Name'),
            'package': g('Package'),
            'type': g('Type') or 'function',
            'namespace': (g('Name Space') or '').lower(),
            'returnType': g('Return Type'),
            'bindingObject': None if g('Binding Object') in ('-', '') else g('Binding Object'),
            'isActive': g('Active') == 'true',
            'parameters': params,
            'remark': g('Remark') or g('Commit Log'),
            'version': g('Version'),
        }
        if not meta['namespace']:
            print(f'[skip] {api}: namespace 空', file=sys.stderr); skipped += 1; continue
        json.dump(meta, open(f'{outdir}/{api}.json', 'w'), ensure_ascii=False, indent=2)
        done += 1
    except Exception as e:
        print(f'[skip] {api}: {e}', file=sys.stderr); skipped += 1
print(f'meta 生成: {done} 成功 / {skipped} 跳过 -> {outdir}')
sys.exit(0 if done and not skipped else (1 if not done else 0))
