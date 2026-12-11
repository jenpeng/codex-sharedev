#!/usr/bin/env python3
"""push 前 content JSON 的 package 字段自检。

统一此前散落在 references/deployment-orchestration.md（多行 heredoc）与
references/knowledge-base.md（压缩单行）的两份不一致实现。

对象 push 报 `Package can not be null`、布局 push 报 `id不能为空`/`列表页布局格式错误`
的根因之一就是生成时漏写 `"package": "CRM"`。

用法:
    # 检查单个对象（对象 meta + 其下全部布局）
    python3 scripts/check_package.py --root <enterpriseRoot> --obj AccountObj

    # 检查多个对象
    python3 scripts/check_package.py --root <enterpriseRoot> --obj A__c B__c

    # 检查整个 tenant-config/objects
    python3 scripts/check_package.py --root <enterpriseRoot> --all

    # 只检查指定文件/目录
    python3 scripts/check_package.py --path tenant-config/objects/AccountObj

退出码: 0 = 全部含 package; 1 = 存在缺失或解析失败。
"""

import argparse
import json
import pathlib
import re
import sys

CDATA_RE = re.compile(r"CDATA\[(.*?)\]\]>", re.S)
CDATA_LOOSE_RE = re.compile(r"CDATA\[(.*?)\]>", re.S)
EXPECTED = "CRM"


def extract_json(text):
    """从 XML 文本提取 CDATA 内的 JSON。返回 (dict|None, 错误说明)。"""
    m = CDATA_RE.search(text) or CDATA_LOOSE_RE.search(text)
    if not m:
        return None, "NO_CDATA"
    try:
        return json.loads(m.group(1)), None
    except Exception as e:
        return None, f"BAD_JSON: {e.__class__.__name__}"


def check_file(f):
    d, err = extract_json(f.read_text(encoding="utf-8", errors="replace"))
    if err:
        return {"file": str(f), "status": err, "ok": False}
    pkg = d.get("package")
    return {
        "file": str(f),
        "package": pkg,
        "status": pkg if pkg else "MISSING ❌",
        "ok": pkg == EXPECTED,
    }


def collect_targets(root, objs, all_objs, extra_paths):
    """返回待检查的 xml 文件列表。"""
    files = []
    base = pathlib.Path(root) / "tenant-config" / "objects"
    names = []
    if all_objs and base.is_dir():
        names = [p.name for p in base.iterdir() if p.is_dir()]
    else:
        names = list(objs or [])
    for name in names:
        obj_dir = base / name
        if not obj_dir.is_dir():
            print(f"⚠️  对象目录不存在，跳过: {obj_dir}", file=sys.stderr)
            continue
        meta = obj_dir / f"{name}.object-meta.xml"
        if meta.is_file():
            files.append(meta)
        for sub in ("layouts",):
            d = obj_dir / sub
            if d.is_dir():
                files.extend(sorted(d.glob("*.xml")))
    for p in extra_paths or []:
        p = pathlib.Path(p) if pathlib.Path(p).is_absolute() else pathlib.Path(root) / p
        if p.is_file():
            files.append(p)
        elif p.is_dir():
            files.extend(sorted(p.rglob("*.xml")))
    # 去重保序
    seen, uniq = set(), []
    for f in files:
        k = str(f.resolve())
        if k not in seen:
            seen.add(k)
            uniq.append(f)
    return uniq


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--root", default=".", help="<enterpriseRoot>")
    ap.add_argument("--obj", nargs="*", default=[], help="对象 API Name")
    ap.add_argument("--all", action="store_true", help="扫描 tenant-config/objects 下全部对象")
    ap.add_argument("--path", nargs="*", default=[], help="额外文件或目录（相对 --root 或绝对路径）")
    ap.add_argument("--json", action="store_true")
    args = ap.parse_args()

    targets = collect_targets(args.root, args.obj, args.all, args.path)
    if not targets:
        print("没有找到待检查文件。请用 --obj / --all / --path 指定范围。", file=sys.stderr)
        return 1

    results = [check_file(f) for f in targets]
    bad = [r for r in results if not r["ok"]]

    if args.json:
        print(json.dumps({"total": len(results), "fail": len(bad), "results": results},
                         ensure_ascii=False, indent=2))
    else:
        print(f"package 字段自检（要求 \"package\": \"{EXPECTED}\"）— 共 {len(results)} 个文件")
        for r in results:
            mark = "✅" if r["ok"] else "❌"
            print(f"  {mark} {pathlib.Path(r['file']).name}: {r.get('status')}")
        if bad:
            print(f"\n❌ {len(bad)} 个文件缺失或异常，禁止进入部署阶段：")
            for r in bad:
                print(f"   - {r['file']}")
            print(f"\n修复：在这些文件的 content JSON 中显式写入 \"package\": \"{EXPECTED}\"")
        else:
            print("\n✅ 全部含 package，可进入部署阶段")

    return 0 if not bad else 1


if __name__ == "__main__":
    sys.exit(main())
