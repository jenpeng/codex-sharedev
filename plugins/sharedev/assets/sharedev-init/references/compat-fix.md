# Step 8.5 已安装技能兼容修复

这一步只用于兼容已经安装过的旧版本技能，把其中的遗留相对路径改为标准占位路径。

## 处理范围

只处理以下两个技能，其它 skills 一律不改：

- `sharedev-apl-implement`
- `sharedev-apl-code-review`

## 触发条件

同时满足即必须执行：

1. 这两个技能已经安装在目标 skills 目录里
2. 技能 markdown 中仍然引用下面的 legacy 路径
3. 当前项目的文档/对象元数据已经位于 `<enterpriseRoot>/` 目录下

执行原则：

- 只要满足触发条件就必须执行兼容修复，不允许只做扫描、报告问题后结束
- 不允许把"发现旧路径但未修复"视为初始化成功
- 只按本文件的映射表做定向替换，不允许用"改写措辞""弱化表述"来规避替换，也不允许扩展到表外模式

## 标准路径

- docs 根目录：`<enterpriseEA>/.sharedev/docs/`
- objects 目录：`<enterpriseEA>/.sharedev/dev-metadata/objects/`

`<enterpriseEA>` 是目录占位符（含义见主入口「运行时变量」），运行期由 agent 按当前 workspace 和企业工程上下文解析。

## legacy 路径映射表

替换按**前缀归一**处理，不按整串字面量逐条枚举：`../../../` 相对前缀（可带一段工程名目录）+ 旧目录名，一律换成标准占位路径。链接形式（如 `[对象文档](…)`、`[对象索引(动态更新)](…/objects.md)`）与正文形式共用同一条规则。

| 旧路径/旧写法（legacy 形式） | 必须替换为 |
|---|---|
| `<相对前缀>.sharedev/docs/` | `<enterpriseEA>/.sharedev/docs/` |
| `<相对前缀>.sharedev/object/` | `<enterpriseEA>/.sharedev/dev-metadata/objects/` |
| `<相对前缀>.sharedev/dev-metadata/` | `<enterpriseEA>/.sharedev/dev-metadata/` |
| `` `.sharedev/object/` ``（无相对前缀的反引号形式） | `` `<enterpriseEA>/.sharedev/dev-metadata/objects/` `` |

`<相对前缀>` 指一个或多个 `../`，其后可能再跟一段目录名（例如 `../../../`、`../../../fktest8507/`）。已知的真实旧字面量包括 `../../../.sharedev/docs/`、`../../../<工程名>/.sharedev/docs/`、`../../../.sharedev/object/`、`../../../<工程名>/.sharedev/object/`、`../../../<工程名>/.sharedev/dev-metadata/objects/`。

判定口径：

- 看到以 `../` 开头的相对 `.sharedev/docs/`、`.sharedev/object/`、`.sharedev/dev-metadata/` 路径，一律理解为旧路径
- `.sharedev/object/` 这一代目录名本身就是旧表达，统一归到 `dev-metadata/objects/`；对象定义已直接落在 `tenant-config/objects/` 时按 Step 5 的结果记录，不额外造路径
- 替换后的 `<enterpriseEA>/.sharedev/docs/` 与 `<enterpriseEA>/.sharedev/dev-metadata/objects/` 是有效目标形式，不是旧路径，不得再次替换
- **只算真实路径引用**：作为正则字面量出现在被修复技能自带脚本里的 `\.sharedev/object/`、`\.\.\./` 等转义文本不算 legacy 命中，不得替换——否则会把别人的匹配模式改坏。实测做法：命中后先打印原始行确认它是路径引用还是脚本正文
- 反引号形式会连同"查看 `` `.sharedev/object/` `` 目录下以 `` `__c` `` 结尾的文件"这类句子一起被第四条规则改到位，不需要为整句单独写替换

## 占位变量规则

- 修复后的技能 markdown 中必须保留 `<enterpriseEA>` 占位形式，不要把 `<enterpriseEA>` 渲染成具体工程名（例如 `fktest8507`）
- 不允许把 `<workspace>`、`ENTERPRISE_EA`、绝对路径拼接结果直接写回被修复的技能源码；无论项目级还是全局安装，都不要把目标技能 markdown 改写成绝对路径
- 优先修模板：如果 skill pack 仍依赖旧相对路径，应在模板侧使用 `{{WORKSPACE_ROOT}}`、`{{ENTERPRISE_EA}}`、`{{SHAREDEV_ROOT}}` 这类模板变量，只在运行态解析；不要把具体工程名写回技能 markdown
- 只有已安装的旧版 `sharedev-apl-implement` / `sharedev-apl-code-review` 才允许走本文件的受控替换；不要在安装后另外跑大规模 `sed` 去篡改其它 skills 的路径

## 执行要求

