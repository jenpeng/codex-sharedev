---
name: sharedev-config-package-export
description: Export the full server-side configuration of the current ShareCRM ShareDev project into a deliverable package (tenant-config + APL + PWC + manifest). By default it pulls custom and standard objects with fields, layouts, buttons, rules, flows, APL/PWC resources, and data authorization. Use when the user asks to export configuration, snapshot all configuration, package configuration, pull configuration from a source environment, or export data permissions, sharing rules, team roles, role definitions, and members. Do not use for installing packages (use sharedev-config-package-migrate), BI/OneFlow, or single-domain configuration changes.
---
<!-- sharedev:request-user-input -->
> **ShareDev/Codex 统一确认规则（插件自动注入，优先级高于下文）**
>
> 凡是要求用户确认、选择、补充参数、授权完成或继续执行的地方，必须调用宿主原生
> `request_user_input` 并等待用户回复。不得使用其它平台的问询工具、正文裸提问、
> 自行采用需要用户确认的值，或用 MCP 工具返回值假装已经弹出卡片。
> ⚠️ **本技能已由 dsh-sharedev 插件适配（自动生成，勿手改）**
>
> 本文件由插件从公共库 `sharedev-config-package-export` 的最新版本派生并转换而来，用于「一个工作区多租户、技能与 specs 以软链单源共享」的插件模型。**当下文或 references 中的规则与本头部冲突时，以本头部为准。**
>
> **路径变量的插件解析（覆盖下文「技能模板版本自检」与「本地资料库强制拉取」）：**
> - `<enterpriseRoot>`：活动租户工程目录，即环境变量 `$DSH_ENTERPRISE_ROOT`（所有 CLI 命令在此执行）。
> - `<workspaceRoot>`：工作区根目录，即 `$SHAREDEV_WORKSPACE_ROOT`（含 `.codex/sharedev/profiles.json` 多租户注册表）。
> - `<spec-dir>`：`$SHAREDEV_SPEC_DIR`（本插件下为 `.codex`）。
> - `<enterpriseRoot>/<spec-dir>/skills` 与 `<spec-dir>/skills`：**均是指向公共库的软链**（`~/.codex/sharedev-store/kit/.codex/skills`），是单源共享，**禁止 rsync 覆盖或删除重建**。
>
> **资料库更新以插件为准（替换原文的 spec update / rsync --delete / dev-metadata download 一整段）：**
> - 技能/specs 更新：刷新公共库即可全体生效 —— 调 `sharedev_store.sync {targets:["kit"]}`；**不要** 用 `rsync -av --delete` 把软链换成实体拷贝（会破坏单源并导致 `/sd sync` 刷新失效）。
> - 文档 docs：真源在 `$HOME/.sharedev/docs`，工程侧为软链；缺失时 `sharedev_store.sync {targets:["docs"]}`。
> - 对象元数据：`sharedev_store.sync {targets:["metadata"]}`（按租户分键写公共库）。
> - 启动自检：用插件的 `/sd status` / `sharedev_store.doctor`（软链一致性 + 对象计数 + 反向不变量），**不要**依赖 `scripts/preflight.py` 的 rsync/spec-update 路径动作；若需其业务检查，可在 `cd $DSH_ENTERPRISE_ROOT` 下运行并**仅采纳 blocking/next_actions 中与本次需求有关的部分**，忽略其 spec-update/rsync 建议。


# sharedev 配置包导出

把**服务端当前项目的全部对象及其相关配置**拉到本地，封成配置包。与 `sharedev-config-package-migrate`（安装侧）配对：本技能产出的目录结构即安装侧的输入契约。默认对象范围 = 全部对象（自定义 + 预置/标准），无需用户报清单。

拉取顺序不由目录决定，由**信息发现依赖**决定：先拿枚举入口，再拉骨架，再拉引用面，最后**反查引用闭包直到差集为空**。单向顺序拉取必然漏包——引用对象、包外 APL 类、映射规则这三类缺口都源于漏跑闭包。

## 输出隔离自动化（scripts/pull_all.sh）

CLI 所有 pull 命令**均无 `--output/--dir` 参数**，固定写入 cwd 的 `tenant-config/`、`package/fx/`、`pwc/` 等路径。因此产物隔离由编排脚本自动完成——**每阶段拉取后立即 rsync 收集进独立 exportRoot**，全程一条命令。

**默认即全量**：不传对象参数时，脚本自动枚举服务端**全部对象（自定义 + 预置/标准）**并逐个走完六阶段，无需用户报对象清单：

