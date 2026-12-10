#!/usr/bin/env python3
"""校验 sharedev-auto 编排器产出的 plan.md 是否满足 Mode 2 的 7 项门禁。

替代「读文档 + 肉眼通检全文」的做法，逐项给 PASS/FAIL 与行号。

7 项（与 SKILL.md「Plan 文档生成 — Mode 2 铁律」一致）：
  1. 不含 `- [ ]` 复选框
  2. 不含代码块（```）
  3. 不含 `## 文件结构` 章节
  4. 任务调度表表头包含「📖 前置阅读」列
  5. 每行任务调度表的「📖 前置阅读」列非空
  6. 已注入「⚠️ 强制文档阅读协议」章节
  7. 每个逐任务说明恰好含 6 个字段

用法:
    python3 scripts/validate_plan.py <plan.md> [--json]

退出码: 0 = 全部通过; 1 = 存在不通过项。
"""

import argparse
import json
import pathlib
import re
import sys

SIX_FIELDS = ["调用", "📖 前置阅读", "做什么", "关键输入", "输出文件", "验证"]
READ_COL_HINTS = ("📖", "前置阅读")


def split_table_row(line):
    s = line.strip()
    if not s.startswith("|"):
        return None
    s = s.strip("|")
    return [c.strip() for c in s.split("|")]


def is_separator(cells):
    return all(re.fullmatch(r":?-{2,}:?", c or "-") for c in cells if c is not None)


def check(path):
    text = pathlib.Path(path).read_text(encoding="utf-8")
    lines = text.split("\n")
    results = []

    def add(no, name, ok, detail=""):
        results.append({"no": no, "name": name, "ok": ok, "detail": detail})

    # 1 复选框
    hits = [i + 1 for i, l in enumerate(lines) if re.search(r"^\s*-\s*\[[ xX]\]", l)]
    add(1, "不含 `- [ ]` 复选框", not hits, f"行 {hits[:10]}" if hits else "")

    # 2 代码块
    fences = [i + 1 for i, l in enumerate(lines) if l.strip().startswith("```")]
    add(2, "不含代码块（```）", not fences, f"行 {fences[:10]}" if fences else "")

    # 3 文件结构章节
    fs = [i + 1 for i, l in enumerate(lines) if re.match(r"^#{1,6}\s*文件结构", l.strip())]
    add(3, "不含 `## 文件结构` 章节", not fs, f"行 {fs}" if fs else "")

    # 定位任务调度表
    header_idx = None
    for i, l in enumerate(lines):
        cells = split_table_row(l)
        if cells and any(h in c for c in cells for h in READ_COL_HINTS) and "调用" in l:
            header_idx = i
            break

    col = None
    rows = []
    if header_idx is not None:
        header = split_table_row(lines[header_idx])
        for j, c in enumerate(header):
            if any(h in c for h in READ_COL_HINTS):
                col = j
                break
        # 收集数据行（跳过表头与分隔行）
        for i in range(header_idx + 1, len(lines)):
            cells = split_table_row(lines[i])
            if not cells:
                break
            if is_separator(cells):
                continue
            rows.append((i + 1, cells))

    # 4 表头含前置阅读列
    add(4, "任务调度表表头含「📖 前置阅读」列", header_idx is not None and col is not None,
        "" if header_idx is not None else "未找到同时含 📖/前置阅读 与 调用 的表头行")

    # 5 每行非空
    empty = []
    if col is not None:
        for ln, cells in rows:
            val = cells[col].strip() if col < len(cells) else ""
            if not val or val in ("-", "—", "空", "TBD", "TODO"):
                empty.append(ln)
    add(5, "每行「📖 前置阅读」非空", col is not None and not empty,
        ("表头无前置阅读列，无法校验" if col is None else (f"空值行 {empty[:10]}" if empty else "")))

    # 6 协议章节
    proto = [i + 1 for i, l in enumerate(lines)
             if re.match(r"^#{1,6}\s*.*强制文档阅读协议", l.strip())]
    add(6, "已注入「⚠️ 强制文档阅读协议」章节", bool(proto), f"行 {proto[0]}" if proto else "未找到该章节")

    # 7 逐任务说明 6 字段
    task_heads = [(i + 1, l) for i, l in enumerate(lines) if re.match(r"^#{2,6}\s*任务\s*\d+", l.strip())]
    bad = []
    for n, (start, _) in enumerate(task_heads):
        end = task_heads[n + 1][0] - 1 if n + 1 < len(task_heads) else len(lines)
        block = "\n".join(lines[start - 1:end])
        missing = [f for f in SIX_FIELDS if not re.search(r"\*\*" + re.escape(f) + r"\*\*", block)]
        if missing:
            bad.append({"line": start, "missing": missing})
    add(7, "每个逐任务说明恰好含 6 字段",
        bool(task_heads) and not bad,
        ("未找到「### 任务 N」小节" if not task_heads else (f"缺字段: {bad[:5]}" if bad else "")))

    return results, {"tasks": len(task_heads), "table_rows": len(rows)}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("plan")
    ap.add_argument("--json", action="store_true")
    args = ap.parse_args()

    p = pathlib.Path(args.plan)
    if not p.is_file():
        print(f"❌ 文件不存在: {p}", file=sys.stderr)
        return 1

    results, meta = check(p)
    ok_all = all(r["ok"] for r in results)

    if args.json:
        print(json.dumps({"file": str(p), "pass": ok_all, "meta": meta, "checks": results},
                         ensure_ascii=False, indent=2))
    else:
        print(f"plan 门禁校验: {p}")
        print(f"（任务小节 {meta['tasks']} 个，调度表数据行 {meta['table_rows']} 行）")
        for r in results:
            mark = "✅" if r["ok"] else "❌"
            line = f"  {mark} [{r['no']}] {r['name']}"
            if r["detail"]:
                line += f"  ← {r['detail']}"
            print(line)
        print("\n结论:", "✅ PASS" if ok_all else "❌ FAIL —— 按 Mode 2 重写 plan.md")
    return 0 if ok_all else 1


if __name__ == "__main__":
    sys.exit(main())
