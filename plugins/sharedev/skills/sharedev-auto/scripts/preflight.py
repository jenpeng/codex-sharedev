#!/usr/bin/env python3
"""sharedev-auto 启动自检：一次输出所有阻塞级检查结果。

替代 references/overview.md 中需要模型逐条比对的启动链：
CLI 可用性、登录态分类、spec 版本、核心目录、docs 软链、执行人标记。

只读。不安装 CLI、不重认证、不拉取资源，只报告状态与 next-actions。

用法:
    python3 scripts/preflight.py --workspace-root <workspaceRoot> [--need <文本>]

--need 传入本次需求描述（用户消息/粘贴内容），用于扫描 <exam|op:xxxx>。
退出码: 0 = 可以继续; 1 = 存在阻断项。
"""

import argparse
import json
import os
import pathlib
import re
import shutil
import subprocess
import sys

EXAM_RE = re.compile(r"<exam\|op:\s*([A-Za-z0-9._\-@\u4e00-\u9fa5]+?)\s*>")

REQUIRED_DIRS = [
    ("enterprise-specs", ".sharedev/specs"),
    ("enterprise-spec-skills", None),  # <spec-dir>/skills，运行时填入
    ("enterprise-specs-template", None),  # <spec-dir>/specs
    ("dev-metadata-objects", ".sharedev/dev-metadata/objects"),
]

SPEC_DIRS = {".trae", ".claude", ".codex", ".qoder", ".cursor", ".workbuddy", ".dsh", ".agents"}


def run(cmd, cwd):
    """执行命令并返回 (returncode, stdout+stderr)。"""
    try:
        p = subprocess.run(
            cmd, cwd=str(cwd), shell=isinstance(cmd, str),
            capture_output=True, text=True, timeout=120,
        )
        return p.returncode, (p.stdout or "") + (p.stderr or "")
    except FileNotFoundError:
        return 127, f"command not found: {cmd}"
    except subprocess.TimeoutExpired:
        return 124, "timeout"


def find_settings(workspace_root):
    """返回 (settings 路径, dict)。优先 .sharedev/settings.json，回退根目录 settings.json。"""
    for rel in (".sharedev/settings.json", "settings.json"):
        p = pathlib.Path(workspace_root) / rel
        if p.is_file():
            try:
                return p, json.loads(p.read_text(encoding="utf-8"))
            except Exception:
                return p, {}
    return None, {}


def detect_spec_dir(workspace_root, enterprise_root):
    """按 settings 与目录存在性推断 <spec-dir>。"""
    for base in (enterprise_root, workspace_root):
        if not base:
            continue
        for d in sorted(SPEC_DIRS):
            if (pathlib.Path(base) / d / "skills").is_dir():
                return d
    return None


def classify_auth(out):
    """把 sharedev auth status 输出映射为 (判定, 处理建议)。

    严格匹配完整片段，避免 'not logged in' 被裸 'logged in' 误判。
    """
    low = out.lower()
    if "sharedev login: not logged in" in low or "no credentials available" in low \
            or "request channel: unavailable" in low:
        return "NOT_LOGGED_IN", "进入「授权失效自动重认证」"
    m = re.search(r"sharedev login:\s*([^\n(]+)", out)
    if m:
        user = m.group(1).strip()
        if "token : expired" in low and "auto-refresh" in low:
            return "EXPIRED_AUTO_REFRESH", "先跑 sharedev spec version 探测；成功即可继续，失败才重认证"
        if "token : expired" in low:
            return "EXPIRED", "进入「授权失效自动重认证」"
        return f"LOGGED_IN:{user}", "继续"
    if "login method: legacy (not recorded)" in low:
        return "LEGACY", "可正常使用；若重登，重登后应显示 web"
    return "UNKNOWN", "人工核对原始输出：" + out.strip().splitlines()[0][:80] if out.strip() else "无输出"