```bash
cd <enterpriseRoot> && bash <本技能>/scripts/pull_all.sh -e <workspaceRoot>/config-export-<date>
# 不传 -e 时导出到 <workspaceRoot>/config-export-<YYYYMMDD-HHMM>
```

可选收窄：`--scope <export-scope.json>` 按清单拉取（见下节）、`-o <自定义对象…>` 指定清单、`-s <标准对象…>` 追加标准对象、`--custom-only` 仅自定义对象、`--skip behavior,flow,apl,pwc` 跳过整段、`--dry-run` 只打印命令序列。需要远端明细对账时加 `--inventory`（逐对象 7 次 list）、`--with-field-names`（逐对象字段显示名），二者默认关闭以提速。

**默认走快速模式（660 次调用 vs 老版 2564 次）**：阶段 0 不逐对象 list（各面数量改由 `<workDir>/_inventory/counts.json` 从产物统计）、阶段 4 四个 list 用一次全量查询替代 150×4、`import-setting pull` 按 20 个/批、`show-name-list` 默认跳过、`collect` 改为阶段末一次。

对象全集来自 `scripts/enumerate_objects.py`（`sharedev dev-metadata download --all` 字典 + Summary 段解析；**禁止解析 `object list` 表格**，截断证据见铁律 2）。

脚本行为：阶段 0-5 顺序执行 pull 命令（枚举落 `<workDir>/_inventory/`，含 `object-enum.json` 全量清单、`std-customized.txt` 定制痕迹标注、`dev-metadata.log`、`counts.json` 产物统计；失败不中断并汇总告警）→ 对象骨架按 20 个/批调 `object-related pull` → `collect` 在阶段末统一 rsync → 末尾自动调用 `sharedev-config-package-migrate/scripts/scan_pkg_deps.py` 产出 `closure-scan.md` → 打印下一步指引。脚本幂等，重复执行无副作用；先跑 `--dry-run` 审查命令序列再实拉。

**交付包与工作目录分离（硬约束）**：`<workDir>` 默认是 `<exportRoot>-work`（同级兄弟目录），存放 `_inventory/`（枚举、日志、闭包报告、进度）与 `meta/apl/`（APL 元信息）。`<exportRoot>` 内**只允许出现** `tenant-config/`、`package/`、`pwc/`、`manifest.json`、`README.md`，不得残留 `_inventory/`、`meta/`、日志与临时文件——交付前用 `ls <exportRoot>` 自查。

## 按 JSON 清单拉取（export-scope.json）

用户用清单声明"明确要拉什么"时，在工作区根（含 `settings.json` 的目录）放 `export-scope.json`，脚本会自动发现；也可 `--scope <file>` 指定、`--no-scope` 忽略自动发现。清单只有两个键，缺省即全量：

```json
{
  "objects": ["*"],
  "include": ["all"]
}
```

| 键 | 取值 | 含义 |
|---|---|---|
| `objects` | `["*"]` | 全部对象（自定义 + 预置/标准），默认 |
| | `["custom:*"]` | 全部自定义对象 |
| | `["sales_forecast__c","AccountObj"]` | 指定对象，自定义/标准都可 |
| `include` | `["all"]` | 全拉，默认 |
| | `["behavior","flow","apl","pwc"]` 的任意子集 | behavior=导入设置/扩展/插件；flow=工作流/审批/BPM/阶段推进器/映射与转换；apl=APL 源码；pwc=PWC 组件插件 |

基础面（对象、字段、四型布局、按钮、场景、验证规则、布局规则、选项集）**始终拉取**，不受 `include` 控制；`include` 只决定上面四段重型配置是否执行。

**优先级：命令行 > 清单 > 默认全量**——`-o` / `-s` / `--custom-only` 会覆盖清单的 `objects`。相对引用闭包仍按 Phase 5 展开。模板可用 `python3 scripts/read_scope.py --example` 打印。

## 后台运行时的进度回显（强制）

后台跑主链时**不得静默等待**。`pull_all.sh` 每个对象/批次都调 `tick()`：stdout 打印 `[PROGRESS] …`，同时把机器可读进度写入 `<workDir>/_inventory/progress.json`，并追加 `progress.log`。

Agent 义务：启动后台任务后，用 **90 秒实时窗口**循环采样，每个窗口结束就把最新进度行贴进对话：

```bash
python3 <本技能>/scripts/progress_report.py <exportRoot> --watch 20 --duration 90
```

