# 技能链模板详情（入口）

> 本文档是模板详情的**索引入口**：技能名称映射表、模板链文档要求、典型需求→模板映射。
>
> Template H（PaaS 应用与应用视图）、I（企业自建应用与自定义菜单）、J（ERP-DSS 自定义连接器）、K（云星空 ERP Sync Data V1 集成流）、M（Web/App 主导航）为配置类模板；Template L（ERP Sync Data 咨询与运维排障）为独立只读运维链；Template N（角色管理）为角色—人员关系独立管理链（**不含角色定义变更**），均独立于 Object→APL→PWC 链。

***

## 技能名称映射表（完整版）

**编排器在执行每个阶段时，必须使用** **`Skill`** **工具加载对应的技能文件。** 模板中使用的短名称与实际技能名称的映射如下。主文件中的「简表」以本表为准，此处为单一权威来源。

### 文档类技能（PWC）

| 模板短名称            | Skill 工具调用名称                  | 用途       |
| ---------------- | ----------------------------- | -------- |
| `write-prd-spec` | `sharedev-pwc-write-prd-spec` | 生成产品需求文档 |
| `write-arch`     | `sharedev-pwc-write-arch`     | 生成技术架构设计 |
| `write-plans`    | `uidev-plan`    | 生成实施计划   |

### 配置类技能

| 模板短名称             | Skill 工具调用名称               | 用途                       |
| ----------------- | -------------------------- | ------------------------ |
| `object`          | `sharedev-object`          | 创建/修改对象定义                |
| `option-set`      | `sharedev-option-set`      | 创建/修改通用选项集               |
| `field`           | `sharedev-field`           | 创建/修改字段配置                |
| `record-type`     | `sharedev-record-type`     | 查询/创建/修改/启停业务类型及角色分配（直接远程交互，不落 XML） |
| `layout`          | `sharedev-layout`          | 创建/修改页面布局，流程布局加 `namespace=flow` |
| `layout-rule`     | `sharedev-layout-rule`     | 创建/修改布局规则                |
| `validation-rule` | `sharedev-validation-rule` | 创建/修改验证规则                |
| `duplicate-rule`  | `sharedev-duplicate-rule`  | 创建/修改对象原生查重规则（NEW/TOOL） |
| `mapping-rule`    | `sharedev-mapping-rule`    | 创建/修改映射规则（对象映射、字段回填）     |
| `global-variable` | `sharedev-global-variable` | 创建/修改租户级全局变量（公式/表单引用的常量） |
| `currency`        | `sharedev-currency`        | 创建/修改租户级币种与汇率配置          |
| `template-print`  | `sharedev-template-print`  | 创建/修改打印模板（业务对象打印输出：HTML/Word/Excel、纸张、方向、页眉页脚、水印） |
| `template-email`  | `sharedev-template-email`  | 创建/修改邮件模板（业务对象发邮件模板：主题、正文、附件、审批绑定） |
| `tag`             | `sharedev-tag`             | 创建/修改标签分组与标签（租户级配置）      |
| `object-import`   | `sharedev-object-import`   | 配置对象导入规则（导入函数/管控导入方式/唯一性识别） |
| `object-extension` | `sharedev-object-extension` | 配置对象业务扩展（扩展页签挂载 APL 函数/Export 扩展） |
| `main-navigation` | `sharedev-main-navigation` | 查询/创建/更新租户 Web/App 主导航（Template M） |

### APL 后端技能

| 模板短名称             | Skill 工具调用名称               | 用途          |
| ----------------- | -------------------------- | ----------- |
| `apl-init`        | `sharedev-apl-init`        | APL 开发环境初始化 |
| `apl-implement`   | `sharedev-apl-implement`   | APL 代码实现    |
| `apl-code-review` | `sharedev-apl-code-review` | APL 代码审查    |

### PWC 前端技能

| 模板短名称                | Skill 工具调用名称                      | 用途                                   |
| -------------------- | --------------------------------- | ------------------------------------ |
| `implement`          | `uidev-execute`          | 逐任务实施 PWC 计划（含 pwc create/pull 资源同步） |
| `review-code`        | `uidev-cr`        | PWC 代码审查                             |
| `finish-development` | `uidev-finish` | 验证测试、完成发布                            |

### Flow 定义技能

