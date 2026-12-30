#!/usr/bin/env python3
"""按 sub-agent-template.md 的强制格式组装子代理指令（query 字符串）。

替代「读模板 + 读映射表 + 手工提取 5 列 + 补前置阅读 + 拼约束」的重复劳动。
映射数据唯一真源是 scripts/skill-reading-map.json。

用法:
    # 列出 plan 中的可选任务
    python3 scripts/build_subagent_query.py --plan plan.md --list

    # 生成第 2 个任务的子代理指令
    python3 scripts/build_subagent_query.py --plan plan.md --task 2 \
        --prd deliverables/2026-12-01-budget/prd.md

    # 显式指定（不依赖 plan 表）
    python3 scripts/build_subagent_query.py --skill sharedev-field \
        --task-name 字段配置 --prd <prd路径>

退出码: 0 = 成功; 1 = 参数不足或任务不存在; 2 = 缺必读文档映射（阻断派发）。
"""

import argparse
import json
import pathlib
import re
import sys

HERE = pathlib.Path(__file__).resolve().parent
MAP_FILE = HERE / "skill-reading-map.json"

CONSTRAINTS = """### 操作约束
- 🔴 任务开始后首先 `cd` 进入 `<enterpriseRoot>` 目录，所有文件读写和 CLI 命令必须在此目录下执行
- 仅操作本任务指定的文件/目录，不碰其他对象或模块
- 内部阶段严格按依赖顺序执行
- 🔴 **PWC/APL/Layout 禁止手动创建文件**：必须通过 CLI `create` 命令创建：
  - PWC 插件 → `sharedev pwc create`，自动落盘到 `pwc/plugins/<Name>__c/source/index.js`
  - APL 函数 → `sharedev apl create`，自动落盘到 `package/fx/custom/apl/script/<Name>__c.function.groovy`
  - 新建 Layout → `sharedev object-dev layout create --data "<json>"`，自动落盘
  - 新建验证规则 → `sharedev object-dev validate-rule create --apiName <name> --data "<json>"`，自动落盘到 `validate-rules/`
  - plan.md「输出文件」字段中的手动路径仅作命名参考
- 🔴 **禁止包含 push/deploy 命令**：子代理指令中不得包含任何部署命令；部署阶段由编排器（主代理）直接执行并硬停止等待用户确认
- 完成后返回产出物路径列表"""

PATH_FIX_SKILLS = {"sharedev-apl-implement", "sharedev-layout", "sharedev-validation-rule", "uidev-execute"}

PATH_FIX_DECL = """> ⚠️ **路径修正声明**：plan.md「输出文件」字段中的路径仅作命名参考。实际文件路径由 CLI `create` 命令自动管理：
> - PWC 插件 → `sharedev pwc create` 自动落盘到 `pwc/plugins/<Name>__c/source/index.js`
> - APL 函数 → `sharedev apl create` 自动落盘到 `package/fx/custom/apl/script/<Name>__c.function.groovy`
> - 新建 Layout → `sharedev object-dev layout create --data "<json>"` 自动落盘
> - 新建验证规则 → `sharedev object-dev validate-rule create --apiName <name> --data "<json>"` 自动落盘到 `validate-rules/`（注意：不是 `validation-rules/`）
> - `<Name>` 命名（PWC/APL 通用）：必须为体现业务语义的语义英文缩写（PascalCase，如 `QueryDuplicateAccountByTelV2__c`），禁止无语义占位名
>
> **禁止直接 Write 文件到 plan.md 指定的手动路径。必须先执行 CLI create 命令创建文件桩，再写入源代码内容。**"""


def load_map():
    return json.loads(MAP_FILE.read_text(encoding="utf-8"))["skills"]


def split_row(line):
    s = line.strip()
    if not s.startswith("|"):
        return None
    return [c.strip() for c in s.strip("|").split("|")]


def parse_plan(plan_path):
    """解析 plan.md 任务调度表，返回 [{no, stage, reads, skill, inputs, outputs, accept, dep}]。"""
    lines = pathlib.Path(plan_path).read_text(encoding="utf-8").split("\n")
    header_i = None
    for i, l in enumerate(lines):
        cells = split_row(l)
        if cells and any("📖" in c or "前置阅读" in c for c in cells) and any("调用" in c for c in cells):
            header_i = i
            break
    if header_i is None:
        return []

    header = split_row(lines[header_i])

    def find_col(*keys):
        for j, c in enumerate(header):
            if all(k in c for k in keys) or any(k in c for k in keys):
                return j
        return None

    cols = {
        "no": find_col("#"),
        "stage": find_col("阶段"),
        "reads": find_col("📖", "前置阅读"),
        "skill": find_col("调用"),
        "inputs": find_col("输入"),
        "outputs": find_col("输出"),
        "accept": find_col("验收"),
        "dep": find_col("依赖"),
    }

    tasks = []
    for i in range(header_i + 1, len(lines)):
        cells = split_row(lines[i])
        if not cells:
            break
        if all(re.fullmatch(r":?-{2,}:?", c or "-") for c in cells):
            continue
        get = lambda k: (cells[cols[k]].strip() if cols[k] is not None and cols[k] < len(cells) else "")
        skill_raw = get("skill")
        skill = re.sub(r"^Skill:\s*", "", skill_raw).strip()
        tasks.append({
            "no": get("no") or str(len(tasks) + 1),
            "stage": get("stage"),
            "reads": get("reads"),
            "skill": skill,
            "inputs": get("inputs"),
            "outputs": get("outputs"),
            "accept": get("accept"),
            "dep": get("dep"),
        })
    return tasks