- 窗口内每 20s 采样，仅在进度变化时打印；窗口结束（90s）后立即把最后一行贴给用户，再开下一个窗口，直到输出 `[进度] 主链完成`。
- 窗口内无变化也要贴一次「仍在 <阶段> x/y」，让用户知道链路没停。
- 判读规则：

| 现象 | 含义与动作 |
|---|---|
| `更新 >300s 前` | 可能卡住，看 `_inventory/` 下最近修改的 `*.log` 尾部 |
| `progress.json` 不存在 | 仍在刷新字典/枚举对象，回报「枚举中」 |
| `phase=完成` | 主链结束，进入闭包补拉与封包（Phase 5-6） |

## 输入与变量

| 变量 | 取值 |
|---|---|
| `<workspaceRoot>` | 含 `settings.json` 的目录 |
| `<enterpriseRoot>` | `<workspaceRoot>/<enterpriseEA>`，所有 CLI 命令的 cwd |
| `<customObjects>` | 自定义对象列表，逗号分隔。**缺省 = 自动枚举全部自定义对象**（`object-enum.json` 的 `custom`） |
| `<stdObjects>` | 标准/预置对象列表，逗号分隔。**缺省 = 自动枚举全部标准对象**（`object-enum.json` 的 `standard`）；`--custom-only` 时才为空 |
| `<exportRoot>` | 导出工作区，默认 `<workspaceRoot>/config-export-<YYYYMMDD-HHMM>` |

## 对象范围 = 全部对象（自定义 + 预置/标准）

默认导出范围是**服务端全部对象**：`object-enum.json` 里 `custom`（`__c` 结尾）与 `standard`（`define_type=package`，如 `AccountObj`）两组全量，一个不筛。标准对象在本租户同样可能被追加自定义字段、按钮、场景、布局规则、验证规则、绑定 APL、流程与导入设置——漏拉即包不完整（实测本租户 `AccountObj` 承载 80+ 自定义字段、8 按钮、4 布局、5 规则、2 审批流）。

- **全量是默认，不是选项**：不接受"标准对象没定制所以跳过"的判断——是否有定制要拉完才知道，且无定制的标准对象也可能是别的配置的引用目标。
- **标准对象的定制程度只用于标注，不用于筛选**：`scripts/scan_std_candidates.py` 扫本地字典得出「承载自定义字段的标准对象」，仅用于 `manifest.json` 里给 standard 组打 `customized: true/false`，不影响拉取范围。
- **停用对象跳过**：字典 `Active=false` 的对象不入包（服务端未启用，pull 无意义），在 `manifest.json` 的 `inactive_objects` 里登记。
- **收窄必须由用户明示**：只有用户点名 `-o` / `-s` / `--custom-only` 时才缩小范围；未点名一律全量。

因默认已全量，旧版"无定制痕迹且未被引用的标准对象不入包"的限制不再存在；交付报告仍需声明本技能不覆盖的面（见下）。

## 铁律（导出侧）