编排器走 Template F 时必须先加载 `sharedev-flow-def`，再按业务类型加载对应 flow-skill。**Skill 工具调用名称以各技能 YAML** **`name`** **为准**，不要用目录名硬推。审批流、OneFlow 的目录名带 `-def` 后缀，但 YAML `name` 不带。

| 模板短名称          | Skill 工具调用名称            | 用途                                                                                        |
| -------------- | ----------------------- | ----------------------------------------------------------------------------------------- |
| `flow-def`     | `sharedev-flow-def`     | 审批流 / BPM / 工作流 / 阶段推进器公用数据结构规范（所有 Flow 技能前置；仅预读，不生成文件）                                   |
| `approval`     | `sharedev-approval`     | 创建/修改审批流程定义。目录为 `sharedev-approval-def`，**禁止**调用 `sharedev-approval-def`                  |
| `bpm-def`      | `sharedev-bpm-def`      | 创建/修改 BPM 业务流程定义                                                                          |
| `stage-def`    | `sharedev-stage-def`    | 创建/修改阶段推进器定义                                                                              |
| `workflow-def` | `sharedev-workflow-def` | 创建/修改工作流定义                                                                                |
| `oneflow`      | `sharedev-oneflow`      | 创建/修改 OneFlow 流程草案与 definition。目录为 `sharedev-oneflow-def`，**禁止**调用 `sharedev-oneflow-def` |

> 运行时技能（`sharedev-approval-runtime` / `sharedev-bpm-runtime` / `sharedev-stage-runtime` / `sharedev-flow-runtime`）不在编排器 Template F 链内，本表不收录。

### 运维类技能

| 模板短名称        | Skill 工具调用名称           | 用途                                                                                          |
| ------------ | ---------------------- | ------------------------------------------------------------------------------------------- |
| `erpdss-ops` | `sharedev-erpdss-ops` | ERP Sync Data 咨询与运维排障（只读运维类，Template L；不创建/不修改集成流，默认不部署；写操作必须另单列并获授权） |

### 角色与权限管理技能

| 模板短名称 | Skill 工具调用名称 | 用途 |
| --- | --- | --- |
| `role-management` | `sharedev-role-management` | 查询角色与人员关系，或通过 XML 快照给角色新增/移除人员（Template N-1；**不支持**创建/编辑/删除角色定义与权限项） |
| `data-auth` | `sharedev-data-auth` | 基础数据权限、临时数据权限、36 个操作中心数据权限操作（Template N-2） |

> ⚠️ 角色管理**不支持角色定义类变更**（新建/改名/删除角色、增删改权限项、整体替换人员全部角色）。此类需求必须先在 **CRM 管理后台**完成，再回到本链给角色加人。

### 可选链技能（opt-in，必须先过确认闸）

| 模板短名称 | Skill 工具调用名称 | 用途 |
|-----------|-------------------|------|
| `mock-data`（Template G） | `sharedev-mock-data` | 样例数据生成与清理；**编排器不得自动注入**，仅在 G1 确认闸获用户本轮明确同意后调度；详见「Template G: 样例数据可选链」 |

### 使用方式

在对应的 Phase Gate 通过后，编排器**立即**使用 `Skill` 工具加载技能：

```
Skill 工具调用: { name: "<技能名称>" }
```

**重要：** 只描述技能名称，**不要**在 Skill 工具调用中描述参数或上下文——技能自身的 SKILL.md 会展开完整的执行指令。

***

***

## 模板链文档要求速查

