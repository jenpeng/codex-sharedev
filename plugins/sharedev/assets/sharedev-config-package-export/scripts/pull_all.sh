#!/usr/bin/env bash
# sharedev 配置包导出编排：按六阶段拉取，每阶段产物自动收集到独立 exportRoot。
# CLI pull 无输出路径参数，固定写 cwd 的 tenant-config/ 等目录，故采用「拉取→rsync 收集」模式。
#
# 默认行为（推荐）：自动枚举服务端**全部对象**（自定义 + 预置/标准），全量拉取。
#   pull_all.sh -e <exportRoot> [-w enterpriseRoot] [--dry-run] [--skip apl,pwc,flow,behavior]
#   不传 -e 时导出到 <workspaceRoot>/config-export-<YYYYMMDD-HHMM>
#
# 可选收窄：
#   -o <customObjs>        指定对象清单（传了就只拉这些 + 下面 -s 指定的标准对象）
#   -s <stdObjs>           追加标准对象；与 -o 同传时取并集
#   --custom-only          只拉自定义对象（不拉标准对象）
#   --scope <file.json>    按范围清单拉取（格式见 scripts/read_scope.py）
#   --no-scope             忽略工作区自动发现的 export-scope.json
#   --inventory            逐对象 list 明细（默认省略，改用产物统计提速）
#   --with-field-names     逐对象 field show-name-list（默认省略）
set -uo pipefail
OBJS=""; STDS=""; EXPORT=""; WORK="$PWD"; DRY=0; SKIP=""; MODE=all
SCOPE_FILE=""; NO_SCOPE=0; FULL_INV=0; FIELD_NAMES=0
SKILL_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
while [ $# -gt 0 ]; do case "$1" in
  -o) OBJS=$2; shift 2;; -s) STDS=$2; shift 2;; -e) EXPORT=$2; shift 2;; -w) WORK=$2; shift 2;;
  --dry-run) DRY=1; shift;; --skip) SKIP=$2; shift 2;; --custom-only) MODE=custom; shift;;
  --scope) SCOPE_FILE=$2; shift 2;; --no-scope) NO_SCOPE=1; shift;;
  --inventory) FULL_INV=1; shift;; --with-field-names) FIELD_NAMES=1; shift;;
  *) echo "未知参数 $1"; exit 2;;
esac
done
cd "$WORK" || exit 2
[ -n "$EXPORT" ] || EXPORT="$(dirname "$WORK")/config-export-$(date +%Y%m%d-%H%M)"
mkdir -p "$EXPORT"
# 工作区（_inventory 枚举/日志、meta/apl 元信息）放包外的兄弟目录，交付包保持干净
WORKDIR="${WORKDIR:-${EXPORT%/}-work}"; mkdir -p "$WORKDIR"
INV="$WORKDIR/_inventory"; mkdir -p "$INV"

# ── 范围清单 export-scope.json：命令行 > 清单 > 默认全量 ──
if [ -z "$SCOPE_FILE" ] && [ "$NO_SCOPE" != 1 ] && [ -f "$(dirname "$WORK")/export-scope.json" ]; then
  SCOPE_FILE="$(dirname "$WORK")/export-scope.json"
fi
if [ -n "$SCOPE_FILE" ]; then
  [ -f "$SCOPE_FILE" ] || { echo "范围清单不存在: $SCOPE_FILE"; exit 2; }
  echo ">> 读取范围清单 $SCOPE_FILE"
  SCOPE_ENV="$(python3 "$SKILL_DIR/read_scope.py" "$SCOPE_FILE")" || { echo "范围清单无效，终止"; exit 2; }
  eval "$SCOPE_ENV"
  case "$SCOPE_OBJECTS" in
    '*') : ;;                                   # 全量对象（默认）
    'custom:*') [ -z "$OBJS" ] && MODE=custom ;; # 全部自定义对象
    *) [ -z "$OBJS" ] && OBJS="$SCOPE_OBJECTS" ;; # 指定对象清单
  esac
  if [ "$SCOPE_INCLUDE" != "all" ]; then
    for r in behavior flow apl pwc; do
      [[ ",$SCOPE_INCLUDE," == *",$r,"* ]] || SKIP="$SKIP,$r"
    done
  fi
  echo "   清单范围：objects=$SCOPE_OBJECTS include=$SCOPE_INCLUDE skip=${SKIP:-无}"
