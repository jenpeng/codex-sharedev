#!/usr/bin/env python3
"""导出进度查看器：把 pull_all.sh 写入的 progress.json 变成对话可读进度。

用法:
  python3 progress_report.py <exportRoot>                        # 单次快照
  python3 progress_report.py <exportRoot> --json                 # 原始 progress.json
  python3 progress_report.py <exportRoot> --watch 20 --duration 90   # 实时窗口：每 20s 采样，仅在进度变化时打印，最长 90s

实时窗口用于"对话框实时进度"：Agent 反复调用 90 秒窗口，
每个窗口结束即把最后一行进度贴给用户，直到出现「完成」。
"""
import glob
import json
import os
import sys
import time
from datetime import datetime

args = sys.argv[1:]
if not args:
    sys.exit('用法: progress_report.py <exportRoot> [--json] [--watch 20 --duration 90]')
root = args[0].rstrip('/')
_base = root if os.path.isdir(f'{root}/_inventory') else f'{root}-work'
pj = f'{_base}/_inventory/progress.json'
plog = f'{_base}/_inventory/progress.log'


def opt(name, default):
    return int(args[args.index(name) + 1]) if name in args else default


if '--json' in args:
    if os.path.exists(pj):
        print(open(pj, encoding='utf-8').read().strip())
    else:
        print('{}')
    sys.exit(0)


def snapshot():
    """返回 (进度行, 产物行, 是否完成)。"""
    if not os.path.exists(pj):
        tail = ''
        if os.path.exists(plog):
            lines = open(plog, encoding='utf-8', errors='ignore').read().strip().splitlines()
            tail = lines[-1] if lines else ''
        return ('[进度] 尚未产出 progress.json（枚举/刷新字典中）' + (f' | {tail}' if tail else ''), '', False)
    try:
        d = json.load(open(pj, encoding='utf-8'))
    except Exception:
        return ('[进度] progress.json 读取失败（正在写入？）', '', False)

    try:
        age = int(time.time() - datetime.strptime(d['updated'], '%Y-%m-%d %H:%M:%S').timestamp())
    except Exception:
        age = -1
    el, eta = d.get('elapsed_sec', 0), d.get('eta_sec', 0)
    head = (f"[进度] {d['phase']} {d['index']}/{d['total']} ({d['percent']}%) "
            f"当前={d['object']} 已用={el // 60}m{el % 60}s 预计剩余={eta // 60}m 失败={d.get('failed', 0)}")
    if age >= 0:
        head += f' | 更新 {age}s 前'
    if age > 300:
        head += '  ⚠ 超过 5 分钟无更新，检查 _inventory/ 下最近日志'

    objs = len(glob.glob(f'{root}/tenant-config/objects/*'))
    layouts = len(glob.glob(f'{root}/tenant-config/objects/*/layouts/*.xml'))
    buttons = len(glob.glob(f'{root}/tenant-config/objects/*/buttons/*.xml'))
    flows = len(glob.glob(f'{root}/tenant-config/workflow/*/workflow.json')) + len(glob.glob(f'{root}/tenant-config/approval/*/*.json'))
    groovy = len(glob.glob(f'{root}/package/fx/**/*.groovy', recursive=True))
    tail = f'[产物] 对象目录={objs} 布局={layouts} 按钮={buttons} 流程={flows} APL={groovy}'
    return (head, tail, d.get('phase') == '完成')


interval, duration = opt('--watch', 0), opt('--duration', 0)
if not interval:
    head, tail, _ = snapshot()
    print(head)
    if tail:
        print(tail)
    sys.exit(0)

deadline = time.time() + duration if duration else None
last = None
while True:
    head, tail, done = snapshot()
    key = head.split(' | ')[0]
    if key != last:
        print(head, flush=True)
        if tail:
            print(tail, flush=True)
        last = key
    if done:
        print('[进度] 主链完成，转入闭包补拉与封包', flush=True)
        break
    if deadline and time.time() >= deadline:
        break
    time.sleep(interval)