1. **读写分区，禁止污染迁移工作区。** 全量 pull 必须落到独立的 `<exportRoot>`，禁止直接拉进正在进行迁移的 `<enterpriseRoot>/tenant-config/`——`object-related pull`、`layout pull` 都会用远端回显**覆盖本地文件**，会抹掉已做的清洗与补建。需要落到企业工作区时先 `cp -R` 再走安装侧流程。
2. **枚举面必须先于逐名面，对象面默认全量。** 全局面（对象全集、选项集、流程、APL、PWC、映射规则）必须先枚举拿到真实 apiName 再 pull；对象级的面（按钮/场景/布局/规则）允许用 pull 产物统计（`count_inventory.py` → `_inventory/counts.json`）替代逐对象 list，只有 `--inventory` 对账模式才跑远端明细。对象全集来自 `dev-metadata download --all` 字典的 Summary 段（`scripts/enumerate_objects.py`），**默认导出全部对象（自定义 + 预置/标准），不以"有无定制痕迹"筛选**。禁止凭包内文件名或凭记忆臆造清单；**禁止解析 `object list` 表格取 apiName**（列宽固定 34 字符会截断长名，按截断名 pull 必失败），该表只用于数量对账。漏枚举 = 漏包。
3. **布局枚举/补拉必须分型。** `layout list` 默认只列 detail，按 `--type detail/edit/list/list_layout` 查四次；`layout pull` 补拉时同样要带 `--type`。只查 detail 会漏掉全部编辑页与列表页配置（默认全量骨架由 `object-related pull` 带回，分型主要用于补拉与 `--inventory` 对账）。
4. **闭包必须跨租户展开到收敛。** 引用对象（含 `AccountObj` 等标准对象）至少回拉「对象骨架 + 被引用字段」，否则目标环境 reference 无法解析。实测教训：客户对象包漏 8 个引用对象、销售预测包漏 `business_segment_material__c`（且 README 未列）。迭代到差集为空才算导出完整。
5. **永久缺口必须在交付物中显式声明。** `ui_event_ids` 只是引用，**UI 事件定义体无 CLI 导出/导入能力**（全量 CLI 源码搜 `uiEvent` 零命中）；**业务类型（record_type）定义无独立拉取命令**，只有 `recordTypeApiName` 这类引用参数——源端自定义业务类型不会随包导出。两者都要写进 `manifest.json` 的 `gaps` 并在报告中标注「需界面重建」。**数据权限同理**：除 `common-privilege` 外全部无本地文件通道，须用 `data_auth_export.py` 走 list 转 JSON；`field_share`、`temporary_privilege` 在部分租户接口不可用，必须登记 gaps。**查重规则可正常导出**（`duplicate_rule_pull.py`，逐对象 pull），但需注意 `pending_rules` 嵌套结构与 NEW/TOOL 差异，见 Phase 3d。**角色维度同样走 list 转 JSON**（`role_export.py`，见 Phase 3e），`queryBusinessRolePermissions` 不可用时登记 gaps 而非臆造权限。
6. **系统字段随对象载荷走，不单独拉成业务字段。** `fields/` 目录的全量字段 XML 即 object push 的载荷本体；导出时保留 `name`/`owner`/`owner_department`/`data_own_*`/`relevant_team`/`record_type` 等托管字段定义原样入包（安装侧按 `system-fields.md` 规范对齐），不要手工删除，也不要当成自定义字段处理。
7. **流程与对象间配置在骨架与页面之后拉，且流程图必须 detail 落盘。** 流程节点引用按钮/函数/字段，映射与转换规则被 convert 按钮的 `object_mapping_api_name` 引用——先有引用面才能校验被引用面是否齐。流程定义有 `list`+`detail` 两跳：`list` 只给 id（工作流 `sourceWorkflowId`、审批流 `srcWorkflowId`），`detail` 才给定义体，必须用 `flow_pull.py` 逐个落盘；**禁止只 `list` 后把企业工作区 `tenant-config/{workflow,approval}` 的历史快照 collect 进包**（实测会多出已删流程、漏掉新流程）。`workflow-dev find-use-custom-objs --apiNames <objs>`（**必须带 --apiNames**）返回工作流关联对象清单，用作闭包对账工具，不要靠 grep 猜。
8. **dry-run 残留目录必须清理。** `--dry-run` 也会执行阶段 0 枚举并落盘：`<exportRoot>` 是空壳、`<exportRoot>-work` 只有枚举产物（实测残留 `config-export-20261201-1139{,-work}`），且实拉会写到新的时间戳目录，两者不会复用。审查完命令序列后、实拉启动前必须 `rm -rf` 这对残留，交付报告只指向实拉目录；真实导出的 `-work` **不在清理范围**（manifest gaps 与安装侧 `--id-map` 来源引用其 `_inventory/`）。

## 流程

### Phase 0：范围确认（默认全量，无需用户报清单）

1. 刷新对象字典并枚举全量：`scripts/enumerate_objects.py --json <workDir>/_inventory/object-enum.json`，得到 `custom` + `standard` 两组。向用户报告「自定义 N 个 + 预置/标准 M 个 = 合计 T 个，本次全量导出」，**不需要用户确认对象清单**；只有用户主动收窄（`-o` / `--custom-only`）时才按收窄执行。
2. 报告本技能不覆盖的范围：BI、OneFlow、UI 事件定义体、业务类型定义。（查重规则见 Phase 3d，角色维度已支持，见 Phase 3e）
3. `sharedev -v` 与证书有效性自检；`sharedev_store.sync {targets:["metadata"]}` 刷新本地字典（枚举与 Phase 1 都依赖它；**不要**手工 `dev-metadata download --output` 覆盖软链）。

### Phase 1：枚举面全采集（阶段 0）

一次性把所有 list 拉齐，产出 `<workDir>/_inventory/`：

