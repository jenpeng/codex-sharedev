---
name: sharedev-config-package-migrate
description: Install a ShareCRM ShareDev configuration package (tenant-config objects, fields, rules, layouts, APL functions, PWC components, flows, and data permissions) into a target tenant. Use when the user asks to install a configuration package, assemble a package, migrate across environments, import tenant-config, converge field attributes, inspect a package, or migrate data permissions, sharing-rule groups, team roles, role definitions, and members. Do not use for designing objects from scratch (use sharedev-object) or read-only synchronization troubleshooting (use sharedev-erpdss-ops).
---
<!-- sharedev:request-user-input -->
> **ShareDev/Codex 统一确认规则（插件自动注入，优先级高于下文）**
>
> 凡是要求用户确认、选择、补充参数、授权完成或继续执行的地方，必须调用宿主原生
> `request_user_input` 并等待用户回复。不得使用其它平台的问询工具、正文裸提问、
> 自行采用需要用户确认的值，或用 MCP 工具返回值假装已经弹出卡片。
> ⚠️ **本技能已由 dsh-sharedev 插件适配（自动生成，勿手改）**
>
> 本文件由插件从公共库 `sharedev-config-package-migrate` 的最新版本派生并转换而来，用于「一个工作区多租户、技能与 specs 以软链单源共享」的插件模型。**当下文或 references 中的规则与本头部冲突时，以本头部为准。**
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


# 配置包迁移与安装

把一个已导出的配置包装到目标租户，并交付「已装 / 未装 / 装不了」的可验证结论。本技能只管迁移编排与取证，具体配置语义仍归各领域技能。

**核心设计**：每次迁移的部署内容不固定——包里有什么就迁什么。因此 Phase 1 体检的产出不是固定检查表，而是一份**资源类型清单 + 依赖缺口报告**；Phase 1.5 据此构建**动态批次链**（借鉴 sharedev-auto 的"技能链模板"思想，但链由体检结果唯一确定，不走推断式编排）。通用脚本在 `scripts/`，见文末清单。

## 铁律（每条都有踩坑代价）

