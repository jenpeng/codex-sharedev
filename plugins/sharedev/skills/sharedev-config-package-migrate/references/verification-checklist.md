# 迁移验收清单

每条都必须有证据来源（命令输出、文件路径、回读结果）。没有证据不得标记 completed。

## 1. 体检阶段

- [ ] 包内实际目录/文件清点表已产出，与包自带说明的差异逐条列出
- [ ] 字段三分类计数（custom / package / system）与说明一致或已记录偏差
- [ ] 依赖对象矩阵：本轮创建、已存在、包外缺失三类分明
- [ ] 验证规则引用的 `$字段$` 全部有归属判定
- [ ] APL 函数的绑定对象、查询对象、所用 `Fx.` API 存在性核对完毕
- [ ] 布局三键（`ui_event_ids` / `events` / `is_deal_ui`）与按钮 `button.actions` 已清点；convert 按钮映射规则缺口已登记
- [ ] 依赖反转清单已产出（布局→插件/按钮、字段→scope 函数、convert 按钮→映射规则、流程→函数）
- [ ] 包内 `tenant_id` 与说明所述源环境一致或已标注差异

## 2. 决策阶段

- [ ] 属性五级分类表已交用户审定
- [ ] A 类语义存疑项、内部字段 label 方向、显示名口径、失败处置口径四项有明确结论
- [ ] 显示名的证据缺口（包内是否含 `fieldShowNames`）已声明

## 3. 推送阶段

- [ ] `object-meta.xml` content 含 `"package": "CRM"`（自检脚本已跑）
- [ ] 主对象先于从对象创建；`master_detail` 字段随对象创建落库
- [ ] 每次 push 的退出码与原始错误已逐条记录，E 类拒绝项未重复重试
- [ ] 顺序符合依赖驱动序：Option Set → Field(排除依赖函数) → APL → 回填字段 → PWC → Button → Layout → Scene → Layout Rule → Flow → 显示名；简单包退化短路径需有"无依赖"证据
- [ ] 布局推送前已完成三件套（删 `ui_event_ids` 键 / 留 `events` / 补 `is_deal_ui:true`），按钮已摘除 `button.actions`
- [ ] 流程部署前已跑 `fill_flow_desc.py`，所有 `workflow.json` 的 `description` 非空（空值已填「由配置包自动部署」，原有描述未被覆盖）

## 4. 读回验收（逐项给证据）

| 项 | 取证方式 | 通过条件 |
|---|---|---|
| 对象存在 | `object-dev object list` / 本地 `object-meta.xml` post-pull | `status=unchanged`，`_id` 为目标端新值 |
| 字段数量与属性 | `field list --objectApiName <obj>`（输出折行，计数允许 ±3 误差；精确数用字段逐个 pull 或 object-related pull）；A 类差异重跑分级比对 | A 类差异清零；B/C 类未被回写；E 类有原始错误码 |
| 系统字段对齐（新自定义对象） | `field list` 与 `sharedev-field/references/system-fields.md` 规范集合求差集 | 差集为空（铁律 3）；缺失按规范入 `fields/` 后重跑 object push |
| 主从关系 | `field list` 中父字段 `type=master_detail`、`is_required=true` | 可读回 |
| 布局 | `layout list --objectApiName <obj>` + 服务端回读布局 content（`layout list` 默认只列 detail，按 `--type detail/edit/list/list_layout` 分四次核对；`last_modified` 应为本次推送时间） | 列表非空；`form_component` 字段数 = 提交数（上墙证据） |
| 流程布局 | `layout list --objectApiName <obj> --type detail --namespace flow` + 回读 XML | 能列出目标布局；`namespace=flow`、`flow_ui_version≥820`、`is_default=false`、`buttons=[]`、含 `type=form` 组件（铁律 16.6）；普通 detail 列表不应出现流程布局 |
| 布局 UI 事件 | 服务端回读布局 content | 包内无源端 `ui_event_ids` 残留；含 UI 事件的布局回读 `ui_event_ids` = 目标端新发非空 id（空数组=事件未建，判 incomplete），`events` 条数与包一致、`is_deal_ui=true`；本地 events 已回填 `_id` 复推幂等（铁律 13④） |
| 按钮 | 服务端回读按钮 content | 不含 `button.actions` id 数组；`post_actions` 定义完整；嵌套结构未被改写 |
| 从对象列表组件 | 主对象 detail 内 multi_table 组件 | `related_list_name` 与 `field_api_name` 均存在 |
| 验证规则 | `validate-rule list --apiName <obj>` | 规则可见、`is_active=true`；跳过项已登记原因 |
| 流程 | `workflow-dev list totalCount` / `approval-dev list` + 回读定义 | 名称与条数一致；`description` 非空 |
| APL 跟踪 | `.sharedev/snapshot/metadata.json` | 目标函数有条目 |
| APL 质量 | `apl compile <f>`、`apl analyze <f>` | compile 通过；analyze 的 `violations` 逐条列出（含数量），不省略 |
| APL 发布 | `apl list --bind <obj> --space <ns>`（命令只列部分前缀，用前缀 grep 计数）、`apl diff <f>` | 版本号符合预期；diff `No changes`；未推送函数 `apl compile` 确认停 v1 |
| 源码一致 | 包内与工程内 `.groovy` SHA-256 对比 | 一致；若经修复则记录偏离原因 |
| 显示名 | `field show-name-list --objectApiName <obj> --json` | 条数与提交数一致，未误删既有项 |
| 规则类 list | `option-set list`、`scene list`、`layout-rule list` | 与包内条目核对一致 |
| PWC | `pwc info --apiname X --type component\|plugin` | 返回发布 URL |
| 查重规则 | `duplicate-rule pull --objectApiName <obj>` 后逐条核对 | `type` 正确；`pending_rules.rules` 非空；`show_fields` 与包内一致；NEW 的 `sort` 未被他规则覆盖；TOOL 无 `sort`（铁律 8.5） |
| 字典刷新 | `dev-metadata download --all --output dev-metadata` | 对象总数增加，新对象入字典 |

## 5. 交付物

- [ ] `field-attr-matrix.md`（分级 + 批次 + 审定结论）
- [ ] `REVIEW.md`（结论 / 问题分级 / 修复记录 / 发布信息 / 发布记录）
- [ ] 交付清单四列表：项目 / 状态 / 证据或原始错误 / 补救路径
- [ ] 缺口归属清单：谁补、怎么补、是否阻塞业务可用
- [ ] 耗时表：每步 `date +%s` 实测起止，串行求和与墙钟差值都有解释；未取戳的段明确标注"未计时"

## 6. 禁止的表述

| 禁止 | 应改为 |
|---|---|
| "基本完成 / 主体完成 / 可视为成功" | 逐步给 `completed / incomplete / blocked` |
| "平台会自动生成" | 给出实测的 `layout list` / `field list` 结果 |
| "字段已上墙" | 给出服务端回读布局内的字段清单与数量 |
| "analyze 通过所以没问题" | 同时列出 `violations` 原文与数量，以及门禁口径冲突时的用户决策 |
| "文档略有过时" | 逐条列出说明与包内容的差异项 |
| "已迁移编号规则" | 给出 `type`、`prefix`、`condition`、`serial_number`、`label` 的回读值 |