def resolve_reads(skill, plan_reads, mapping, variant=None):
    """优先用 plan 里的前置阅读；为空则回退映射表（唯一真源）。"""
    if plan_reads and plan_reads.strip() not in ("-", "—", "空", "TBD", "TODO"):
        return [r.strip() for r in re.split(r"[+→]|\s{2,}", plan_reads) if r.strip()], "plan"
    entry = mapping.get(skill)
    if not entry:
        return [], "missing"
    reads = entry["reads"]
    if variant and variant in entry.get("reads_variants", {}):
        reads = entry["reads_variants"][variant]
    return list(reads), "map"


def build(task, mapping, prd=None, variant=None, enterprise_root="<enterpriseRoot>"):
    reads, src = resolve_reads(task["skill"], task["reads"], mapping, variant)
    if not reads:
        return None, src

    entry = mapping.get(task["skill"], {})
    lines = [f"## 任务：{task.get('stage') or task['skill']}",
             f"对 {task.get('outputs') or task['skill']} 执行以下配置/开发：", "",
             "### 🔴 执行前必读文档（强制执行）",
             "在开始任何代码/配置操作之前，**必须先使用 Read 工具逐文件阅读以下文档**："]
    for r in reads:
        lines.append(f"- {r}")
    lines.append("> 禁止跳过此步骤。未读完文档前不得生成任何代码、JSON、XML 或 CLI 命令。")
    if entry.get("gate"):
        lines += ["", f"> 🔴 关键约束（来自 {task['skill']} SKILL.md HARD-GATE）：{entry['gate']}"]

    lines += ["", "### 执行阶段（按顺序）",
              f"1. 使用 Skill 工具加载 `{task['skill']}` → 按技能指令生成/修改产物"]
    lines += ["", "### 关键输入"]
    if prd:
        lines.append(f"- PRD 路径：`{prd}`")
    if task.get("inputs"):
        lines.append(f"- 需求规格：{task['inputs']}")
    if task.get("dep"):
        lines.append(f"- 依赖任务：{task['dep']}")

    lines += ["", "### 预期产出物"]
    for o in re.split(r"[;；]\s*", task.get("outputs") or ""):
        if o.strip():
            lines.append(f"- `{o.strip()}`")

    lines += ["", "### 验收标准"]
    for a in re.split(r"[;；]\s*", task.get("accept") or ""):
        if a.strip():
            lines.append(f"- {a.strip()}")

    lines += ["", CONSTRAINTS]
    if task["skill"] in PATH_FIX_SKILLS:
        lines += ["", PATH_FIX_DECL]
    return "\n".join(lines), src


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--plan")
    ap.add_argument("--task", help="任务序号（对应调度表 # 列）")
    ap.add_argument("--skill")
    ap.add_argument("--task-name", default="")
    ap.add_argument("--prd", default="")
    ap.add_argument("--variant", default=None, help="uidev-execute/uidev-cr 的端变体，如 mobile / html")
    ap.add_argument("--list", action="store_true")
    args = ap.parse_args()

    mapping = load_map()

    if args.plan and args.list:
        tasks = parse_plan(args.plan)
        if not tasks:
            print("未在 plan 中找到任务调度表", file=sys.stderr)
            return 1
        print(f"{'#':<4}{'阶段':<22}{'Skill':<32}前置阅读来源")
        for t in tasks:
            src = "plan" if t["reads"] and t["reads"] not in ("-", "—") else (
                "map" if t["skill"] in mapping else "❌缺映射")
            print(f"{t['no']:<4}{t['stage'][:20]:<22}{t['skill']:<32}{src}")
        return 0

    if args.plan and args.task:
        tasks = parse_plan(args.plan)
        match = [t for t in tasks if t["no"] == str(args.task)]
        if not match:
            print(f"任务 {args.task} 不存在；可用: {[t['no'] for t in tasks]}", file=sys.stderr)
            return 1
        task = match[0]
    elif args.skill:
        task = {"no": "1", "stage": args.task_name or args.skill, "reads": "",
                "skill": args.skill, "inputs": "", "outputs": "", "accept": "", "dep": ""}
    else:
        print(__doc__, file=sys.stderr)
        return 1

    text, src = build(task, mapping, prd=args.prd, variant=args.variant)
    if text is None:
        print(f"❌ 阻断派发：{task['skill']} 无前置阅读映射，且 plan 中该列为空。", file=sys.stderr)
        print("   请在 scripts/skill-reading-map.json 补充该技能，或在 plan.md 中填写 📖 前置阅读。", file=sys.stderr)
        return 2

    print(f"<!-- 前置阅读来源: {src} -->")
    print(text)
    return 0


if __name__ == "__main__":
    sys.exit(main())