1. **安装说明.md 不是执行依据，包内容实测才是。** 包自带说明常与产物不符：声称已剔除系统字段（实际仍在）、声称含按钮/场景/导入设置（目录根本不存在）、命令写 `sharedev apl push X --comment`（CLI 只认 `-m/--remark`）、源租户 ID 与包内 `tenant_id` 对不上。先跑体检（Phase 1），再用说明文档佐证。
2. **禁止按 `define_type` 一刀切决定推不推。** 正确单位是**属性分级**（见 `references/attr-classes.md`）：A 类覆盖、B 类保留目标端、C 类不动、D 类走显示名命令、E 类如实报告、F 类（id 类引用属性）摘除。
3. **新建自定义对象的系统字段按领域规范约束设计与对齐，不以源包快照为基线。** 权威口径 = `sharedev-field/references/system-fields.md`（平台原生字段五分类：服务端托管/审计/生命周期锁定/业务类型/组织归属——自定义对象应齐备）+ `sharedev-object/references/object-spec.md` §默认字段（`name`/`owner` 为新建自定义对象副产物及其 JSON 定义）。**禁止枚举字段名当清单**（实测：先只记 owner，后又发现 owner_department、data_own_organization——规范集合才是完备来源）；源端 `extra.fields` 只作差异线索，不作字段集合依据。**入位路径唯一规范：系统字段以 `fields/` 目录 XML 形态随 object push 载荷创建或补齐**（缺失 → 按规范在 fields/ 生成 XML → **重跑 object push**，CLI 维护的对象目录全量字段即载荷本体）；**禁止用单独 `field push` 重建黑名单托管字段**——规范明示此类推送"成功"也属违规（行为不稳定、语义为平台托管）。硬约束：owner `is_single:true` 不可逆；调整既有字段用 `status=modified` 不删文件重建。sharedev-object 副产物条款只覆盖"从零设计"场景，配置包迁移不会自然触发它——由本铁律兜底。
4. **新建对象走 `object push` 的 createDescribe 一次携带 `fields/`，不要逐字段 `field push`。**
5. **包内 `layouts/` 为空时，平台不会自动补默认布局。** 必须自己生成 detail + list 布局并 push。
6. **判断字段是否上墙，看服务端回读的布局字段列表，不看 `field list` 的 `status=new`。** 布局推送成功即视为字段已发布。
7. **手工复制的 APL 文件永远不会被跟踪。** 必须 `apl create`（同时在服务端建函数 v1 骨架），再用包内源码回覆盖——`apl create` 会用骨架**覆盖本地同名 groovy**，create 完成后务必回覆盖源码再编译。
8. **验证规则三要素缺一必失败。** 目录 `validate-rules/`、根标签 `<ObjectValidateRule>`、content JSON 内保留 `api_name` 并剥离源端 `_id`/`tenant_id`/审计字段。
8.5. **查重规则的规则体必须嵌在 `pending_rules` 内（`scripts/duplicate_rule_push.py`）。** `show_num` / `show_fields` / `rules` 放顶层会被服务端忽略，返回 `BUSINESS_ERROR 本对象查重规则和联查查重规则不可以都为空 (business code 320001401)`——该错误码**不是**「接口未开通」，而是结构缺失，极易误判。类型差异：`NEW` 必须有整数 `sort`（同对象内不重复）；`TOOL` 无 `sort`、`wheres` 必须 `"[]"`、`support_import` 与 `allow_save_when_*` 恒为 `false`。`rule_api_name` 必须 `__c` 结尾。另外 `push` 内部固定先调 `duplicate-rule list` 做 pre-pull，`--skipOverwriteConfirm` 只影响本地文件保留、**不能绕过 pre-pull**；`pull`/`push` 均为逐对象命令，无批量接口。
9. **不可回滚项必须显式授权。** 对象、字段、函数创建在 CLI 侧没有删除能力；`apl create` 按远端写对待。
10. **状态判定 = 命令退出码 + 该步验证条件。** 二者缺一只能记 `incomplete`；有错误码就如实报告。
11. **平台拒绝类错误码不重试绕过。** 例如 `320002500`、`Package can not be null`。但**平台校验存在顺序耦合**（引用未发布字段、引用未创建字段），这类失败属于"等待前置完成"，用 `scripts/repush_loop.py` 多轮收敛，不算违规重试。
12. **id 类引用属性摘除要分清"跨租户引用"与"文件内自洽配对"。** `ui_event_ids`（源端 UI 事件记录 id）跨租户无意义，**连键删除**。但按钮 `button.actions` 引用的是**同文件内 `post_actions[].id`**，且 CLI push 校验其必填——**不能删除，要从 post_actions[].id 重建**（用 `scripts/clean_meta_xml.py --rebuild-actions`）。配对定义体（布局 `events`、按钮顶层 `post_actions`）原样保留；但布局 `events` 在包内**缺失**时不是"保留"问题而是"重建"问题——见铁律 13。
13. **detail/edit 布局 UI 事件迁移四步（删 id 必须配 events 重建，光删不建=丢绑定）。** ①删源端 `ui_event_ids` 键；②检查包内是否有 `events` 定义体——**配置包导出器常只带源端记录 id、不带 events（实测两包均如此）**，此时必须依据 `sharedev-layout` 的 `references/layout-spec.md`「UI 事件配置」规范重建每条事件（`type`/`describe_api_name`/`trigger_describe_api_name`/`trigger_field_api_names`/`triggers`/`func_api_name`/`func_name`；触发语义从函数头 `@codeName`/`@description` 注释判定：字段事件 1/[1]、明细新增 2/[2]、明细编辑 2/[3]、onload 4/[5]、校验 3/[1]），绑定函数必须先推送；③同层设 `"is_deal_ui": true`（规范明确：新增/修改 UI 事件时必须为 true，否则服务端不按事件规则处理）；④推送后 pull 回读 `ui_event_ids` 出现**目标端新发 id** 才算挂载成功（空数组=未建），随后把新 id 按创建顺序回填到本地 events 各条 `_id` 并复推一次验证幂等（防再推重复创建）。配额硬限制：**数据更新事件（字段+从对象+onload）每布局上限 3、校验事件上限 5**，超限报 320003500——源端事件数超目标配额时必须裁剪，先找"合并版"函数（一个函数头注释覆盖多个事件语义）去重。`list`/`list_layout` 布局禁配 events，不做本四步。
14. **依赖反转必须显式记录并改写推送顺序。** 布局引用 PWC 插件与按钮、字段引用 scope 函数、convert 按钮引用映射规则、流程引用函数——按目录序推会全部失败（见 Phase 1.5/5）。
15. **layout push 会把本地 `fields/` 目录全部字段 XML 整包捎带**（`describeData.fields`），服务端对整包做许可校验（如"关联类型的自定义字段超出最大限制：10"，business code 320003500）。未创建成功/暂缓的字段 XML 留在 fields/ 会拖垮布局推送——推送前必须用 `scripts/layout_bundle_guard.py quarantine` 移出留档，推送成功后可 `restore` 回填。
16. **布局更新路径的载荷 `_id` 必须是远端当前值。** 包内 `_id` 是源租户的，推送远端已存在布局（detail/list/list_layout 默认布局同名）会报 `301114009 Exception in update layout`；而 `_id` 为空又报"id不能为空"。正确做法：`scripts/layout_id_merge.py` 先 pre-pull 拉回远端最新 `_id/version` 合并进包内容再推。新建路径（远端不存在的布局）用包内容原样推即可。
16.5. **数据权限与角色必须走 ID 映射重建，不能照搬源端 ID（`scripts/data_auth_import.py` / `scripts/role_import.py`）。** 三条硬约束：① `groupId` 由服务端生成且跨租户无意义，重建时 `--group-id` 必须留空——**实测带 `--group-id` 更新也不生效（参数被忽略），一律不带**；② 团队角色 `roleType` 目标端自增，`update`/`enable`/`delete` 全靠 `--role-type` 定位，**传 roleType 数值不是角色 id（内置角色 id 每次查询都变）**，**create 后必须 `team-role-list` 读回新 roleType**，禁止写死 `sourceRoleType`（实测源端新建得 5，目标端可能是 6）；③ 人员/部门/角色是租户级 ID，跨租户基本不可复用，必须由 `--id-map` 显式映射，**未映射的引用默认跳过并登记，不得猜测**（`--on-missing fail` 可改为直接终止）。另外功能开关查询语义是 `10`/`20`，更新必须传 `11`/`21`，写错等于没改。共享规则 v1（`data-share-rule-*`）在部分租户静默不落地（返 `result: []` 且 list 恒为 0），**重建后必须回读 `data-share-rule-list` 条数裁决，不能信返回 OK**；v2 规则组**删除必须先停用（`--status 0`）再 delete**，直接删返回 true 但不删除；字段共享 `create` 返 **HTTP 500 的真实根因是 `--rules` 的 `operate` 枚举不合法**（小写 / 空串 / 缺失均触发后端未捕获异常），**不是租户接口不稳**：`rules` 键名必须是 `fieldName` / `operate` / `ruleOrder` / `fieldType`（写成 `field` / `operator` 会因 `operate` 缺失直接 500）；`operate` 只认大写 `IS` / `ISN` / `IN` / `NIN`（`EQ` / `N` / `GT` 等大写非法值报 320002500，`IN` / `NIN` 的 `value` 必须为数组否则 320001401）；`receives` 键名必须是 `permission` / `receiveType` / `receiveId` / `receiveCascade`（employee 对应 `receiveType=2`）；`--rule-parse` 必传。`data_auth_import.py` 已内置 `normalize_rules` / `normalize_receives` 做本地归一化与预校验（`EQ`→`IS`、`NE`→`ISN` 别名自动转换，`fieldValue` 数组拍平为 `value`，**非法参数在本地拦截、不发网络请求**），不要绕过脚本手工拼参数。**v1 共享规则的字段是 `DataSourceType/DataSourceID`（来源）+ `TargetType/TargetID`（接收）+ `ObjectDescribeApiName`（单数），不是 `shareIds/receiveIds`；`DataSourceType` 实测 1=员工 2=部门 4=角色，与 v2 的 `0/2/4` 字符串前缀是两套编码，脚本已分开处理。** 临时权限段（`temporary-privileges`）重建的是对象级配置（开关/回收方式/有效期/等级），不是逐条临时授权。角色定义/功能权限/成员关系走 `scripts/role_import.py`（roles/permissions/members 三段，见 Phase 5 角色段）。
16.6. **流程布局必须带 `--namespace flow` 推送，且独立于普通 detail 的部署动作（`scripts/flow_layout_push.py`）。** 三条硬约束：① `layout push` 不带 `--namespace flow` 会按普通 detail 处理，流程布局落到错误命名空间或直接失败；CLI 参数必须与 XML 内 `namespace` 一致。② 流程布局**不走** `edit-status` / `enable-edit` / 角色布局分配，套用普通 detail 流程会报错或产生脏配置。③ 从对象 `multi_table` 组件依赖 `flow_layout_api_name` 指向**已部署**的从对象流程布局，必须先推从布局 → 回读确认 → 再推主布局；脚本已按「无 multi_table = 从布局，有 = 主布局」自动排序。推送后必须 pull 回读，确认 `namespace=flow`、`flow_ui_version ≥ 820` 未降级、`is_default=false`、`buttons=[]`、含 `type=form` 组件。
16.7. **`layout push` 报「远端已保存但本地同步失败」不等于失败。** 实测在从对象（`NewOpportunityLinesObj`）推送流程布局时返回非零退出码并报 `Remote layout saved, but local synchronization failed: Saved field is missing from remote describe: object_describe_id`，但实际远端已保存成功（后续 pull 回读 `namespace=flow`、`flow_ui_version=820`、`_id` 齐全）。规则：出现 `Remote layout saved` 字样时**不得判失败、不得重推**，必须以 pull 回读结果为最终裁决；`flow_layout_push.py` 已内置该判定（`remote_saved_local_sync_failed` 标记）。
17. **包外依赖必须在 Phase 1 预检，不能等到编译/推送才暴露。** 两类：(a) 字段与 groovy 引用的对象（README 前置清单常有遗漏，实测靠 `scripts/scan_pkg_deps.py` 扫描）；(b) groovy 中未定义的大写驼峰类（源租户共享 APL class，如 BipBusinessTokenHelper），`apl push` 编译期直接失败，必须回源导出类源码。
18. **「引用未发布字段」类失败在布局发布后自然解开。** 字段间 formula/quote/cascade 引用要求被引用字段已发布；布局 push 成功即批量发布。之后补推引用方字段、布局规则、审批流（用 repush_loop）。级联注意：object push 报"选定关联字段不存在(201111077)"时，除被隔离的 object_reference 字段外，还要 grep **quote 字段**（`quote_field` 指向 `<field>__c__r.xxx`）——quote 依赖同样会拖垮整对象推送，需一并隔离。
19. **「改文件+push」必须同一动作原子完成——push 无论成败都会用远端回显覆盖本地文件。** 实测：push 失败（如配额超限）后本地文件已被回写为远端旧态，盲目基于"以为还在"的修改重推 = 推了不含修复的旧版且报 SUCCESS。规则：修改后立刻在同一脚本/命令序列内 push；失败后重推前必须重新读文件确认载荷形态；验证性 `layout pull` / `object-related pull` 同样覆盖本地——**验收 pull 之后必须把文件重新归档为机制终态**（含铁律 13 的 `_id` 配对），防止后续误判"未清洗"或重复推送产生脏数据。远端真实状态永远以回读为准，本地文件不可信任为推送意图的证据。
20. **流程定义 `description` 不得为空，部署前必须补齐。** `tenant-config/{workflow,approval}/<id>/workflow.json` 顶层 `description` 为缺失/`null`/空串/纯空白时，一律由 `scripts/fill_flow_desc.py` 填为「由配置包自动部署」；已有非空描述禁止覆盖。实测导出包 8 条审批流有 3 条为空，空描述会导致流程部署被拒。该步固定排在 `approval-dev deploy` / `workflow-dev create-definition` 之前，与人员重映射同属流程段前置。