fi
FAILED=""; T0=$(date +%s); FAILED_COUNT=0

# ── 进度可视化：每条 tick 同时写 stdout（[PROGRESS] 行）、progress.log、progress.json ──
# 后台运行时由 scripts/progress_report.py 读取 progress.json 在对话中回显进度。
tick() { # tick <阶段名> <已完成> <总数> <当前对象>
  local label=$1 idx=$2 total=$3 obj=${4:--}
  local el=$(( $(date +%s) - T0 )) pct=0 eta=0
  [ "$total" -gt 0 ] && pct=$(( idx * 100 / total ))
  [ "$idx" -gt 0 ] && eta=$(( el * (total - idx) / idx ))
  local msg="[$label] $idx/$total (${pct}%) 对象=${obj} 已用=$((el/60))m$((el%60))s 预计剩余=$((eta/60))m 失败=$FAILED_COUNT"
  echo "[PROGRESS] $msg"
  [ "$DRY" = 1 ] && return 0
  echo "$(date '+%F %T') $msg" >>"$INV/progress.log"
  printf '{"phase":"%s","index":%d,"total":%d,"percent":%d,"object":"%s","elapsed_sec":%d,"eta_sec":%d,"failed":%d,"updated":"%s","pid":%d}\n' \
    "$label" "$idx" "$total" "$pct" "$obj" "$el" "$eta" "$FAILED_COUNT" "$(date '+%F %T')" $$ >"$INV/progress.json"
}
phase_begin() { echo "=== $1 ==="; [ "$DRY" = 1 ] || echo "$(date '+%F %T') 开始 $1" >>"$INV/progress.log"; }
[ "$DRY" = 1 ] || echo "start $(date '+%F %T') pid=$$ （对象清单枚举中）" >"$INV/progress.log"

skipped() { [[ ",$SKIP," == *",$1,"* ]]; }
run() { # run <标签> <命令...>：dry-run 只打印；失败记录不中断
  local tag=$1; shift
  if [ "$DRY" = 1 ]; then echo "[dry-run] $tag :: $*"; return 0; fi
  echo ">> $tag"
  "$@" >"$INV/$tag.log" 2>&1 || { echo "   [WARN] $tag 失败（见 $INV/$tag.log）"; FAILED="$FAILED $tag"; FAILED_COUNT=$((FAILED_COUNT+1)); }
}
collect() { # collect <相对路径>...：把 enterpriseRoot 下产物 rsync 进 exportRoot（保留结构）
  local p
  for p in "$@"; do
    [ -e "$p" ] || continue
    mkdir -p "$EXPORT/$(dirname "$p")"
    if [ "$DRY" = 1 ]; then echo "[dry-run] collect $p"; else rsync -a "$p" "$EXPORT/$(dirname "$p")/"; echo "   collected: $p"; fi
  done
}

phase_begin "阶段 0 枚举面"
# 对象全集必须来自 dev-metadata 字典（object list 表格会截断长 apiName）
needs_enum() { [ -z "$OBJS" ] && [ -z "$STDS" ]; }
if needs_enum; then
  if [ "$DRY" = 1 ]; then
    echo "[dry-run] sharedev dev-metadata download --all --output .sharedev/dev-metadata"
  else
    echo ">> 刷新对象字典（dev-metadata download --all）"
    sharedev dev-metadata download --all --output .sharedev/dev-metadata >"$INV/dev-metadata.log" 2>&1 \
      || echo "   [WARN] dev-metadata 刷新失败（沿用本地字典，见 $INV/dev-metadata.log）"
  fi
  ENUM_ENV="$(python3 "$SKILL_DIR/enumerate_objects.py" --json "$INV/object-enum.json")" || { echo "对象枚举失败，终止"; exit 2; }
  eval "$ENUM_ENV"
  [ -n "$OBJS" ] || OBJS="$CUSTOM"
  if [ -z "$STDS" ] && [ "$MODE" = all ]; then STDS="$STANDARD"; fi
  echo "   字典全集：自定义 $(echo "$CUSTOM" | tr ',' '\n' | grep -c .) / 标准 $(echo "$STANDARD" | tr ',' '\n' | grep -c .)；本次导出：自定义 $(echo "$OBJS" | tr ',' '\n' | grep -c .) / 标准 $(echo "${STDS:-}" | tr ',' '\n' | grep -c .)"
  # 标准对象定制痕迹 → 仅供 manifest 打 customized 标记，不影响拉取范围
  python3 "$SKILL_DIR/scan_std_candidates.py" .sharedev/dev-metadata/objects >"$INV/std-customized.txt" 2>/dev/null || true
