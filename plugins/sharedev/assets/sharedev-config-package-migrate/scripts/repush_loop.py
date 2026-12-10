#!/usr/bin/env python3
"""通用多轮收敛重推。

平台校验存在"引用方先于被引用方"的顺序耦合（如字段间 quote/cascade 引用、
布局规则引用字段），单轮推送必有失败。本脚本按给定命令模板对候选清单
多轮重试，直至收敛或达轮数上限。

用法:
  python3 repush_loop.py --cmd 'sharedev object-dev field push --objectApiName AccountObj --fieldApiName {}' \
      --items a__c,b__c --rounds 5 [--cwd <enterpriseRoot>]

  {} 为占位符，替换为 items 中的每一项；判定成功 = stdout 含 SUCCESS 且不含 ERROR。
"""
import subprocess, sys, os

args = sys.argv[1:]


def opt(n):
    return args[args.index(n) + 1] if n in args else None


cmd = opt('--cmd')
items = opt('--items').split(',')
rounds = int(opt('--rounds') or '3')
cwd = opt('--cwd') or os.getcwd()

pending, results = items, {}
for rd in range(1, rounds + 1):
    if not pending: break
    print(f'--- Round {rd}: {len(pending)} 个待推 ---')
    still = []
    for it in pending:
        c = cmd.replace('{}', it)
        r = subprocess.run(c, shell=True, capture_output=True, text=True, timeout=300, cwd=cwd)
        out = r.stdout + r.stderr
        if 'SUCCESS' in out and 'ERROR' not in out:
            results[it] = 'ok'
        else:
            still.append(it)
            errs = [l.strip() for l in out.splitlines() if 'ERROR' in l and 'trace' not in l]
            results[it] = errs[0][:160] if errs else f'exit={r.returncode}'
    pending = still
print('成功:', sorted(a for a, v in results.items() if v == 'ok'))
print('仍失败:')
for a in pending:
    print(' ', a, '|', results[a])