## 输入与变量

| 变量 | 取值 |
|---|---|
| `<workspaceRoot>` | 含 `settings.json` 的目录 |
| `<enterpriseEAName>` | `settings.json.enterpriseEA` |
| `<enterpriseRoot>` | `<workspaceRoot>/<enterpriseEAName>`，所有 CLI 命令的 cwd |
| `<packageRoot>` | 配置包目录，含 `tenant-config/`、`package/fx/`（APL）、`pwc/`、`meta/apl/` |
| `<scripts>` | 本技能 `scripts/` 目录绝对路径 |

所有 `sharedev` 命令必须在 `<enterpriseRoot>` 下执行，禁止从 `<workspaceRoot>` 执行。

## 流程

### Phase 0：环境自检

1. `sharedev -v`，不可用则 `npm install -g @share-crm/sharedev-cli@latest`。
2. 技能/specs 更新走插件（**不要** `spec update` / `rsync`）：`sharedev_store.sync {targets:["kit"]}`，软链即刻全体生效。
3. `sharedev dev-metadata download --all --output dev-metadata`（**必须带 `--output dev-metadata`**）。
4. `sharedev docs download`：实际写全局 `~/.sharedev/docs/`，属已知缺陷，沿用全局路径。
5. 报 authorization 错误：读 `<enterpriseRoot>/.sharedev/settings.json` 的 `certificate`，执行 `sharedev config --certificate="<值>"` 后重试一次；仍失败判 `blocked`。
6. 解码管理员身份备用：`python3 <scripts>/cert_userid.py --settings .sharedev/settings.json` → 输出当前管理员 userId（流程人员重映射的输入）。