| 面 | 命令 |
|---|---|
| 对象清单 | `scripts/enumerate_objects.py`（解析 `dev-metadata download --all` 字典的 Summary 段：API Name / Define Type / Active）。**不要解析 `object list` 表格**（见铁律 2），该表仅作数量对账 |
| 选项集 | `sharedev object-dev option-set list` |
| 工作流关联对象 | `sharedev workflow-dev find-use-custom-objs --packageName CRM`（**必填 `--packageName`**） |
| 按钮 | `sharedev object-dev button list --objectApiName <obj>` |
| 场景 / 布局规则 / 验证规则 | `scene list` / `layout-rule list` / `validate-rule list` |
| 布局分配 | `layout assign-list --objectApiName <obj> --layoutType detail\|edit`（**参数是 `--layoutType` 且仅 detail/edit 两型**，不是 `--type`） |
| PWC | **无 `pwc list` 命令**——按本地 `pwc/components|plugins/` 目录逐个 `pwc info` / `pwc pull --apiname X --type component|plugin --force --yes` |
| 布局（四型） | `layout list --objectApiName <obj> --type detail\|edit\|list\|list_layout` |
| **流程布局** | `layout list --objectApiName <obj> --type detail --namespace flow`（**表格会折行，不可解析 apiName**，见 Phase 3c：改用 pull 后读本地 CDATA） |
| 流程定义 | `workflow-dev list --entityId <obj> --supportPagingQuery false`、`approval-dev list`、`bpm-dev list`、`stage-dev list` |
| 规则类 | `convert-rule list`、`object-mapping` / `archive-rule` 对应 list |
| APL | `sharedev apl list`（含 `--bind <obj>` 视角） |
| PWC | `sharedev pwc info --apiname <X> --type component\|plugin` |

把枚举结果落成 JSON 清单文件，供 Phase 5 闭包对账使用。

快速模式下，按钮 / 场景 / 布局规则 / 验证规则 / 四型布局的逐对象 `list` **不执行**（详见上文快速模式说明），仅 `--inventory` 对账时才跑远端明细。

### Phase 2：对象骨架（阶段 1）

```bash
sharedev object-dev object pull --apiName <obj>
sharedev object-dev object-related pull --apiNames <objs> --force --yes
sharedev object-dev field show-name-list --objectApiName <obj>
```

`object-related pull` 一次带回 object + fields + layouts + layout-rules + validate-rules（实测还会带 buttons/scenes），是本步主入口；布局与流程类仍需后续分型补齐。全量对象下**必须按 20 个/批**调用 `--apiNames`（150 个单次易超限/长时间阻塞），分批幂等、可重复执行。

### Phase 3：页面与行为面（阶段 2-3）

```bash
# 页面：分四型补齐 object-related 没带回或类型缺失的布局
sharedev object-dev layout pull --objectApiName <obj> --layoutApiName <api> --type <type>
sharedev object-dev layout assign-list --objectApiName <obj>   # 布局分配
sharedev object-dev layout-rule pull --objectApiName <obj>
sharedev object-dev scene pull --objectApiName <obj>
sharedev object-dev button pull --objectApiName <obj>
sharedev object-dev validate-rule pull --objectApiName <obj>

# 行为聚合
sharedev object-dev import-setting pull --objectApiNames <obj> --force --yes   # 参数是复写 --objectApiNames
sharedev object-dev object-extension pull --objectApiName <obj>
sharedev object-dev object-plugin pull --objectApiName <obj>
sharedev object-dev print-template pull / email-template pull
sharedev object-dev duplicate-rule pull --objectApiName <obj>   # 查重规则（逐对象，见 Phase 3d）
sharedev data-auth common-privilege pull --all（对象基础数据权限，通道可能未开通）
sharedev translation-workbench baseinfo（对象名/字段多语，按需）
```

### Phase 3b：数据权限导出（scripts/data_auth_export.py）

数据权限的绝大部分能力是**操作中心直调**，没有本地文件通道，不能靠 pull 落盘——必须用 list 命令取全量再转成可重放 JSON。通道可用性、8 个产物文件的契约与 ID 前缀编码详见 [references/data-auth-export.md](references/data-auth-export.md)：

```bash
cd <enterpriseRoot> && python3 <本技能>/scripts/data_auth_export.py --out tenant-config/data-auth
```

产物：`share-rules-v1` / `share-rule-groups`(v2) / `team-roles` / `field-shares`(+`-detail`) / `temporary-privileges` / `config-switches` / `common-privilege` 各一 JSON + `index.json`（数量 / 可用性 / 引用 ID / gaps）。`index.json.references` 是安装侧 `--id-map` 的输入来源。

### Phase 3c：流程布局导出（scripts/flow_layout_pull.py）