| 模板                  | PRD | Arch | Plan | Review |
| ------------------- | --- | ---- | ---- | ------ |
| A (PWC)             | ✅   | ✅    | ✅    | ✅      |
| B (APL)             | ✅   | ✅    | ✅    | ✅      |
| C (Config L2+)      | ✅   | —    | ✅    | —      |
| C (Config L1)       | ❌   | —    | ❌    | —      |
| D (混合)              | ✅   | ✅    | ✅    | ✅      |
| E (全栈)              | ✅   | ✅    | ✅    | ✅      |
| F (Flow L1-F)       | ❌   | ❌    | ❌    | ❌      |
| F (Flow L2-F+)      | ✅   | ✅    | ✅    | ❌      |
| H (PaaS 配置 L1)      | ❌   | —    | ❌    | —      |
| H (PaaS 配置 L2+)     | ✅   | ✅    | ✅    | —      |
| I (自建应用/菜单 L1)      | ❌   | —    | ❌    | —      |
| I (自建应用/菜单 L2+)     | ✅   | ✅    | ✅    | —      |
| J (ERP-DSS 连接器 L1)  | ❌   | —    | ❌    | —      |
| J (ERP-DSS 连接器 L2+) | ✅   | ✅    | ✅    | —      |
| K (云星空集成流 L1)      | ❌   | —    | ❌    | —      |
| K (云星空集成流 L2+)     | ✅   | ✅    | ✅    | —      |
| L (ERP Sync Data 运维) | ❌   | ❌    | ❌    | ❌      |
| M (主导航配置 L1)         | ❌   | —    | ❌    | —      |
| M (主导航配置 L2+)        | ✅   | ✅    | ✅    | —      |
| N (角色管理 只读)          | ❌   | —    | ❌    | —      |
| N (角色管理 写入 L1)        | ❌   | —    | ✅    | —      |
| N (角色管理 写入 L2+)       | ✅   | ✅    | ✅    | —      |

**红线：** 即使是最简单的 APL 函数，也必须产出 PRD 和 Plan。跳过文档导致返工的代价远超写文档的时间。

***


***

## 典型需求 → 模板映射

编排器在分析用户需求后，按此表判定模板：