### Phase 1：包体检（必做，产出资源类型清单 + 缺口报告）

**第一步：资源类型清单（动态内容定义）。** 清点包内实际存在的资源类型，每类计数：

```
tenant-config/objects/<obj>/  下：object-meta、fields、buttons、layouts、layout-rules、
                                  scenes、validate-rules、duplicate-rules、import-settings
tenant-config/option-sets/    选项集
tenant-config/workflow/       工作流
tenant-config/approval/       审批流
tenant-config/object-mappings 映射规则（存在才有 convert 按钮可迁）
tenant-config/data-auth/      数据权限（share-rule-groups / team-roles / config-switches / index.json）
package/fx/custom/apl/script/ APL 函数（配 meta/apl/*.json）
pwc/components|plugins/       PWC 资源
```

每种**实际存在的类型**登记为一行：`类型 | 数量 | 领域技能（见 Phase 1.5 映射表）| 已知命令勘误`。包内不存在的类型直接不进批次链，不要按固定套路跑。

**第二步：依赖缺口扫描（一次跑齐，不逐项手查）：**

```bash
python3 <scripts>/scan_pkg_deps.py <packageRoot> --remote-apl --out <enterpriseRoot>/deliverables/<date>-<名>/dep-scan.md
```

脚本自动产出五节报告：包外缺失对象（字段 target_api_name + groovy `Fx.object.*` 与 `*_api_name` 键值上下文）、疑似包外 APL 类（大写驼峰接收者减去平台内置白名单）、按钮引用（函数/映射规则）、流程引用（函数/源端人员 id/角色 id）、远端比对。**疑似 APL 类是本报告的核心价值**：这些类在源租户是共享 class，配置包不会导出，不预检则 APL 推送批量失败。