**流程布局（`layout_type=detail` + `namespace=flow`）与普通 detail 是两套命名空间，默认不会随包导出**，必须用脚本逐批 pull，以落盘产物 CDATA 里的 `namespace` 判定权威归属（三条实测铁律、布局规格与主从 `related_list_name` 取法详见 [references/flow-layout-export.md](references/flow-layout-export.md)）：

```bash
cd <enterpriseRoot> && python3 <本技能>/scripts/flow_layout_pull.py \
    --export-root <exportRoot> --work <workDir> [--objects a,b] [--no-pull]
```

产物：`<exportRoot>/tenant-config/objects/<obj>/layouts/<api>.layout-meta.xml` + `<workDir>/_inventory/flow-layouts.json`（对象 / apiName / displayName / flow_ui_version / is_default）。

### Phase 3d：查重规则导出（scripts/duplicate_rule_pull.py）

查重规则（duplicate-rule）有独立 pull 命令，但**是逐对象调用、没有批量接口**，且落地在 `tenant-config/objects/<obj>/duplicate-rules/`。

```bash
cd <enterpriseRoot> && python3 <本技能>/scripts/duplicate_rule_pull.py \
    --export-root <exportRoot> --work <workDir> [--objects a,b] [--types NEW,TOOL] [--no-pull]
```

产物：`<exportRoot>/tenant-config/objects/<obj>/duplicate-rules/*.duplicate-rule-meta.xml` + `<workDir>/_inventory/duplicate-rules.json`（对象 / 规则 / 类型 / 条件 / 显示字段 / 结构体检 issues）。

**关键结构（实测，写错必被拒）：** `show_num` / `show_fields` / `rules` 必须嵌在 **`pending_rules`** 内，不能放顶层。放顶层时服务端读不到规则体，报 `320001401 本对象查重规则和联查查重规则不可以都为空`——这个错误码容易被误读为「接口未开通」，实际是结构错误。导出脚本会对每条规则做结构体检并把问题写进 `issues`。

类型差异（导出侧只校验，不改写）：`NEW` 必须有整数 `sort`；`TOOL` 无 `sort`、`wheres="[]"`、`support_import` 与 `allow_save_when_*` 恒为 `false`。`rule_api_name` 必须 `__c` 结尾。

> ⚠️ 部分对象无查重规则时 `pull` 可能返回非零退出码，脚本按「记录但不中断」处理，末尾汇总到 `errors`。

### Phase 3e：角色维度导出（scripts/role_export.py）

业务角色 / 管理角色定义、角色功能权限、人员归属关系通过 `sharedev access role` 的查询 Action 全量导出：

```bash
cd <enterpriseRoot> && python3 <本技能>/scripts/role_export.py \
    --export-root <exportRoot> --work <workDir>
```

产物：`<exportRoot>/tenant-config/roles/roles.json` + `<workDir>/_inventory/roles.json`（计数 / references / gaps）。

`roles.json` 结构：`businessRoles[].{sourceRoleCode, roleName, roleType, description, groupName, members[{userId, major}], permissions}` + `managementRoles[]`。

**跨租户语义（安装侧必须知道）：**

- `roleCode` 由服务端生成，跨租户不可复用 → 导出记作 `sourceRoleCode`，安装侧按 `roleName` 匹配或走 `--id-map` 的 `role` 段重映射。
- 预置角色（roleType≠2 的内置角色）不随包重建——目标租户自带同套预置，安装侧按 `skip-preset` 跳过。
- 功能权限按 `queryBusinessRolePermissions` 的 `isEnabled=true` 取 `funcCode`；该接口在部分租户报 COMMAND_NOT_FOUND，此时 `permissions=null` 并登记 gaps（安装侧按「无基线不覆盖」处理，不会盲目清空权限）。
- 成员关系用 `query*Members` 批量拉取（每批 ≤30 条关系）；成员 `userId` 是租户级 ID，进 `index.references` 供 `--id-map` 映射。
- `queryBusinessRolePermissions` / `common-privilege` 通道未开通是**租户级开通问题**，脚本如实登记 gaps，不中断导出。

### Phase 4：流程与对象间（阶段 4）

流程定义**必须逐个 detail 落盘**，不能只 `list` 后收集本地 `tenant-config/workflow|approval`——那两个目录在企业工作区里通常是历史迁移的旧快照，实测会多出已删除的流程、又缺少新流程。

