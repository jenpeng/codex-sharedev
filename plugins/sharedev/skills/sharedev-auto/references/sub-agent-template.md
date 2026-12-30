# 子代理指令模板（增强版）

> 编排器派发子代理时，必须使用以下模板。**此模板为强制格式，不可简化。**

---

## 模板结构

每个子代理接收以下结构化指令。所有 `🔴 强制字段` 缺一不可。

```markdown
## 任务：<任务名称>
对 <对象名/函数名/插件名> 执行以下配置/开发：

### 🔴 执行前必读文档（强制执行）
在开始任何代码/配置操作之前，**必须先使用 Read 工具逐文件阅读以下文档**：
- <从 plan.md「📖 前置阅读」列提取的文档路径 1>
- <从 plan.md「📖 前置阅读」列提取的文档路径 2>
- ...
> 禁止跳过此步骤。未读完文档前不得生成任何代码、JSON、XML 或 CLI 命令。

### 执行阶段（按顺序）
1. 使用 Skill 工具加载 `<skill-name>` → 按技能指令生成/修改产物
2. 使用 Skill 工具加载 `<skill-name>` → ...

### 关键输入
- PRD 路径：`<enterpriseRoot>/deliverables/<日期>-<功能名>/prd.md`
- 需求规格：<从 PRD 摘录的本任务相关段落>

### 预期产出物
- `<enterpriseRoot>/<精确文件路径1>`
- `<enterpriseRoot>/<精确文件路径2>`

### 验收标准
- <标准1>
- <标准2>

### 操作约束
- 🔴 任务开始后首先 `cd` 进入 `<enterpriseRoot>` 目录，所有文件读写和 CLI 命令必须在此目录下执行
- 仅操作本任务指定的文件/目录，不碰其他对象或模块
- 内部阶段严格按依赖顺序执行
- 🔴 **PWC/APL/Layout 禁止手动创建文件**：必须通过 CLI `create` 命令创建：
  - PWC 插件 → `sharedev pwc create`，自动落盘到 `pwc/plugins/<Name>__c/source/index.js`
  - APL 函数 → `sharedev apl create`，自动落盘到 `package/fx/custom/apl/script/<Name>__c.function.groovy`
  - 新建 Layout → `sharedev object-dev layout create --data "<json>"`，自动落盘
  - 新建验证规则 → `sharedev object-dev validate-rule create --apiName <name> --data "<json>"`，自动落盘到 `validate-rules/`
  - plan.md「输出文件」字段中的手动路径仅作命名参考
- 🔴 **禁止包含 push/deploy 命令**：子代理指令中不得包含任何部署命令；部署阶段由编排器（主代理）直接执行并硬停止等待用户确认
- 完成后返回产出物路径列表
```

---

## 🔴 强制字段说明

| 序号 | 字段 | 来源 | 缺失时行为 |
|------|------|------|----------|
| 1 | **执行前必读文档** | 从 plan.md 任务行「📖 前置阅读」列提取；若列为空，使用 SKILL.md 中的映射表补全 | **阻断派发** |
| 2 | **执行阶段** | plan.md 任务行「调用 Skill」列 | 必填 |
| 3 | **关键输入** | PRD 路径 + 摘录的任务相关段落 | 必填 |
| 4 | **预期产出物** | plan.md 任务行「输出」列 | 必填 |
| 5 | **验收标准** | plan.md 任务行「验收标准」列 | 必填 |
| 6 | **操作约束** | 固定模板（工作目录、手动创建禁止、部署禁止） | 必填，不可简化 |

---

## 🔴 路径修正声明（必须嵌入每个涉及 PWC/APL/Layout 的子代理指令）

> ⚠️ **路径修正声明**：plan.md「输出文件」字段中的路径仅作命名参考。实际文件路径由 CLI `create` 命令自动管理：
> - PWC 插件 → `sharedev pwc create` 自动落盘到 `pwc/plugins/<Name>__c/source/index.js`
> - APL 函数 → `sharedev apl create` 自动落盘到 `package/fx/custom/apl/script/<Name>__c.function.groovy`
> - 新建 Layout → `sharedev object-dev layout create --data "<json>"` 自动落盘
> - 新建验证规则 → `sharedev object-dev validate-rule create --apiName <name> --data "<json>"` 自动落盘到 `validate-rules/`（注意：不是 `validation-rules/`）
> - `<Name>` 命名（PWC/APL 通用）：必须为体现业务语义的语义英文缩写（PascalCase，如 `QueryDuplicateAccountByTelV2__c`），禁止无语义占位名
> 
> **禁止直接 Write 文件到 plan.md 指定的手动路径。必须先执行 CLI create 命令创建文件桩，再写入源代码内容。**

---

## 构建子代理指令的流程（编排器执行）

**用脚本生成，不要手工拼装**（映射数据唯一真源 `scripts/skill-reading-map.json`）：

```bash
# 1) 先看 plan 中每个任务的前置阅读来源（plan / map / ❌缺映射）
python3 <skill-dir>/scripts/build_subagent_query.py --plan <plan.md> --list

# 2) 生成某任务的完整指令（含必读文档、HARD-GATE、操作约束、路径修正声明）
python3 <skill-dir>/scripts/build_subagent_query.py --plan <plan.md> --task <N> --prd <prd路径>

# 3) PWC 端变体（mobile / html）
python3 <skill-dir>/scripts/build_subagent_query.py --plan <plan.md> --task <N> --variant mobile
```

脚本按下列规则工作，与本节模板逐字一致：

1. 从 plan.md 任务调度表定位目标任务行
2. 提取「调用 Skill」「📖 前置阅读」「输入」「输出」「验收标准」「依赖」
3. 「📖 前置阅读」列非空则照用；为空或 `—` 则从 `scripts/skill-reading-map.json` 按技能补全
4. 按上方「模板结构」组织章节：执行前必读文档 → 执行阶段 → 关键输入 → 预期产出物 → 验收标准 → 操作约束
5. 涉及 PWC/APL/Layout 的技能自动追加「路径修正声明」
6. **验证：** query 中必须含「执行前必读文档」章节；技能无映射且 plan 为空时脚本以退出码 2 阻断，需先补 JSON
7. 用生成的 query 派发 `Task` 工具调用

> 🔴 脚本已内置：「操作约束」固定模板、`<Name>__c` 命名规则、禁止 push/deploy、CLI create 落盘路径。修改这些约束只改 `build_subagent_query.py` 顶部的常量，不要在 Markdown 里另写一份。