**第三步：与目标端现状比对。** `dev-metadata/objects/`、`apl list`、`option-set list`、`pwc info`、`button list`、`layout list`（**注意默认只列 detail，需按 `--type` 分四次查**）、`workflow-dev list`、`approval-dev list`、license `sharedev license overview`。产出交集表：包有目标无（create）/ 双有（A 类收敛）/ 目标有包无（不动）。

**第三步补充：流程描述体检。** `python3 <scripts>/fill_flow_desc.py <enterpriseRoot> --dry-run` 报告空描述条数与清单，写入体检表（部署阶段会自动补齐，提前暴露供用户确认影响面）。

**第四步：说明文档差异清单。** README/安装说明与实测逐条对比，不得合并成"文档略有过时"。

### Phase 1.5：构建动态批次链（体检表 → 推送链）

从资源类型清单 + 依赖反转清单 + 缺口报告，按**拓扑约束**生成批次链。硬约束：

```
被引用方必须先落地：
  选项集（被字段引用）→ APL 类与函数（被按钮/流程/字段 auto_number 引用）
  → PWC（被布局引用）→ 字段第一轮（排除引用未发布字段的）
  → 布局（发布字段；推送前完成铁律 15 的 fields/ 守卫 + 铁律 16 的 _id 合并）
  → 字段第二轮补推（首轮失败的，用 repush_loop）→ 布局规则 → 场景
  → 验证规则 → 查重规则（依赖 object + 条件字段）
  → 按钮（依赖函数）→ 工作流/审批流（依赖函数/按钮/字段）→ 显示名
```

