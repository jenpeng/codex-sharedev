# 编排红线汇总（sharedev-auto 完整清单）

> 按领域分组的完整红线清单。SKILL.md 「红线（绝不触犯）」只保留最高频通用项，完整版以本文档为准。

SKILL.md 只保留高频通用红线，以下为完整清单，按领域分组。

### 启动与流程

- 跳过阻塞级检查直接进入需求分析
- 命中 `<exam|op:xxxx>` 且 CLI 可用时故意跳过 `sharedev trace -m exam`（命令失败除外，失败不阻断）
- 跳过需求分类直接实现；用户确认前自动进入执行模式
- 在用户确认部署前执行任何 push/deploy 命令
- 部署失败后自行猜测修改并反复重试，不记录原始错误、不回查技能文档

### APL / PWC / 对象

- 用 `@codeName` 注释修改 APL 服务端名称
- 手动创建 PWC/APL/Layout 文件（不用 CLI create）
- 自定义对象配置参考预置对象（如 ContactObj）的结构
- PWC 使用 `document.querySelector` 全局选择器
- Flow 部署前未获用户确认
- Plan 包含代码块/复选框 — 调用 `uidev-plan` 后未使用 Mode 2、未通过 7 项验证即提供审查

### 样例数据（Template G）

- 未经样例数据确认闸就调度 `sharedev-mock-data` 造数或清理——会话先例、既有 mock 产物、已部署 Mock 函数均不视为授权；纯配置/开发链不得为"顺便验证"自行写入样例数据

### ERP-DSS 连接器（Template J）

- 将 ERP-DSS 连接器需求改走 Template B（sharedev-apl-implement）或 Template C（CRM 对象）
- 未给 dcId 时猜测连接器、默认第一条，或猜测 ERP host / 账号
- 对已存在的 ERP-DSS APL 删文件重建（必须 pull 再定向改源码；平台无 apl update/delete）

### 云星空集成流（Template K）

- 将云星空/K3/ERP Sync Data V1 集成流需求改走 Template J（自定义连接器）、Template B 或 Template C
- 无 Excel（「同步对象梳理」和对象 Sheet）时猜测对象对；未授权就传 `--execute`；从模板注入 API Name / 选项 value；持久化 Cookie/Token；`UNCERTAIN` 创建直接重试

### ERP Sync Data 运维（Template L）

- 将 ERP Sync Data 使用咨询或同步异常排查改走 Template J（自定义连接器）、Template K（创建/修改集成流）、Template B 或 Template C
- 因出现“同步”一词就进运行日志；咨询型问题索要企业/时间/数据 ID
- 把 `traceId` 当 `logId`；空结果断言“未同步”；`dataName` 独立调映射或传给全链路；`query-temp-data` 只传 `dcId+idOrNum` 省略对象
- 排障时调用 `fx-ops`、SQL、数据库、日志平台、Pod、浏览器 Cookie、内部 HTTP，或伪造知识库链接/输出 Token/Cookie
- 未授权执行重试/刷新临时数据/删中间表/改流或连接器；在 Ops 链直接执行字段字典刷新（应转交 Template K `--refresh-k3-fields`）

### 主导航（Template M）

- 将主导航配置需求改走 Template C（CRM 对象）/Template H（PaaS 应用视图）/Template I（企业自建应用与自定义菜单）
- 只查询主导航（list）时执行任何写入；或未展示业务摘要 + 目标 XML + 命令就执行 `sharedev interface-dev *-navigation push`
- 用 Skill 直接创建、拼接、覆盖或字符串修改 `tenant-config/` 下导航 XML（必须由 CLI 独占本地 XML 写入与远端同步）
- Web 主导航写 `DataID=all/DataType=0` 表示全集团（必须使用真实部门候选）；导航名称超 20 字或可见应用超 8 个
- 用局部 JSON 覆盖已有主导航的完整配置；或在 `LEGACY` 模式未经二次确认迁移冲突人员
- 向客户暴露导航内部 ID、`DataType`、原始 JSON、Wiki 缺口或接口合同争议，或让客户自行查找应用/菜单 ID

### 角色管理（Template N-1）

- 用 `sharedev-role-management` 尝试**新建/编辑/删除角色定义**或增删改权限项（必须停止并说明需在 CRM 管理后台创建，不得改走其他模板或直连 HTTP）
- 角色写入跳过 XML 快照流程直接对写 Action 加 `--yes`；或用 `queryUserAllRoles` 替代 `org-dev user query` 作为员工有效性证明
- 角色移除命中任一人员 `defaultRole` 时强行执行（应整批停止，属产品保护）；或在 `tenant-config/roles/` 生成时间戳副本 / `latest`
- 角色写 Action 返回 `OK` 即判定成功（管理角色必须 2s×3 轮询复查）；或对 `429/500/超时`直接重试写入、自动回滚

### 数据权限（Template N-2）

- 基础权限修改前不 `pull --all` 就直接 `update`；或凭空编造 content JSON（必须读已有配置，只改 `PermissionType`）
- 用户只说「公开」不追问就猜成公开只读或公开读写（`PermissionType` 2 = 只读 / 3 = 读写）
- 未经单独确认就执行 `push` 或 `data-temporary-rights-batch-delete`（两者不可逆）
- 把 `data-privilege-basic-reset` 当单对象操作（它作用于当前企业**全部对象**）
- 让用户填写或指定 `tenantId` / 企业 ID（只能由操作中心注入当前企业）
- 字段共享 `create` 的 `--rules` 用小写或非法 `operate`（`IS`/`ISN`/`IN`/`NIN` 必须大写，否则 HTTP 500 或 320002500），或改用错的键名 `field`/`operator`
- 用 N-2 修改角色定义或角色成员（属 N-1，两者不互相改走）；把数据权限需求改走 Template C（配可见范围 ≠ 配对象元数据）

