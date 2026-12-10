#!/usr/bin/env python3
"""读取导出范围清单 export-scope.json，输出可供 pull_all.sh eval 的变量。

清单格式（只有两个键，缺省即全量）：

{
  "objects": ["*"],
  "include": ["all"]
}

objects  要拉哪些对象：
  ["*"]                         全部对象（自定义 + 预置/标准），默认
  ["custom:*"]                  全部自定义对象
  ["sales_forecast__c","AccountObj"]  指定对象（自定义/标准都可，原样使用）

include  要拉哪些配置段：
  ["all"]                       全拉，默认
  ["behavior","flow","apl","pwc"] 的任意子集：
    behavior  导入设置 / 对象扩展 / 对象插件
    flow      工作流 / 审批流 / BPM / 阶段推进器 / 映射与转换规则
    apl       APL 函数源码
    pwc       PWC 组件与插件
  对象骨架（object/fields）、页面（layouts/buttons/scenes/validate-rules/layout-rules）、
  选项集属于基础面，始终拉取，不在此开关内。

用法:
  python3 read_scope.py <scope.json>          # 打印 SCOPE_OBJECTS=/SCOPE_INCLUDE=
  python3 read_scope.py --example             # 打印模板
"""
import json
import shlex
import sys

VALID_INCLUDE = {'behavior', 'flow', 'apl', 'pwc'}

EXAMPLE = """{
  "objects": ["*"],
  "include": ["all"]
}"""


def die(msg):
    sys.exit(f'[scope] {msg}')


def main():
    if len(sys.argv) < 2:
        die('用法: read_scope.py <scope.json> | --example')
    if sys.argv[1] == '--example':
        print(EXAMPLE)
        return

    path = sys.argv[1]
    try:
        data = json.load(open(path, encoding='utf-8'))
    except FileNotFoundError:
        die(f'清单不存在: {path}')
    except json.JSONDecodeError as e:
        die(f'JSON 解析失败: {e}')

    unknown = set(data) - {'objects', 'include'}
    if unknown:
        print(f'[scope] 忽略未知键: {sorted(unknown)}', file=sys.stderr)

    objs = data.get('objects', ['*'])
    if not isinstance(objs, list) or not objs or not all(isinstance(o, str) and o for o in objs):
        die('objects 必须是非空字符串数组，例如 ["*"] 或 ["sales_forecast__c"]')

    inc = data.get('include', ['all'])
    if not isinstance(inc, list) or not inc:
        die('include 必须是非空字符串数组，例如 ["all"]')
    bad = [i for i in inc if i != 'all' and i not in VALID_INCLUDE]
    if bad:
        die(f'include 含非法值 {bad}，可选: all / {sorted(VALID_INCLUDE)}')

    print('SCOPE_OBJECTS=' + shlex.quote(','.join(objs)))
    print('SCOPE_INCLUDE=' + shlex.quote('all' if 'all' in inc else ','.join(inc)))


if __name__ == '__main__':
    main()