链中每段登记三列：`段 | 命令模板（含勘误） | 领域技能`。直接加载领域技能，**不走 sharedev-auto**（推断式编排会与本技能 Phase 4 授权闸冲突）。

段 → 领域技能映射（按包内实际存在的类型取用，不存在的跳过；命令语法勘误统一见 `references/command-pitfalls.md`，本表只保留链构建约束）：

| 资源类型 | 领域技能 | 链构建约束 |
|---|---|---|
| object / 副产物字段 | sharedev-object | 新建走 createDescribe 携带 fields/；`define_type=custom` 必须执行对象段固定动作（按 `system-fields.md` 规范集合对齐，铁律 3） |
| option-sets | sharedev-option-set | push 用 `--apiNames` 逗号分隔 |
| fields / 显示名 | sharedev-field | — |
| APL | sharedev-apl-lite | — |
| PWC 组件/插件 | sharedev-pwc | — |
| buttons | sharedev-button | push 用 `--buttonApiName`；`button.actions` 必填（铁律 12） |
| layouts | sharedev-layout | push 用 `--layoutApiName --type`；**必须先 bundle guard + _id merge**；**流程布局须加 `--namespace flow`**（铁律 16.6，建议走 `flow_layout_push.py`） |
| scenes | sharedev-scene | — |
| layout-rules | sharedev-layout-rule | — |
| validate-rules | sharedev-validation-rule | 三要素见铁律 8 |
| duplicate-rules | sharedev-duplicate-rule | **规则体必须嵌在 `pending_rules` 内**（铁律 8.5，否则 320001401）；建议走 `duplicate_rule_push.py`；NEW 需 sort、TOOL 无 sort 且 wheres="[]" |
| workflow | sharedev-bpm-def | — |
| approval | sharedev-approval | deploy 三文件 + `--updateType create`；人员/角色 id 先重映射 |
| 映射规则 | sharedev-mapping-rule | 包内缺失时对应 convert 按钮登记缺口 |
| object-import / object-extension | sharedev-object-import / sharedev-object-extension | — |
| tag / currency / global-variable | sharedev-tag / sharedev-currency / sharedev-global-variable | — |
| data-auth（数据权限） | sharedev-data-auth（语义）+ `scripts/data_auth_import.py`（重建） | ID 映射见铁律 16.5；`groupId` 留空；`roleType` 读回；开关 `11`/`21` |
| roles（角色维度） | sharedev-role-management（语义）+ `scripts/role_import.py`（重建） | 三段 roles/permissions/members；roleCode 按 roleName 匹配或 idmap `role` 段；预置角色 skip-preset；权限无基线不覆盖 |

### Phase 2：分级决策（硬停止点）

交用户审定，至少确认：
1. A 类里语义存疑的项。
2. 内部字段 label 冲突方向（通常**保留目标端**）。
3. 显示名（D 类）取值口径，声明证据缺口（配置包一般不含 `fieldShowNames`）。
4. 不可逆项授权、失败处置口径（尽量续跑，末尾汇总）。
5. F 类摘除口径：含 `ui_event_ids` 的布局**必须同时定 events 重建口径**（铁律 13：包内无 events 时按函数头注释语义重建 or 界面手工重建）；convert 按钮映射规则缺失时暂缓/放弃/照推；UI 事件重建责任归属。
6. **包外缺口处置**（来自 scan 报告）：缺失对象是补建/回源导出/暂缓相关字段；疑似 APL 类是回源导出/暂缓相关函数（相关按钮、流程节点一并登记）。
7. 流程人员/角色重映射口径：人员→当前管理员（cert_userid 的输出）或用户给映射表；角色→平台相对角色（`applicant_dept_leader` 等）或用户给角色 id。

