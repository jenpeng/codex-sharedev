# 配置类技能链模板（H / I / M）

> Template H（PaaS 应用与应用视图）、Template I（企业自建应用与自定义菜单）、Template M（Web/App 主导航）。
>
> 三条均为**独立配置链**，不插入 CRM `Object → … → PWC` 顺序，也不互相改走。PWC 仅作为挂载候选来源之一，**不是**本组链的绑定依赖。

***

## Template H: PaaS 应用与应用视图（配置类）

PaaS 应用与应用视图属**配置类技能链**，独立于 Object→APL→PWC 链，不与 PWC 开发链耦合。PWC 组件/插件仅作为视图**挂载候选来源之一**（页面组件候选 `custom_comp`、工具栏候选插件如 `paasapp_plugin`），经视图 options 候选 + `SUPPORTED_WEB_COMPONENT_TYPES`/`SUPPORTED_MOBILE_COMPONENT_TYPES` 交集门禁后方可实例化。

### L1 链（轻量配置）

```
sharedev-paas-app → sharedev-paas-app-view → (推送授权)
```

| 阶段 | Skills 工具调用                     | Phase Gate                                                                           | 部署模式      |
| -- | ------------------------------- | ------------------------------------------------------------------------------------ | --------- |
| 1  | `Skill: sharedev-paas-app`      | list 唯一定位；无则 create（scope 必填非空，经 sharedev-scope-resolver）                            | 仅本地 XML   |
| 2  | `Skill: sharedev-paas-app-view` | list 查重 → 候选查询（菜单/页面组件/工具栏/图标）→ 用户确认名称/菜单/页面组件/范围 → manifest → builder 生成请求 → create | 仅本地 XML   |
| 3  | 🔴 **视图创建确认**                   | 展示目标 XML 与推送命令                                                                       | 本地 create |
| 4  | 🔴 **推送授权（应用与应用视图分别授权）**        | 推送前展示清单与命令                                                                           | push      |

### L2 链（文档型配置）

```
write-prd-spec → write-arch → write-plans → sharedev-paas-app → sharedev-paas-app-view → (推送授权)
```

### 红线与要点

- 应用与应用视图 XML 只能由 CLI 写入；禁止手工创建、覆盖或字符串修改 `tenant-config/paas-apps/*.paas-app.xml`、`tenant-config/paas-app-views/**/*.paas-app-view-*.xml`。

- 应用 push 与应用视图 push 是两个独立远端写入口，各自需单独授权。

- 视图 Web create 必须经 bundled builder（`scripts/build-web-create-request.mjs`）生成最终请求；manifest 仅写业务选择，禁止手工拼接最终 JSON。

- 视图范围用 `{dataId, dataType}`：成员=1、部门=2、内部角色=4；范围经 `sharedev-scope-resolver` 解析，禁止手填 ID。

- **支持挂载已部署的 PWC 组件/插件**作为页面/工具栏候选；PWC 只是候选来源之一，**不是**本链的绑定依赖。

- 企业自建应用（appType=1）的视图不在 Template H 支持范围，遇到即停止，不套用 PaaS 视图接口。

### 关键命令

| 操作          | 命令                                                                                                                                  |
| ----------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| 应用 list     | `cd <enterpriseRoot> && sharedev app-dev paas-app list --json`                                                                      |
| 应用 create   | 经 adapter：`bash <skill-dir>/scripts/invoke-paas-app-write.sh create --local-key <k> --content-file <tmp.json>`（localKey 仅字母/数字/下划线） |
| 应用 push     | `cd <enterpriseRoot> && sharedev app-dev paas-app push --appId local-<k>`（本地未推送时用 `local-<k>`；推送后改用远端 `appId`）                      |
| Web 视图 push | `cd <enterpriseRoot> && sharedev app-dev paas-app app-view-web-push --templateId local-<k>`（推送后改用远端 `templateId`）                   |
| 移动视图 push   | `cd <enterpriseRoot> && sharedev app-dev paas-app app-view-mobile-push --templateId <t>`                                            |

***


***

## Template I: 企业自建应用与自定义菜单（配置类）