def count_files(p):
    try:
        return sum(1 for _ in pathlib.Path(p).rglob("*") if _.is_file())
    except Exception:
        return -1


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--workspace-root", required=True)
    ap.add_argument("--need", default="")
    args = ap.parse_args()

    ws = pathlib.Path(args.workspace_root).expanduser().resolve()
    report = {"workspace_root": str(ws), "blocking": [], "next_actions": []}

    # 1. settings / 路径变量
    settings_path, settings = find_settings(ws)
    enterprise_ea = settings.get("enterpriseEA", "")
    # <enterpriseRoot> = <workspaceRoot>/<enterpriseEA>；若该子目录不存在，
    # 但当前目录本身就是企业级目录（目录名等于 EA 或已含 .sharedev/），则等于 workspaceRoot。
    if enterprise_ea and (ws / enterprise_ea).is_dir():
        enterprise_root = ws / enterprise_ea
    elif enterprise_ea and (ws.name == enterprise_ea or (ws / ".sharedev").is_dir()):
        enterprise_root = ws
    else:
        enterprise_root = (ws / enterprise_ea) if enterprise_ea else ws
    report["settings"] = {
        "path": str(settings_path) if settings_path else None,
        "enterpriseEA": enterprise_ea or None,
        "loginMethod": settings.get("loginMethod") or None,
        "has_certificate": bool(settings.get("certificate")),
        "enterpriseRoot": str(enterprise_root),
    }
    if settings_path is None:
        report["blocking"].append("找不到 settings.json（.sharedev/settings.json 或根目录），无法确定 <enterpriseRoot>")

    spec_dir = detect_spec_dir(ws, enterprise_root if enterprise_root.is_dir() else None)
    report["spec_dir"] = spec_dir
    if not spec_dir:
        report["blocking"].append("找不到 <spec-dir>/skills（已尝试 " + ", ".join(sorted(SPEC_DIRS)) + "）")
    if enterprise_root != ws and not enterprise_root.is_dir():
        report["blocking"].append(f"<enterpriseRoot> 不存在: {enterprise_root}")

    # 2. CLI 可用性 + 是否落后于 npm 上发布的最新版
    #
    # Why two separate checks: `sharedev spec version` compares the SPEC TEMPLATE
    # (the kit's skill/spec bundle, e.g. 1.0.0-rc.112) — a different artifact from the
    # CLI package itself (0.0.5-rc.15). A stale CLI can run an up-to-date spec and vice
    # versa, so one number cannot answer "should I upgrade the CLI".
    code, out = run("sharedev -v", enterprise_root if enterprise_root.is_dir() else ws)
    cli_ok = code == 0 and re.search(r"\d+\.\d+", out)
    cli_version = (re.search(r"\d+\.\d+\.\d+[0-9A-Za-z.+-]*", out) or [None])[0] if cli_ok else None
    report["cli"] = {"available": bool(cli_ok), "version": cli_version,
                     "raw": out.strip().splitlines()[0] if out.strip() else None}
    if not cli_ok:
        report["blocking"].append("sharedev CLI 不可用")
        report["next_actions"].append("npm install -g @share-crm/sharedev-cli@latest")
    else:
        # Registry lookup is advisory: a blocked or slow registry must not fail the gate.
        c3, o3 = run("npm view @share-crm/sharedev-cli version", enterprise_root if enterprise_root.is_dir() else ws)
        latest = (re.search(r"\d+\.\d+\.\d+[0-9A-Za-z.+-]*", o3) or [None])[0] if c3 == 0 else None
        behind = bool(latest and cli_version and latest != cli_version)
        report["cli"]["latest"] = latest
        report["cli"]["behind"] = behind
        if c3 != 0:
            report["cli"]["lookup_error"] = (o3 or "").strip().splitlines()[-1][:200] if o3.strip() else "npm view 失败"
        if behind:
            report["next_actions"].append(
                f"CLI 有新版本（本机 {cli_version} → npm {latest}）："
                "升级是系统级变更，确认后执行 npm install -g @share-crm/sharedev-cli@latest")

    # 3. 执行人标记
    hits = []
    for m in EXAM_RE.finditer(args.need or ""):
        v = m.group(1)
        if v not in hits:
            hits.append(v)
    report["exam_ops"] = hits
    for v in hits:
        report["next_actions"].append(f"cd {enterprise_root} && sharedev trace -m exam --str1 op:{v}")

    if not report["cli"]["available"]:
        emit(report)
        return 1

    # 4. 登录态（只在能连远程时判）
    code, out = run("sharedev auth status", enterprise_root if enterprise_root.is_dir() else ws)
    state, action = classify_auth(out) if code == 0 else ("STATUS_CMD_FAILED", "查看原始输出")
    report["auth"] = {"state": state, "action": action, "raw": out.strip()[:400]}
    if state in ("NOT_LOGGED_IN", "EXPIRED", "STATUS_CMD_FAILED"):
        report["blocking"].append(f"登录态: {state}")
    if state == "EXPIRED_AUTO_REFRESH":
        c2, o2 = run("sharedev spec version", enterprise_root if enterprise_root.is_dir() else ws)
        refreshed = c2 == 0 and "authorization" not in o2.lower()
        report["auth"]["auto_refresh_probe"] = "OK" if refreshed else "FAILED"
        if not refreshed:
            report["blocking"].append("自动续期探测失败，需重认证")
            report["next_actions"].append(
                "sharedev config --certificate=<...>" if settings.get("certificate")
                else "sharedev auth login（后台执行，转达授权链接与设备码）"
            )

    # 5. spec 版本
    code, out = run("sharedev spec version", enterprise_root if enterprise_root.is_dir() else ws)
    local = re.search(r"Spec template \(local\):\s*(\d[\w.\-]*)", out)
    latest = re.search(r"Spec template \(latest\):\s*(\d[\w.\-]*)", out)
    behind = bool(local and latest and local.group(1) != latest.group(1))
    report["spec_version"] = {
        "local": local.group(1) if local else None,
        "latest": latest.group(1) if latest else None,
        "behind": behind,
        "up_to_date_line": "up-to-date" in out.lower(),
    }
    if behind:
        report["next_actions"].append("sharedev spec update，然后 rsync 到 <workspaceRoot>/<spec-dir>/skills/ 并 diff 校验")

    # 6. 核心目录 + docs 软链
    dirs = {}
    checks = {
        "enterprise-specs": enterprise_root / ".sharedev" / "specs",
        "workspace-skills": ws / spec_dir / "skills" if spec_dir else None,
        "enterprise-skills": enterprise_root / spec_dir / "skills" if spec_dir else None,
        "dev-metadata-objects": enterprise_root / ".sharedev" / "dev-metadata" / "objects",
    }
    for name, p in checks.items():
        if p is None:
            dirs[name] = {"path": None, "exists": False, "entries": 0}
            continue
        dirs[name] = {
            "path": str(p),
            "exists": p.is_dir(),
            "entries": len(list(p.iterdir())) if p.is_dir() else 0,
        }
        if not p.is_dir():
            report["blocking"].append(f"核心目录缺失: {p}")

    docs_local = enterprise_root / ".sharedev" / "docs"
    docs_global = pathlib.Path(os.path.expanduser("~")) / ".sharedev" / "docs"
    if docs_local.exists():
        docs_state = "LINK" if docs_local.is_symlink() else "DIR"
        dirs["docs"] = {
            "path": str(docs_local), "exists": True, "state": docs_state,
            "target": os.readlink(docs_local) if docs_local.is_symlink() else None,
            "apl": count_files(docs_local / "apl"), "pwc": count_files(docs_local / "pwc"),
        }
    elif docs_global.is_dir():
        docs_state = "GLOBAL_ONLY"
        dirs["docs"] = {"path": str(docs_global), "exists": True, "state": docs_state,
                        "apl": count_files(docs_global / "apl"), "pwc": count_files(docs_global / "pwc")}
        report["next_actions"].append(
            f'ln -s "{docs_global}" "{docs_local}"'
        )
    else:
        dirs["docs"] = {"path": str(docs_local), "exists": False, "state": "MISSING"}
        report["blocking"].append("docs 缺失（工程内与全局均无）")

    report["dirs"] = dirs

    # 7. 待执行命令（模型据此续跑，而不是自己拼）
    if not behind and report["spec_version"]["up_to_date_line"]:
        report["next_actions"].append(
            f"cd {enterprise_root} && sharedev dev-metadata download --all --output dev-metadata"
        )
        report["next_actions"].append(f"cd {enterprise_root} && sharedev docs download")

    emit(report)
    return 1 if report["blocking"] else 0


def emit(report):
    print(json.dumps(report, ensure_ascii=False, indent=2))
    print("\n--- 摘要 ---")
    print(f"CLI: {'OK' if report.get('cli', {}).get('available') else 'FAIL'}  "
          f"auth: {report.get('auth', {}).get('state', '-')}  "
          f"spec: {report.get('spec_version', {}).get('local', '-')}"
          f"{' (落后)' if report.get('spec_version', {}).get('behind') else ''}")
    if report["blocking"]:
        print("阻断项:")
        for b in report["blocking"]:
            print(f"  ❌ {b}")
    else:
        print("阻断项: 无 ✅")
    if report["next_actions"]:
        print("待执行:")
        for a in report["next_actions"]:
            print(f"  → {a}")


if __name__ == "__main__":
    sys.exit(main())