| 需求                                    | 模板                                                                  |
| ------------------------------------- | ------------------------------------------------------------------- |
| "在客户新建页面加个校验和搜索"                      | Template D                                                          |
| "写一个批量更新客户状态的 APL 函数"                 | Template B                                                          |
| "给客户对象加一个来源渠道下拉字段"                    | Template C                                                          |
| "给客户对象新建一个业务类型并分配给销售角色"                  | Template C（L1，`sharedev-record-type`）                            |
| "给客户对象加一条查重规则，名称完全相同就提示重复"            | Template C（L1，`sharedev-duplicate-rule` / NEW 精确匹配） |
| "根据客户等级动态显示信用额度"                      | Template C                                                          |
| "做个全栈客户表单插件（校验+搜索+布局+动态显示）"           | Template E                                                          |
| "调整客户详情页布局"                           | Template C (L1)                                                     |
| "创建一条客户审批流程，部门主管→总监"                  | Template F (L1-F 轻量)                                                |
| "审批流需求文档：五级审批 + 分支 + 会签 + 超时 + 通知"    | Template F (L2-F 标准)                                                |
| "配置客户对象的阶段推进器，线索→意向→成单"               | Template F (L1-F 轻量)                                                |
| "做一个 BPM 业务流程：提交→编辑→审批→完成"            | Template F (L2-F 标准)                                                |
| "配置一个定时工作流，每天清理过期数据"                  | Template F (L1-F 轻量)                                                |
| "做一个 OneFlow 自动处理流程，基于条件分流"           | Template F (L2-F 标准，OneFlow)                                        |
| "新建自定义对象 + 审批流 + 详情页插件"               | Template E + Template F 并行                                          |
| "给客户对象添加一个「标记完成」自定义按钮"                | Template C（Button 配置）                                               |
| "线索转客户时自动带出姓名电话等字段"                   | Template C（Mapping Rule）                                            |
| "报价单转订单时同步产品和金额"                      | Template C（Mapping Rule，含从对象）                                       |
| "点击按钮把当前单据字段填入新对象"                    | Template C（Mapping Rule）                                            |
| "创建一个企业官网地址全局变量给表单引用"                 | Template C（Global Variable）                                         |
| "新建7种类型的全局变量覆盖所有场景"                   | Template C（Global Variable）                                         |
| "给销售合同做横向A4+水印的打印模板"                   | Template C（Print Template）                                          |
| "把X打印模板改成横向/A3/去水印/输出PDF"               | Template C（Print Template）                                          |
| "新建一个客户意见处理通知邮件模板"                    | Template C（Email Template）                                          |
| "造50条客户舆情样例数据来验证布局和场景"                | Template C 正常编排 + Template G（G1 确认闸通过后才加载 mock-data）              |
| "清理上次造的 mock 数据"                          | Template G（用户直接指令；G1 可与需求确认合并，purge 仍需 Phase H 单独授权）           |
| "新建一个 PaaS 平台应用，研发部可用"                | Template H（sharedev-paas-app）                                       |
| "给 PaaS 应用创建 Web 视图，挂问候卡片和企业库菜单"      | Template H（sharedev-paas-app-view，Web）                              |
| "把已部署的 PWC 插件挂到应用视图工具栏"               | Template H（视图工具栏候选=PWC 插件）                                          |
| "给应用补移动视图，底部导航加待办入口"                  | Template H（sharedev-paas-app-view，移动）                               |
| "新建一个企业自建应用，测试部门可用"                   | Template I（sharedev-custom-app）                                     |
| "给自建应用加一个自定义菜单，指向客户反馈页面"              | Template I（sharedev-custom-menu，可选结合 PWC→custom-page 挂载链）           |
| "把已部署的 PWC 横幅组件挂到自定义页面，再加菜单入口"        | Template I（PWC deploy → sharedev-custom-page 挂载 → custom-menu 指向页面） |
| "修改自建应用名称/图标/管理员"                     | Template I（sharedev-custom-app update）                              |
| "把自定义菜单改名或改适用范围"                      | Template I（sharedev-custom-menu update，仅 name/scopeList）            |
| "按这份 ERP 接口文档建设连接对象和 APL"             | Template J（sharedev-erpdss-std-connector；来自文件至少 L2）                 |
| "给测试集成连接器加料品/订单查询接口"                  | Template J（阶段0 选定 dcId 后导入对象并 bind-apl）                             |
| "给 ERP-DSS 自定义连接器绑定 queryMasterBatch" | Template J（不要改走 Template B）                                         |
| "根据 API.md 创建 ERP 连接对象和字段"            | Template J（禁止走 Template C CRM 对象）                                   |
| "按这份同步对象梳理 Excel 配云星空集成流"             | Template K（sharedev-erpdss-k3cloud；来自 Excel 至少 L2）                  |
| "金蝶云星空 K3 和 CRM 主从对象同步"               | Template K（ERP Sync Data V1 固定节点模型；不要改走 Template J）                 |
| "更新已启用的云星空集成流字段映射"                    | Template K（须 `--allow-enabled-update`；禁止走 Template C 映射规则）          |
| "把物料/客户从 K3Cloud 同步到纷享销客"             | Template K（禁止走 Template J 自定义连接器或 Template B）                       |
| "ERP Sync Data 怎么配字段映射"                 | Template L（咨询型：只查知识库，不进日志排查）                                       |
| "这个 traceId 同步失败了是什么意思"                 | Template L（traceId 直接日志链路；不要改走 Template K/J）                         |
| "这个数据 ID / 单据号没同步过来"                   | Template L（数据 ID 优先或名称收敛 ployDetailId；空结果 ≠ 未同步）                    |
| "查一下同步运行记录/中间表/全链路"                    | Template L（只读排障；禁止创建或修改集成流）                                          |
| "新建一个 Web 主导航，左侧放 CRM 和测试工作台"          | Template M（sharedev-main-navigation，Web）                            |
| "把 App 底部菜单改成 客户/待办/我的，默认首页放客户"       | Template M（sharedev-main-navigation，App）                            |
| "修改既有主导航的适用人员和菜单顺序"                   | Template M（main-navigation update：先 list 唯一定位 + pull 读全量基线）      |
| "查一下租户现在有哪些 Web/App 主导航"                | Template M（只读 list，不进入写入）                                          |
| "把张三加到销售角色 / 从某角色移除某人"                 | Template N-1（角色管理写入：快照流程 prepare→edit→review→apply→refresh）    |
| "查一下某角色下有哪些人 / 某人有哪些角色"                 | Template N-1（只读直通，不生成快照、不进入部署确认）                                 |
| "新建一个自定义角色再给它配人"                      | ⛔ 新建角色**不在 Template N-1 范围**（需 CRM 管理后台创建）；仅"给角色加人"走 Template N-1 |
| "把客户对象设为私有 / 改成公开只读"                   | Template N-2（数据权限；`PermissionType` 1 私有 / 2 只读 / 3 读写，只说"公开"要追问） |
| "配一条字段共享规则 / 批量回收临时权限"                | Template N-2（数据权限 L2：需 PRD + Plan，写入不可逆需单独确认）                     |