企业自建应用（`sharedev-custom-app`，appType=1）与自定义菜单（`sharedev-custom-menu`）为**独立配置类技能链**，与 Object→APL→PWC 链互不依赖；同时**支持结合 PWC 挂载**——PWC 组件/插件经 `sharedev-custom-page`（或其组件方案技能）挂载到 Web/移动自定义页面布局后，由 `sharedev-custom-menu` 把菜单指向该页面（`apiName` 取自正式候选），`sharedev-custom-app` 承载应用壳。挂载动作发生在**页面布局层**（custom\_comp 平铺、无 props 嵌套）；菜单/应用本身不直接写 PWC 字段，PWC 是可选的挂载来源而非本链的绑定依赖。

### L1 链（轻量配置）

```
sharedev-custom-app → sharedev-custom-menu → (推送授权)
```

| 阶段 | Skills 工具调用                   | Phase Gate                                                                                 | 部署模式      |
| -- | ----------------------------- | ------------------------------------------------------------------------------------------ | --------- |
| 1  | `Skill: sharedev-custom-app`  | list 唯一定位；无则 create（appName 2-10 字符、appDesc、至少一个登录地址）                                      | 仅本地 XML   |
| 2  | `Skill: sharedev-custom-menu` | list 对 name/menuApiName **双重查重** → 候选查询（CRM 对象/Web 页面/App 页面）→ 用户确认名称/类型/目标/终端/范围 → create | 仅本地 XML   |
| 3  | 🔴 **菜单创建确认**                 | 展示目标 XML 与推送命令                                                                             | 本地 create |
| 4  | 🔴 **推送授权（应用与菜单分别授权）**        | 推送前展示清单与命令                                                                                 | push      |

### L2 链（文档型配置）

```
write-prd-spec → write-arch → write-plans → sharedev-custom-app → sharedev-custom-menu → (推送授权)
```

### 结合 PWC 挂载（可选分支）

PWC 组件/插件经 PWC 链（Template A）创建并部署后，在自定义页面层完成挂载，再由本链菜单指向页面：

```
[PWC 链] pwc create → deploy（取得 custom_comp_url）
→ sharedev-custom-page：新建/编辑 Web 或移动自定义页面，custom_comp 平铺挂载（无 props 嵌套，multiset 一致）
→ sharedev-custom-menu：菜单指向该页面（menuType=4 / apiName=页面权威候选值）
→ sharedev-custom-app：承载应用壳（可选）
```

### 红线与要点

- 应用与菜单 XML 只能由 CLI 写入；禁止手工创建、覆盖或字符串修改 `tenant-config/custom-apps/*.custom-app.xml`、`tenant-config/custom-menus/*.custom-menu.xml`。

- 应用 push 与菜单 push 是两个独立远端写入口，各自需单独授权。

- 菜单 create 前必须对**显示名 name 与 menuApiName 双重精确查重**；只查 menuApiName 而忽略 name 会导致服务端按名称查重拒绝（实战已验证）。

- 菜单 update 只允许修改 `name` 和/或非空 `scopeList`；`menuType/apiName/objectApiName/supportClients/applyType` 等目标与类型字段**不可变**，不得通过 update 修改菜单指向目标。

- 菜单目标 `apiName` 必须来自正式候选（Web：`custom-menu page-options`；App：`custom-page list --platform mobile`），页面推送到远端后以服务端权威值为准（post-pull 后 apiName 可能被规范化）。

- 应用 create 字段：`appName`（2-10 字符）、`appDesc`（必填）、`appLoginUrl/webLoginUrl` 至少一个非空；update 只允许 `appName/appDesc/appLogo/appAdmins`。

- 自定义页面承载 PWC 时，`custom_comp` 必须为平铺结构（无 `props` 包裹层），`custom_comp_url` 来自部署候选正式值，`custom_comp_api_name/cmptId` 为组件 apiName；引用 multiset 必须一致（无孤儿/悬空/重复）。

- 企业自建应用视图不在本链支持范围；数据驾驶舱菜单（menuType=9）与 H5/小程序（6/20）当前无正式候选，遇到即停止。

### 关键命令

