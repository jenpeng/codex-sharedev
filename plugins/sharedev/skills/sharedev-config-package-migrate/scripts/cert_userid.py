#!/usr/bin/env python3
"""解码 certificate 获取当前管理员 userId（流程人员重映射的输入）。

certificate 结构为 base64(JSON 内嵌 JWT)。用法:
  python3 cert_userid.py [--settings <enterpriseRoot>/.sharedev/settings.json]
"""
import json, base64, sys, os

args = sys.argv[1:]
settings = args[args.index('--settings') + 1] if '--settings' in args \
    else '.sharedev/settings.json'
cert = json.load(open(settings))['certificate']
raw = base64.b64decode(cert + '=' * (-len(cert) % 4)).decode()
payload = raw.split('.')[1]          # 内嵌 JWT 的 payload 段
payload += '=' * (-len(payload) % 4)
info = json.loads(base64.urlsafe_b64decode(payload))
print(info.get('userId'), info.get('username'))