### Phase 3：本地落位

1. 拷包到 `<enterpriseRoot>`（`package/`、`pwc/`、`tenant-config/`、`meta/`），逐文件记录 SHA-256：
   `find <拷贝目标> -type f -exec shasum -a 256 {} \; > deliverables/<dir>/placed-files-sha256.txt`
2. 清洗（一条命令完成托管键剥离 + F 类摘除 + 三件套 + 按钮 actions/roles）：

```bash
python3 <scripts>/clean_meta_xml.py tenant-config/objects/<obj>/layouts --keep-id --remove-ui-event-ids --deal-ui
python3 <scripts>/clean_meta_xml.py tenant-config/objects/<obj>/buttons --rebuild-actions --clear-roles
python3 <scripts>/clean_meta_xml.py tenant-config/objects/<obj>/scenes tenant-config/objects/<obj>/layout-rules tenant-config/option-sets
```

   布局**必须 `--keep-id`**（铁律 15/16）。A 类差异字段按 attr-classes 处理。审计键清洗后 post_actions 定义体内的 `tenantId` 按铁律 12 保留。
3. 若本地已有同名目录（历史拉取），先 diff 包内与本地文件再合并；`object-related pull` 会**覆盖本地清洗后的布局/按钮文件**——pull 后必须重拷包文件并重清洗。
4. 推送前自检：`object-meta.xml` content 含 `"package": "CRM"`（如包内含对象定义）；fields/ 目录与批次链第一轮字段清单一致。

### Phase 4：部署确认（硬停止点）

列出动态批次链完整表（段 / 数量 / 命令 / 不可逆 / 可能被拒 + 依据），等待用户明确授权。缺授权不得执行任何 push/deploy。

### Phase 5：远端推送（按 Phase 1.5 的链执行）

执行规则：
- 同对象写入必须串行；不同对象可并行。
- 每段用 `repush_loop.py` 承载多轮收敛（字段、布局规则、审批流等引用耦合段），单轮失败不阻断后续段。
- 每段起止取 `date +%s` 时间戳，供 Phase 7 耗时表。

**各段固定动作与判读见 `references/push-runbook.md`（推到哪段读哪段）**，按包内实际存在的段取用：布局段（bundle guard + `_id` merge + UI 事件原子提交 + restore 回填）、对象段（`define_type=custom` 差集为空，铁律 3）、APL 段（create→回覆盖→compile→push）、流程段描述前置与审批流人员重映射、数据权限段（idmap 构建与判读表）、角色段（三段判读表）、流程布局段（`flow_layout_push.py` 判读表）、查重规则段（`duplicate_rule_push.py` 判读表，排在按钮前）。
### Phase 6：读回验收

逐项取证按 `references/verification-checklist.md` 执行（每条必须有证据来源，无证据不得标 completed）；验证性 pull 之后把文件重新归档为机制终态（铁律 19）。该清单覆盖：字段计数口径（±3 误差）、新自定义对象系统字段对齐（铁律 3 差集为空）、布局四型分次核对（`layout list` 默认只列 detail）、流程布局回读规格（铁律 16.6）、UI 事件回读（铁律 13④：目标端新发非空 id + `_id` 回填复推幂等）、按钮 actions 配对、APL 跟踪/质量/发布、流程回读、PWC 发布 URL、规则类 list、查重回读（铁律 8.5）。

### Phase 7：交付

四件产物写入 `<enterpriseRoot>/deliverables/YYYY-MM-DD-<功能名>/`：

| 文件 | 内容 |
|---|---|
| `field-attr-matrix.md` | 五级分级表 + 动态批次链 + 各段结果 + 缺口清单（谁补、怎么补）+ **排障记录**（错误码→根因→处置） |
| `REVIEW.md` | 审查结论、问题分级（A 阻断/B 可自愈/C 运行期缺口）、修复记录、发布信息、发布记录（读回证据） |
| 交付清单 | 四列：项目 / 状态 / 证据或原始错误 / 补救路径 |
| 耗时表 | 每段 `date +%s` 起止戳实测相加，未取戳的段标"未计时" |
| `dep-scan.md` | Phase 1 依赖体检报告（scan_pkg_deps 产物），作为缺口追溯依据 |