| 操作               | 命令                                                                                                                                    | <br />                | <br />                                                                                                                                  |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------- | --------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| 应用 list          | `cd <enterpriseRoot> && sharedev app-dev custom-app list --json`                                                                      | <br />                | <br />                                                                                                                                  |
| 应用 create        | 经 adapter：`bash <skill-dir>/scripts/invoke-custom-app-write.sh create --local-key <k> --content-file <tmp.json>`（localKey 仅字母/数字/下划线） | <br />                | <br />                                                                                                                                  |
| 应用 push          | `cd <enterpriseRoot> && sharedev app-dev custom-app push --appId local-<k>`（推送后改远端 `appId`）                                           | <br />                | <br />                                                                                                                                  |
| 菜单 list          | `cd <enterpriseRoot> && sharedev interface-dev custom-menu list --pageNum 1 --pageSize 50`                                            | <br />                | <br />                                                                                                                                  |
| 菜单页面候选           | `cd <enterpriseRoot> && sharedev interface-dev custom-menu page-options`                                                              | <br />                | <br />                                                                                                                                  |
| 菜单 create/update | `cd <enterpriseRoot> && sharedev interface-dev custom-menu create --menuApiName <m> --content '<json>'`；update 同参数（仅 name/scopeList）  | <br />                | <br />                                                                                                                                  |
| 菜单 push          | `cd <enterpriseRoot> && sharedev interface-dev custom-menu push --menuApiName <menuApiName>`                                          | <br />                | <br />                                                                                                                                  |
| 自定义页面（承载 PWC）    | \`cd <enterpriseRoot> && sharedev interface-dev custom-page create                                                                    | update --platform web | mobile ... --data '<json>'`；push 用 `       custom-page push --platform <p> --id <id>`；组件方案由 `       sharedev-custom-page-component\` 提供 |

***


***

## Template M: 主导航配置（配置类）

`sharedev-main-navigation` 是**租户主导航配置技能**：查询、创建或更新纷享销客的 **Web 端主导航**（页面左侧/顶部应用导航栏）与 **App 移动端主导航**（底部菜单栏）。适用于配置导航名称、菜单/应用顺序、默认首页、适用人员与展示设置的场景。本链是**独立配置链**，与 Object→PWC、APL、PaaS 应用视图互不依赖。**不要**改走 Template C（CRM 对象配置）、Template H（PaaS 应用视图）或 Template I（企业自建应用/自定义菜单）——四者虽同含“应用/菜单/导航”字样，但层级不同：主导航是**租户最外层应用入口**，PaaS 应用视图是**应用内部页面编排**，自定义菜单是**自建应用的菜单入口**。

编排器职责：分类 → 需求确认 → 加载 `Skill: sharedev-main-navigation` → 技能内部 HARD-GATE（先读对应 schema、创建前 list 查重、更新前 pull 读全量基线）→ **本地 XML 生成后读回校验** → **部署确认**后才执行 `push`。

| 维度   | Web 主导航                            | App 主导航                                        |
| ---- | --------------------------------- | ---------------------------------------------- |
| 必填   | 名称（1-20 字）、应用 1-8 个及顺序、适用范围       | 名称（租户内不重名）、底部菜单 ≥1 项及顺序                       |
| 适用范围 | 必须明确；全集团须查真实部门，禁止 `DataID=all/DataType=0` | 可默认所有员工（`scope.mode=ALL`）                      |
| 专属设置 | `navMode`、`canCustom`、`canCustomNavMode`、`showAppName`、`showMoreAppEntry`、顶部小工具、优先级 0-9 | 租户模式 `LEGACY`/`PRIORITY`、默认首页、优先级              |

### L1 链（轻量配置）

```
sharedev-main-navigation → (list 查重/候选 → create·pull 本地 XML → 读回校验 → 部署授权 → push → 回读复核)
```

| 阶段 | Skills 工具调用                     | Phase Gate                                                                                                                     | 产物     |
| -- | ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ | ------ |
| 0  | `Skill: sharedev-main-navigation` | 先读对应 schema（Web / Mobile），不得混用字段；只查询时不得写入                                                                                         | schema 结论 |
| 1  | 同上                              | 创建前 `list` 查重并整理候选；更新前 `list` 唯一定位后 `pull` 读完整基线。客户只描述业务结果，不索要 `apiName`/`appId`/`DataType`/JSON                                | 候选与基线  |
| 2  | 同上                              | 适用范围统一调用 `sharedev-scope-resolver`（Web Create 合同 `allowAll=false`、`required=true`；App Create `defaultPolicy=all`）              | 范围解析结果 |
| 3  | 同上                              | `create`/`update` 只写本地 XML；随后读回 XML 校验 content 与 `status`（`new`/`modified`）                                                      | 本地 XML |
| 4  | 同上                              | **部署确认**：展示业务摘要 + 目标 XML + 命令，获明确授权后 `push`；push 后读回 XML 并再次 `list` 复核                                                            | 远端主导航  |

### L2 链（文档型）

```
write-prd-spec → write-arch → write-plans → sharedev-main-navigation → 部署授权 → push → 回读复核
```

### 红线与要点

- 主导航需求不改走 Template C/H/I。PaaS 应用视图走 H，企业自建应用/自定义菜单走 I。

- 只查询不得触发任何写入；`push` 是唯一远端写入，必须显式授权，push 后须“读回 XML + 再次 list”复核。

- `create`/`update` 只写本地 XML；**禁止 Skill 创建、拼接、覆盖或字符串修改** `tenant-config/` 下导航 XML，CLI 独占 XML 写入与远端同步。

- 更新时保留未修改字段与未知字段，禁止用局部 JSON 覆盖已有导航的完整配置。

- 名称 ≤20 字（Web）、可见应用 ≤8 个；未确认不得创建空导航或执行任何写入。

- Web 全集团必须使用真实部门候选，禁止写 `DataID=all/DataType=0`；App 按合同允许省略 scope 或使用 `scope.mode=ALL`。

- `LEGACY` 模式范围冲突默认返回 409；仅用户明确同意迁移时，才用最新基线 + `REPLACE_EXISTING` 重写。

- 不向客户暴露内部 ID、`DataType`、原始 JSON、Wiki 缺口或接口合同争议。

- 动态候选不可用时只阻断依赖该候选的变更，不得猜测内部 ID、枚举或资源路径。

### 关键命令

| 操作       | 命令                                                                                                                                |
| -------- | --------------------------------------------------------------------------------------------------------------------------------- |
| Web 查询   | `cd <enterpriseRoot> && sharedev interface-dev web-navigation list`                                                                |
| Web 创建   | `cd <enterpriseRoot> && sharedev interface-dev web-navigation create --apiName <apiName> --content <JSON>`                          |
| Web 更新   | `cd <enterpriseRoot> && sharedev interface-dev web-navigation update --apiName <apiName> --content <JSON>`                          |
| Web 拉取   | `cd <enterpriseRoot> && sharedev interface-dev web-navigation pull --apiNames <apiName>`                                            |
| Web 推送   | `cd <enterpriseRoot> && sharedev interface-dev web-navigation push --apiName <apiName>`                                            |
| App 查询   | `cd <enterpriseRoot> && sharedev interface-dev mobile-navigation list [--nameKeyword <名称>]`                                          |
| App 候选   | `cd <enterpriseRoot> && sharedev interface-dev mobile-navigation capabilities` / `menu-options`（仅客户明确要自定义图标时才 `icon-list`）      |
| App 创建   | `cd <enterpriseRoot> && sharedev interface-dev mobile-navigation create --localkey <key> --content <JSON>`                          |
| App 更新   | `cd <enterpriseRoot> && sharedev interface-dev mobile-navigation update --id <id> --content <JSON>`                                 |
| App 拉取   | `cd <enterpriseRoot> && sharedev interface-dev mobile-navigation pull --nameKeyword <名称>`                                            |
| App 推送   | `cd <enterpriseRoot> && sharedev interface-dev mobile-navigation push --id <id>`                                                    |

> 📎 本地 XML 路径：Web `tenant-config/web-navigations/<apiName>.web-navigation.xml`；App `tenant-config/mobile-navigations/<id>.mobile-navigation.xml`。App 无 detail 接口，更新基线取自 list 返回的完整 `content`。

***

