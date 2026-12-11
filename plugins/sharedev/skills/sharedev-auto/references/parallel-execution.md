# 多子代理并行执行

> 当 plan.md 调度表中存在 ≥2 个**互不依赖**的任务时，编排器使用 `Task` 工具在单次 assistant 消息中同时启动多个子代理并行执行。
> 
> **子代理指令模板详情见 `references/sub-agent-template.md`。**

---

## 触发条件

读取 plan.md 的任务调度表，识别其中 `依赖` 列为 `—`（无依赖）且互不冲突的任务组。

## 依赖判断规则

| 条件 | 判定 | 说明 |
|------|------|------|
| 任务操作不同对象（如对象 A 配置 vs 对象 B 配置） | ✅ 可并行 | tenant-config 目录隔离 |
| 任务操作不同代码目录（APL `package/` vs PWC `pwc/` vs 配置 `tenant-config/`） | ✅ 可并行 | 文件系统隔离 |
| 任务操作同一对象的不同子资源（option-set → field → layout → scene → layout-rule） | ❌ 不可并行 | field 引用通用选项集时必须先有 option-set，layout 依赖 field 先存在，scene 依赖对象和显示/筛选字段，layout-rule 依赖 layout 先存在 |
| 任务操作同一代码文件的先后阶段（实现 → 审查 → 发布） | ❌ 不可并行 | 审查依赖实现完成，发布依赖审查通过 |
| 任务操作同一目录的不同文件（如两个 APL 函数互不调用） | ✅ 可并行 | 文件独立，无代码依赖 |

## 并行策略

编排器在单次 assistant 消息中发送多个 `Task` 工具调用：

```
编排器消息:
  ├── Task(description="配置客户对象", subagent_type="general_purpose_task", query="...")
  ├── Task(description="实现 APL 函数", subagent_type="general_purpose_task", query="...")
  └── Task(description="实现 PWC 插件", subagent_type="general_purpose_task", query="...")
```

所有子代理并行启动，各自独立执行后返回结果。

## 🔴 派发前置门控（强制执行）

**在派发任何子代理之前，编排器必须完成以下 3 项检查，有一条不通过即阻断派发：**

### 门控 1：验证 plan.md 的「📖 前置阅读」列存在

读取 plan.md 任务调度表表头行，检查 `📖 前置阅读` 列是否存在。
- ✅ 存在 → 继续
- ❌ 不存在 → **阻断派发**。必须先对 plan.md 执行后处理（见 SKILL.md § Plan.md 后处理门控），完成后重新验证

### 门控 2：验证每行「📖 前置阅读」列非空

遍历任务调度表每一行，检查 `📖 前置阅读` 列内容非空。
- ✅ 全部非空 → 继续
- ❌ 存在空值 → **阻断派发**。运行 `python3 <skill-dir>/scripts/build_subagent_query.py --plan <plan.md> --list` 定位空行，再用 `--task <N>` 按唯一真源 `scripts/skill-reading-map.json` 自动补全，完成后重新验证

### 门控 3：子代理指令包含强制执行前阅读声明

检查每个子代理的 query 指令中是否包含以下强制性语句：

> 🔴 **执行前必须先通过 Read 工具读取以下文档，逐文件读完后再开始任何代码/配置操作：**

若缺少此声明，**阻断派发**。用 `python3 <skill-dir>/scripts/build_subagent_query.py --plan <plan.md> --task <N> --prd <prd路径>` 直接生成合规指令（格式与 `references/sub-agent-template.md` 一致），不要手工拼装。

---

## 跨模板并行场景

| 模板 | 并行任务 | 说明 |
|------|---------|------|
| Template C | 多个对象的配置链 | 例如对象 A 的 object→option-set→field→layout→scene 与对象 B 的 object→field→layout→scene→layout-rule→validation-rule 同时执行；同一字段引用的 option-set 与 field 不并行，同一对象的 scene 与 layout/layout-rule 不并行 |
| Template D | APL 实现 ∥ PWC 实现 | APL 代码与 PWC 插件互不依赖 |
| Template E | 对象配置 ∥ APL 实现 ∥ PWC 实现 | 三者完全独立，同时启动 3 个子代理 |

## 汇合流程

所有并行子代理完成后：

1. 编排器收集各子代理的返回结果
2. 汇总所有产出物路径到一个列表
3. 继续执行后续串行阶段（如审查 → 部署）
4. 如后续阶段有依赖顺序（如部署必须先 Object 后 Field），在汇合后按序执行

## 失败处理

- 某个子代理失败 → 不影响其他子代理，已成功的产出物保留不撤销
- 编排器向用户报告：失败任务名、失败原因
- 用户可选择：「重试失败任务」或「修复后继续」

## 并行规则汇总

| # | 规则 | 说明 |
|---|------|------|
| 1 | 并行条件 | 仅当 plan.md 调度表中有 ≥2 个互不依赖的任务时触发 |
| 2 | 子代理隔离 | 每个子代理操作的文件/目录互不重叠，杜绝冲突 |
| 3 | 子代理内串行 | 单个子代理内的任务链仍严格按依赖顺序执行 |
| 4 | Token 预算 | 并行子代理消耗大量 context；每个子代理分配清晰的有限范围指令，避免冗长 |
| 5 | 汇合检查 | 所有子代理完成后，编排器验证每个任务的产出物完整性 |
| 6 | 单消息多调用 | 所有并行子代理必须在单次 assistant 消息中通过多个 `Task` 工具调用同时启动 |