```bash
sharedev workflow-dev list --pageSize 200      # 取 sourceWorkflowId
sharedev approval-dev list --pageSize 200      # 取 srcWorkflowId（字段名不同）
python3 <本技能>/scripts/flow_pull.py <exportRoot> <inventoryDir>
sharedev object-dev object-mapping pull --ruleName <name>   # 落 object-mappings/
sharedev object-dev convert-rule pull / archive-rule pull
```

`flow_pull.py` 的落盘映射（与安装侧一致）：

| CLI 返回 | 本地文件 |
|---|---|
| `workflow-dev detail` → `data.workflow` | `tenant-config/workflow/<sourceWorkflowId>/workflow.json` |
| `approval-dev detail` → `data.workflow` | `tenant-config/approval/<srcWorkflowId>/workflow.json` |
| `approval-dev detail` → `data.execution` | `tenant-config/approval/<srcWorkflowId>/execution.json` |
| `approval-dev detail` → `data.workflowRule` | `tenant-config/approval/<srcWorkflowId>/rule.json` |

同时递归剔除 24 位十六进制 `id`、`ruleId`、`tenant_id`、`createTime`/`modifyTime`/`creator`/`modifier`，保留 `workflow.variables` 与 `customVariableTable`（自定义变量随定义体原样走）。结果写 `<inventoryDir>/flow-count.json` 供 verify 对账。

BPM（`detail --id` 需数据库记录 id）与阶段推进器（不支持自定义变量）暂不落盘定义，数量记入 `flow-count.json` 的 `note`，交付报告如实说明。

目录命名硬约束：映射规则目录必须是 `object-mappings/`、扩展名 `.object-mapping-meta.xml`（CLI pull 自动使用此路径，手工建 `mapping-rules/` 会导致安装侧找不到）。

### Phase 5：依赖反查闭包（阶段 5，必须迭代）

对导出目录跑扫描，得到未闭合引用清单：

```bash
python3 <workspaceRoot>/.trae/skills/sharedev-config-package-migrate/scripts/scan_pkg_deps.py <exportRoot>
```

按报告回补，逐项处理：

| 引用键 | 出现在 | 回补动作 |
|---|---|---|
| `target_api_name` / `related_list_api_name` | 字段、布局 relatedlist | 引用对象回 Phase 2 拉骨架 + 被引用字段 |
| `func_api_name` | 字段 scope/auto_number、按钮 post_actions、流程节点、导入设置 | `apl pull <func>`；无源码则登记 blocked |
| 疑似包外 APL 类（报告第二节） | groovy 大写驼峰接收者 | 源环境共享 class，`apl` 侧单独导出 class 函数；否则登记为安装侧编译缺口 |
| PWC apiName | 布局组件 | `pwc info` / `pwc pull` |
| 选项集 apiName | 字段 | Phase 1 清单核对 |
| `object_mapping_api_name` | convert 按钮 | `object-mappings` 规则必须入包，否则按钮运行期不可用 |
| `ui_event_ids` | detail/edit 布局 | **无解**，写进 gaps |
| `record_xxx__c` 业务类型 | 字段 `record_type.options`、count wheres | **无独立导出**，写进 gaps |

**迭代终止条件**：扫描报告的缺失对象与缺失函数集合为空（gaps 类除外）。不为空就继续拉，直到空。

### Phase 6：封包与交付

产出 `<exportRoot>/`（**只含交付物**）：

```
tenant-config/objects/<obj>/{<obj>.object-meta.xml, fields/, layouts/(含 namespace=flow 的流程布局), layout-rules/, scenes/, buttons/, validate-rules/, duplicate-rules/}
tenant-config/option-sets/  workflow/  approval/  object-mappings/  custom-pages/(按需)
tenant-config/data-auth/    数据权限（share-rule-groups / team-roles / config-switches / index.json 等）
package/fx/custom/apl/script/*.groovy
pwc/components|plugins/
manifest.json                    # 见下
README.md                        # 人读安装说明 + 前置依赖 + 限制说明
```

工作文件放 `<workDir>`（默认 `<exportRoot>-work`，**不进交付包**）：

```
_inventory/{object-enum.json, std-customized.txt, counts.json, closure-scan.md, progress.json, *.log}
meta/apl/<ApiName>.json          # APL 元信息：type/namespace/returnType/parameters/bindingObject
```

`manifest.json` 必须含：`objects`（分 `custom` / `standard` 两组，**两组均为全量**；standard 组逐项标 `customized: true/false`，依据 `scan_std_candidates.py` 的定制字段扫描）、`inactive_objects`（字典里 `Active=false` 未导出的对象）、`counts`（各面数量，含对象总数与两组分项）、`work_dir`（工作目录路径）、`prerequisite_objects`（引用对象清单，标明目标环境是否需先存在）、`flows`（工作流/审批流的 sourceWorkflowId 与触发类型）、`gaps`（Phase 5 全部无解项，逐项写「缺什么 + 谁补 + 怎么补」）。