## 状态口径

| 状态 | 判定 |
|---|---|
| completed | 命令退出码 0 且该步验证条件全部满足 |
| incomplete | 执行过但验证有缺口，必须继续补 |
| blocked | 缺参、平台拒绝、授权缺失、交互受限；不得口头粉饰 |
| deferred | 用户审定暂缓（XML 等留档 `.sharedev/tmp/`，登记补救路径） |

任一 `blocked` 未闭环前，不得对外宣称迁移完成。

## scripts/ 通用脚本清单

| 脚本 | 用途 | 调用时机 |
|---|---|---|
| `scan_pkg_deps.py` | 包外缺失对象 + 疑似包外 APL 类 + 按钮/流程引用全量扫描 | Phase 1 体检 |
| `cert_userid.py` | 解码 certificate 取当前管理员 userId | Phase 0 / 流程重映射前 |
| `clean_meta_xml.py` | 托管键剥离 + F 类摘除 + 布局三件套 + 按钮 actions 重建/roles 清空 | Phase 3 落位 |
| `layout_bundle_guard.py` | 布局推送前隔离未成功字段 XML（quarantine）/ 推送后回填（restore） | Phase 5 布局段前后 |
| `layout_id_merge.py` | 更新路径布局 pre-pull 拉远端 `_id` 合并进包内容 | Phase 5 布局段 |
| `repush_loop.py` | 通用多轮收敛重推（命令模板参数化） | Phase 5 引用耦合段 / 布局发布后补推 |
| `flow_person_remap.py` | 审批流 person→管理员、role→相对角色 | Phase 5 审批段 |
| `fill_flow_desc.py` | 流程 `description` 空值补「由配置包自动部署」（幂等，支持 `--dry-run`） | Phase 1 体检 / Phase 5 流程段前置 |
| `data_auth_import.py` | 数据权限重建：共享规则 v1+v2 / 团队角色 / 字段共享 / 临时权限 / 基础数据权限 / 功能开关；ID 映射、roleType 读回、开关 11/21 转换、v1 回读验证 | Phase 5 数据权限段 |
| `role_import.py` | 角色维度重建：角色定义（预置跳过/同名复用）→ 功能权限增量授予 → 成员关系分流回读；idmap role 段 + roleName 匹配 | Phase 5 角色段 |
| `flow_layout_push.py` | 流程布局推送：按从布局→主布局排序，push 后自动 pull 回读校验 namespace/flow_ui_version/规格；支持 `--dry-run`、`--verify-only` | Phase 5 流程布局段 |
| `duplicate_rule_push.py` | 查重规则推送：结构体检（`pending_rules` 嵌套、NEW/TOOL 差异、sort 冲突）→ push → pull 回读验服务端 id；支持 `--dry-run`、`--verify-only` | Phase 5 查重规则段 |

新增脚本须先在真实包上验证再入库；脚本遵循"只输出报告和增量修改，不伪造成功"。

## 与其它技能的边界

| 场景 | 归属 |
|---|---|
| 从零设计对象/字段/布局/规则 | `sharedev-object` / `sharedev-field` / `sharedev-layout` / `sharedev-validation-rule` |
| 新写 APL 业务逻辑 | `sharedev-apl-lite` / `sharedev-apl-implement` |
| 函数质量审查 | `sharedev-apl-code-review` |
| 数据权限单条增改、临时权限删除等破坏性操作、权限类型语义 | `sharedev-data-auth`（本技能只做**包内重建**，不做探索式写操作） |
| 把包从源租户导出 | `sharedev-config-package-export`（本技能产物的上游） |
| 一句话需求的多技能编排、部署授权闸 | `sharedev-auto`（本技能**不调用**它：迁移链由体检确定，参考其"技能链模板"思想但自建 Phase 1.5） |
| 同步异常排障（只读） | `sharedev-erpdss-ops` |

本技能只回答一件事：**已有配置包如何无损、可验证地装进目标租户。**