1. 先确定本次实际的 `SKILL_ROOT`（即 Step 8 安装目标目录，不是来源目录）
2. 仅扫描上述两个技能目录中的 `*.md`
3. 先扫描并记录命中的 legacy 路径文件
4. 只要命中 legacy 路径，立刻按映射表执行替换
5. 仅替换映射表列出的 docs / object / dev-metadata 三类前缀形式，以及反引号形式
6. 替换时写回占位变量形式，不写回真实工程名
7. 替换完成后重新扫描，验证旧路径已被清理
8. 最后验证目标目录真实存在
9. 不允许把命中的旧字面量改写成"历史对象目录""旧目录"等模糊说法来绕过校验，必须写成映射表右列的形式

## 替换脚本

注意：所有 pattern 一律用单引号包裹。旧写法把 pattern 放在双引号里，会让 bash 把 markdown 的反引号当成命令替换去执行（实测报 `bash: .sharedev/object/: No such file or directory`），脚本实际跑不通。

```bash
# 先确定本次实际的 SKILL_ROOT（Step 8 的安装目标目录，不是来源目录），再执行：
SKILL_ROOT="${SKILL_ROOT:-<resolved-skill-root>}"

for skill_name in sharedev-apl-implement sharedev-apl-code-review; do
  skill_path="$SKILL_ROOT/$skill_name"
  [ -d "$skill_path" ] || { echo "[$skill_name] 未安装，跳过"; continue; }

  matched_files=$(grep -RIlE '(\.\./)+([^/]+/)?\.sharedev/(docs|object|dev-metadata)/|`\.sharedev/object/`' "$skill_path" --include='*.md' || true)
  [ -z "$matched_files" ] && { echo "[$skill_name] 未命中 legacy，跳过"; continue; }
  echo "[$skill_name] 命中: $(printf '%s' "$matched_files" | tr '\n' ' ')"

  printf '%s\n' "$matched_files" | while IFS= read -r file; do
    [ -n "$file" ] || continue
    perl -0pi -e 's{(?:\.\./)+(?:[^/]+/)?\.sharedev/docs/}{<enterpriseEA>/.sharedev/docs/}g' "$file"
    perl -0pi -e 's{(?:\.\./)+(?:[^/]+/)?\.sharedev/object/}{<enterpriseEA>/.sharedev/dev-metadata/objects/}g' "$file"
    perl -0pi -e 's{(?:\.\./)+(?:[^/]+/)?\.sharedev/dev-metadata/}{<enterpriseEA>/.sharedev/dev-metadata/}g' "$file"
    perl -0pi -e 's{`\.sharedev/object/`}{`<enterpriseEA>/.sharedev/dev-metadata/objects/`}g' "$file"
  done

  if grep -RInE '(\.\./)+([^/]+/)?\.sharedev/(docs|object|dev-metadata)/|`\.sharedev/object/`' "$skill_path" --include='*.md'; then
    echo "compat-fix failed for $skill_name"
    exit 1
  fi
  echo "[$skill_name] 复扫通过"
done
```

四条替换的前缀互不相交，替换产物不再含 `../`，因此不会被后续规则二次改写，顺序无关。脚本的复扫正则必须与替换规则严格同集合——校验比替换更宽会把本来该通过的步骤判成失败，更窄则会放过残留旧路径。

## 发现被修复技能内嵌旧版修复脚本时（只提示，不修改）

`sharedev-apl-implement/references/phase-details.md` 与 `sharedev-auto/references/overview.md` 等 kit 文件里可能内嵌一份同用途的兼容修复脚本。若发现它的 pattern 写在双引号里（bash 会把 markdown 反引号当命令替换执行，实测报 `bash: .sharedev/object/: No such file or directory`）或替换串残留 `\.` 转义：

- 如实告诉用户该内嵌脚本执行会失败，并说明它来自远端模板包（`sharedev-skills-kit-*.zip`）
- **不要修改 kit 文件**：本地副本会在下次 `sharedev init` / spec 拉取时被覆盖，改动无法沉淀；应建议用户反馈给 kit 维护方，或在真正需要时按本文件的单引号写法手工执行一次

## 验证

- docs 经工程侧可读：真源 `~/.sharedev/docs/apl/` 与 `/pwc/` 非空，且 `<enterpriseRoot>/.sharedev/docs` 是指向它的软链接，打开一个具体文档能取到内容（CLI 无路径参数，所以这层链接必须由本技能建立；裸 `find docs -type f` 对软链接返回 0，不能当判据）
- `<enterpriseEA>/.sharedev/dev-metadata/objects/` 存在，或 CLI 已把对象定义拉取到 `<enterpriseEA>/tenant-config/objects/`
- 替换完成后抽查一个被修复的文档路径，确认真能打开——路径写对但读不到，等于没修好
- 若命中过 legacy 路径，替换脚本已实际执行且复扫通过
- 已安装的 `sharedev-apl-implement` / `sharedev-apl-code-review` 中不再残留以 `../../../` 开头的相对 docs/object 路径
- 上述两个技能中不再残留反引号包裹的 `` `.sharedev/object/` `` 纯文本形式
- "自定义对象导航"文案指向 `<enterpriseEA>/.sharedev/dev-metadata/objects/`
- 上述两个技能中不应出现具体工程名硬编码，例如 `fktest8507`