`meta/apl/*.json` 是安装侧关键输入（放在 `<workDir>/meta/apl/`）——缺它时安装侧只能从 groovy 头注解与返回语句推断 namespace/returnType，实测会引发批量 create 返工。`class.groovy` 级函数 `apl info` 无返回，`gen_apl_meta.py` 会用 `apl list` 的 namespace 列兜底生成 `type: class` 元信息。

封包收尾用两个脚本，避免手写清单出错：

```bash
python3 <本技能>/scripts/count_inventory.py <exportRoot>   # 各面数量 -> <workDir>/_inventory/counts.json
python3 <本技能>/scripts/gen_manifest.py  <exportRoot>     # manifest.json + README.md（--work 可指定工作目录）
```

`gen_manifest.py` 自动汇总 `prerequisite_objects`（闭包缺失对象）、`missing_mapping_rules`（convert 按钮引用但源端不存在的映射）、`gaps`（UI 事件/业务类型/查重/包外类/映射缺失）。映射规则 CLI 落盘在 `tenant-config/mapping-rules/`，安装侧约定读 `object-mappings/`，脚本已自动复制一份。

## 校验清单（Phase 6 必查）

跑 `scripts/verify_package.py <exportRoot> --work <workDir>` 做完整性对账，7 项全 PASS 才宣布导出完成；再 `ls <exportRoot>` 确认无 `_inventory/`、`meta/` 残留。逐项人工复核清单见 [references/package-verification.md](references/package-verification.md)。

## 与其它技能的边界

| 场景 | 归属 |
|---|---|
| 把配置包装进目标租户 | `sharedev-config-package-migrate`（本技能产物的下游） |
| 单域配置的从零设计或增改 | `sharedev-object` / `-field` / `-layout` / `-scene` / `-layout-rule` / `-button` / `-validation-rule` / `-mapping-rule` / `-convert-rule` / `-archive-rule` / `-object-import` / `-object-extension` / `-object-plugin` / `-option-set` / `-tag` / `-currency` / `-global-variable` / `-template-print` / `-template-email` / `-duplicate-rule` / `-data-auth` / `-approval` / `-bpm-def` / `-stage-def` |
| 数据权限的语义与单条增改（含临时权限删除等破坏性操作） | `sharedev-data-auth`（本技能只负责**快照导出**，不改动远端） |
| BI、OneFlow | 本技能**不覆盖** |
| 角色维度的语义与单条增改（角色定义/人员关系的增删改） | `sharedev-role-management`（本技能只负责**快照导出**，见 Phase 3e） |

## scripts/ 清单（含本技能扩展）

| 脚本 | 用途 | 调用时机 |
|---|---|---|
| `pull_all.sh` | 六阶段主链（枚举 → 骨架 → 页面行为 → 流程 → 闭包 → 封包），自动隔离 exportRoot | 主流程 |
| `enumerate_objects.py` | 从 dev-metadata 字典枚举全量对象（避免 `object list` 表头截断） | Phase 0 |
| `flow_pull.py` | 工作流/审批流 detail 落盘 + 剥离服务端 id | Phase 4 |
| `flow_layout_pull.py` | **流程布局（namespace=flow）逐批 pull，以 CDATA 的 namespace 判定权威归属** | Phase 3c |
| `data_auth_export.py` | 数据权限快照导出（共享规则 v1+v2/团队角色/字段共享明细/临时权限/基础权限降级/开关 + references） | Phase 3b |
| `role_export.py` | 角色维度快照导出（业务+管理角色定义/功能权限/成员关系 → `tenant-config/roles/roles.json`） | Phase 3e |
| `duplicate_rule_pull.py` | 查重规则逐对象导出 + `pending_rules` 结构体检 | Phase 3d |
| `count_inventory.py` | 各面数量统计，含 `layouts_by_namespace` 与 `flow_layouts` 段 | Phase 6 |
| `verify_package.py` | 完整性对账，含「流程布局规格」与「清单与实物一致」两项 | Phase 6 |
| `gen_manifest.py` / `gen_apl_meta.py` / `read_scope.py` / `scan_std_candidates.py` / `progress_report.py` | 清单生成 / APL 元信息 / 范围清单 / 标准对象定制扫描 / 进度回显 | 按需 |