fi
OBJS="$OBJS${STDS:+,$STDS}"; OBJS="${OBJS#,}"
[ -n "$OBJS" ] || { echo "对象清单为空，终止"; exit 2; }
run "object-list" sharedev object-dev object list
skipped flow || run "workflow-find-objs" sharedev workflow-dev find-use-custom-objs --packageName CRM
run "option-set-list" sharedev object-dev option-set list
IFS=',' read -r -a OL <<< "$OBJS"
TOTAL=${#OL[@]}
tick "阶段0枚举" 0 "$TOTAL" "入口枚举开始"
if [ "$FULL_INV" = 1 ]; then
  # 逐对象 7 次 list（≈1050 次调用、约 10 分钟），仅在需要远端清单对账时开启
  i=0
  for o in "${OL[@]}"; do
    i=$((i+1)); tick "阶段0枚举(明细)" "$i" "$TOTAL" "$o"
    run "button-list-$o" sharedev object-dev button list --objectApiName "$o"
    run "scene-list-$o" sharedev object-dev scene list --objectApiName "$o"
    run "layout-rule-list-$o" sharedev object-dev layout-rule list --objectApiName "$o"
    for t in detail edit list list_layout; do
      run "layout-list-$o-$t" sharedev object-dev layout list --objectApiName "$o" --type "$t"
    done
  done
else
  echo "   快速模式：省略逐对象 list，各面数量由拉取产物统计（见 _inventory/counts.json）"
fi
tick "阶段0枚举" "$TOTAL" "$TOTAL" "枚举完成"

phase_begin "阶段 1 对象骨架"
# 分批拉：150 对象单次 --apiNames 易超限/阻塞，20 个一批（幂等，可重复）
pull_skeleton() {
  local chunk="" n=0 i=0
  for o in "${OL[@]}"; do
    chunk="$chunk${chunk:+,}$o"; n=$((n+1)); i=$((i+1))
    if [ $((n % 20)) -eq 0 ]; then
      run "object-related-pull-$i" sharedev object-dev object-related pull --apiNames "$chunk" --force --yes
      tick "阶段1骨架" "$n" "$TOTAL" "批次$((n/20))"
      chunk=""
    fi
  done
  [ -n "$chunk" ] && { run "object-related-pull-$i" sharedev object-dev object-related pull --apiNames "$chunk" --force --yes; tick "阶段1骨架" "$n" "$TOTAL" "末批"; }
}
pull_skeleton
if [ "$FIELD_NAMES" = 1 ]; then
  i=0
  for o in "${OL[@]}"; do
    i=$((i+1)); tick "阶段1字段名" "$i" "$TOTAL" "$o"
    run "show-name-$o" sharedev object-dev field show-name-list --objectApiName "$o"
  done
fi
collect "tenant-config/objects"

phase_begin "阶段 2-3 页面与行为"
i=0
for o in "${OL[@]}"; do
  i=$((i+1)); tick "阶段2-3页面" "$i" "$TOTAL" "$o"
  # 无对应布局时跳过：assign-list 对缺默认布局的对象报 320001401（纯噪声，不是失败）
  if ls "tenant-config/objects/$o/layouts/"*.layout-meta.xml >/dev/null 2>&1; then
    run "layout-assign-$o-detail" sharedev object-dev layout assign-list --objectApiName "$o" --layoutType detail
  fi
  if ls tenant-config/objects/"$o"/layouts/edit_*.layout-meta.xml >/dev/null 2>&1; then
    run "layout-assign-$o-edit" sharedev object-dev layout assign-list --objectApiName "$o" --layoutType edit
  fi
done
collect "tenant-config/objects"
if ! skipped behavior; then
  # import-setting 支持逗号批量：150 次 → 8 次
  batch_import_settings() {
    local chunk="" n=0 i=0
    for o in "${OL[@]}"; do
      chunk="$chunk${chunk:+,}$o"; n=$((n+1)); i=$((i+1))
      if [ $((n % 20)) -eq 0 ]; then
        run "import-setting-pull-$i" sharedev object-dev import-setting pull --objectApiNames "$chunk" --force --yes
        tick "阶段2-3行为" "$n" "$TOTAL" "import批次$((n/20))"
        chunk=""
      fi
    done
    [ -n "$chunk" ] && run "import-setting-pull-$i" sharedev object-dev import-setting pull --objectApiNames "$chunk" --force --yes
  }
  batch_import_settings
  i=0
  for o in "${OL[@]}"; do
    i=$((i+1)); tick "阶段2-3扩展插件" "$i" "$TOTAL" "$o"
    run "object-extension-pull-$o" sharedev object-dev object-extension pull --objectApiName "$o"
    run "object-plugin-pull-$o" sharedev object-dev object-plugin pull --objectApiName "$o"
  done
  collect "tenant-config/objects" "tenant-config/object-extensions" "tenant-config/object-plugins"
fi

phase_begin "阶段 3 按钮/场景/查重"
# 快速模式下阶段 0 只做 list 不 pull，按钮/场景/查重会 0 落盘（实测漏 1326 按钮 + 707 场景）。
# 三者都支持逗号批量（查重除外，逐对象），此处按 20 个/批补拉。
pull_batched() { # pull_batched <标签前缀> <子命令...>（对象批次拼在最后）
  local tag=$1; shift
  local chunk="" n=0 i=0
  for o in "${OL[@]}"; do
    chunk="$chunk${chunk:+,}$o"; n=$((n+1)); i=$((i+1))
    if [ $((n % 20)) -eq 0 ]; then
      run "$tag-$i" "$@" --objectApiNames "$chunk" --force --yes
      tick "阶段3${tag}" "$n" "$TOTAL" "批次$((n/20))"
      chunk=""
    fi
  done
  [ -n "$chunk" ] && run "$tag-$i" "$@" --objectApiNames "$chunk" --force --yes
}
pull_batched button-pull sharedev object-dev button pull
pull_batched scene-pull sharedev object-dev scene pull
# 选项集：--all 一次拉全
run "option-set-pull" sharedev object-dev option-set pull --all --force --yes
collect "tenant-config/objects" "tenant-config/option-sets"
# 查重规则：无批量接口，逐对象（脚本内含结构体检，结果落 _inventory/duplicate-rules.json）
if [ "$DRY" = 1 ]; then
  echo "   [dry-run] rm -rf $EXPORT/tenant-config/objects/*/duplicate-rules && python3 duplicate_rule_pull.py --export-root $EXPORT --work $WORKDIR"
else
  rm -rf "$EXPORT"/tenant-config/objects/*/duplicate-rules
  python3 "$SKILL_DIR/duplicate_rule_pull.py" --export-root "$EXPORT" --work "$WORKDIR" \
    || echo "[WARN] duplicate_rule_pull 有失败项，见 $INV/duplicate-rules.json"
fi

phase_begin "阶段 4 流程与对象间"
if ! skipped flow; then
  # 四个 list 的 entityId 均非必填，一次全量查询替代 150×4 = 600 次调用
  tick "阶段4流程" 1 1 "全量查询"
  run "workflow-list-all" sharedev workflow-dev list --pageSize 200
  run "approval-list-all" sharedev approval-dev list --pageSize 200
  run "bpm-list-all" sharedev bpm-dev list --pageSize 200
  run "stage-list-all" sharedev stage-dev list --pageSize 200
  run "object-mapping-pull" sharedev object-dev object-mapping pull --force --yes
  run "convert-rule-list" sharedev object-dev convert-rule list
  # 流程定义真拉取：按 list 结果逐个 detail，直接落盘到 exportRoot
  # （不做 collect，否则会把企业工作区的历史旧快照当成本次产物）
  if [ "$DRY" = 1 ]; then
    echo "   [dry-run] rm -rf $EXPORT/tenant-config/{workflow,approval} && python3 flow_pull.py $EXPORT $INV"
  else
    rm -rf "$EXPORT/tenant-config/workflow" "$EXPORT/tenant-config/approval"
    echo "=== 流程定义拉取 ==="
    python3 "$SKILL_DIR/flow_pull.py" "$EXPORT" "$INV" || echo "[WARN] flow_pull 有失败项，见 $INV/flow-count.json"
  fi
  collect "tenant-config/mapping-rules"
  # CLI 落盘目录是 mapping-rules/，安装侧约定读取 object-mappings/ —— 复制一份保持两边兼容
  if [ -d "tenant-config/mapping-rules" ] && [ "$DRY" != 1 ]; then
    mkdir -p "$EXPORT/tenant-config/object-mappings"
    cp -R tenant-config/mapping-rules/. "$EXPORT/tenant-config/object-mappings/" && echo "   collected: tenant-config/object-mappings (由 mapping-rules 复制)"
  fi
fi

phase_begin "阶段 4b 流程布局与数据权限"
# 流程布局（layout_type=detail + namespace=flow）与普通 detail 是两套命名空间，必须显式拉
if [ "$DRY" = 1 ]; then
  echo "   [dry-run] python3 flow_layout_pull.py --export-root $EXPORT --work $WORKDIR"
else
  python3 "$SKILL_DIR/flow_layout_pull.py" --export-root "$EXPORT" --work "$WORKDIR" \
    || echo "[WARN] flow_layout_pull 有失败项，见 $INV/flow-layouts.json"
fi
# 数据权限：无本地文件通道，用 list 转 JSON（失败不阻断，结果登记在 index.json 的 gaps）
if [ "$DRY" = 1 ]; then
  echo "   [dry-run] python3 data_auth_export.py --out $EXPORT/tenant-config/data-auth"
else
  ( cd "$WORK" && python3 "$SKILL_DIR/data_auth_export.py" --out "$EXPORT/tenant-config/data-auth" ) \
    || echo "[WARN] data_auth_export 有失败项，见 $EXPORT/tenant-config/data-auth/index.json"
fi

phase_begin "阶段 5 APL 与 PWC"
if ! skipped apl; then
  tick "阶段5APL" 1 3 "apl list"
  run "apl-list" sharedev apl list
  collect "package/fx"
fi
if ! skipped pwc; then
  # pwc 无 list 命令：按本地 pwc/ 目录逐个 info+pull（本地目录即历次工作区已跟踪资源）
  for d in pwc/components/*/ pwc/plugins/*/; do
    [ -d "$d" ] || continue
    apiname=$(basename "$d")
    typ=$([ "$(basename "$(dirname "$(dirname "$d")")")" = components ] && echo component || echo plugin)
    run "pwc-info-$apiname" sharedev pwc info --apiname "$apiname" --type "$typ"
    run "pwc-pull-$apiname" sharedev pwc pull --apiname "$apiname" --type "$typ" --force --yes
  done
  collect "pwc"
fi
collect "tenant-config/option-sets"

phase_begin "闭包扫描"
MIGRATE_PY="$(dirname "$(dirname "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)")")/sharedev-config-package-migrate/scripts/scan_pkg_deps.py"
if [ -f "$MIGRATE_PY" ]; then
  [ "$DRY" = 1 ] || python3 "$MIGRATE_PY" "$EXPORT" >"$INV/closure-scan.md" && echo "闭包报告: $INV/closure-scan.md（有新引用对象则并入 -o 重跑，直到差集为空）"
else
  echo "[WARN] 未找到 scan_pkg_deps.py: $MIGRATE_PY"
fi

[ "$DRY" = 1 ] || { echo "=== 产物统计 ==="; python3 "$SKILL_DIR/count_inventory.py" "$EXPORT" --work "$WORKDIR"; }

echo "=== 完成 ==="
tick "完成" 1 1 "-"
echo "exportRoot: $EXPORT"
echo "工作目录（枚举/日志/APL meta）: $WORKDIR"
[ -n "$FAILED" ] && echo "失败项（不阻断，详见 $INV/*.log）:$FAILED"
echo "下一步：1) 按 closure-scan 补拉至差集为空 2) gen_apl_meta.py $EXPORT --out $WORKDIR/meta/apl 3) gen_manifest.py $EXPORT --work $WORKDIR 4) verify_package.py $EXPORT --work $WORKDIR"
exit 0
