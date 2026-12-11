# codex-sharedev — ShareDev plugin marketplace for Codex CLI

一个 **Codex plugin marketplace** 仓库：`codex plugin marketplace add` 可直接从 GitHub 在线安装。
能力来自 [jenpeng/dsh-sharedev](https://github.com/jenpeng/dsh-sharedev)（DeepSeek Harness 版插件），
本仓库复用其 `lib/` 模块，不重写业务逻辑。

## 安装

    codex plugin marketplace add jenpeng/codex-sharedev

等价写法（源码 `codex-rs/cli/src/marketplace_cmd.rs` 支持四种来源）：

    codex plugin marketplace add https://github.com/jenpeng/codex-sharedev
    codex plugin marketplace add jenpeng/codex-sharedev@main
    codex plugin marketplace add ./codex-sharedev

查看与升级：

    codex plugin marketplace list
    codex plugin marketplace upgrade sharedev
    codex plugin marketplace remove sharedev

插件运行时会每 5 分钟最多检查一次 GitHub 上的 `plugins/sharedev/plugin.json` 版本。发现新版时，
工具结果会附带 `pluginUpdate`；`sharedev_status` 始终显示当前版本、远端版本和升级命令。

装完在租户目录执行一次，把 82 个技能落到 `.codex/skills/`（kit 原生支持 codex）：

    cd <租户目录> && sharedev init --agent codex

## 布局

    marketplace.json              marketplace 索引
    plugins/sharedev/
    ├── plugin.json               Agent Plugins 1.0 根清单（可移植格式）
    ├── mcp.json                  可移植 stdio MCP 声明（根清单存在时生效）
    ├── .codex-plugin/plugin.json 兼容层：旧客户端清单 + 展示元数据
    ├── .mcp.json                 兼容层：旧客户端 stdio 声明
    ├── skills/                   5 个插件自有技能（可移植技能根）
    ├── assets/logo.png           图标（logo / composerIcon 指向它）
    ├── server.mjs                MCP 服务器（零依赖 JSON-RPC）
    ├── capabilities.mjs          建库 / 软链 / 完整同步链
    ├── lib/                      从 dsh-sharedev 复制的模块（见 lib/SOURCE.json）
    └── AGENTS.md                 工作纪律

## 工具面（9 个）

| 工具 | 作用 | 写闸 |
|---|---|---|
| `sharedev_status` | CLI 版本与是否落后 npm、公共库、租户登录态、阻断项 | 只读 |
| `sharedev_env` | 建库/聚合目录/软链是否真的在位 | 只读 |
| `sharedev_profiles` / `sharedev_profile_use` | 租户清单与切换 | 本地注册表 |
| `sharedev_setup` | 建公共库骨架 + 逐租户软链（幂等） | 本地写入 |
| `sharedev_sync` | 完整链：kit → version → 技能适配 → 聚合 → 修链接 | 写本地库 |
| `sharedev_login` | 设备码登录，返回链接（Codex 无侧边栏） | 需浏览器 |
| `sharedev_run` | 透传 sharedev 子命令 | 写操作需 `confirm:true` |
| `request_user_input` | 宿主原生用户确认卡片；技能聚合时会自动把其它平台的问询工具名改写为该工具 | 等待用户回复 |
| `NotifyUser` | 无原生卡片能力时的兼容兜底，仅记录待确认参数 | 仅兜底 |

## schema 依据

`plugins/sharedev/plugin.json` 与 `mcp.json` 遵循 Agent Plugins 1.0，已用官方 schema
（`https://agent-plugins.org/schemas/1.0.0/{plugin,mcp}.schema.json`，ajv 2020-12）校验通过。
两条消费路径的字段来源不同，缺一不可：

- **可移植路径**：根清单带 `$schema` 时，`codex-rs/core-plugins/src/agent_plugin_manifest.rs`
  把技能根**硬编码**为 `./skills`、MCP 配置**硬编码**为 `./mcp.json`（不读清单里的其它路径，
  也不再看 `.mcp.json`）。展示元数据取自 `extensions.com.openai`，它按 legacy 清单的形状解析
  （所以 `interface` 用 camelCase）。
- **兼容路径**：不带 Agent Plugins `$schema` 的旧客户端走
  `find_plugin_manifest_path` → `.codex-plugin/plugin.json`，再由 `default_mcp_config_paths`
  拾取 `.mcp.json`。因此两份 MCP 清单**不会合并**，各服务一代客户端，字段必须各自完整。

`marketplace.json` 的字段严格对齐 `codex-rs/core-plugins/src/marketplace.rs`：

- 顶层 `RawMarketplaceManifest { name, interface?, plugins[] }`，`rename_all = "camelCase"`
- 条目 `RawMarketplaceManifestPlugin { name, source, policy?, category?, ...flatten }`
- `source` 为 tagged enum：`{"source":"local"|"git"|"npm", ...}`，local 形态带 `path`
- `category` 取官方目录标题（此处 `Developer Tools`）；marketplace 的 category 会覆盖插件清单的同名字段
- 兼容路径的 MCP 走 `.mcp.json` 的 `mcpServers`，stdio 支持 `command`/`args`/`env`/`cwd`
  加 `startup_timeout_sec`/`tool_timeout_sec`（`codex-rs/config/src/mcp_types.rs`）

## 打包

    ./pack.sh                 # marketplace zip → ../codex-sharedev-<version>.zip
    ./pack-standalone.sh      # 单插件 zip   → ../sharedev-<version>.zip

`pack.sh` 产出 `codex plugin marketplace add` 消费的 marketplace 仓库；
`pack-standalone.sh` 产出 `create_plugin` 上传/公开提交要的单插件包——归档根目录就是插件本身，
目录名必须等于根清单的 `name`（`sharedev`），且不含 marketplace 与额外包装层。
两者都从**解包后的副本**跑两套测试，绿色 zip 才是测过的 zip。

## 验证与已知边界

    cd plugins/sharedev && node sync-lib.mjs && node test-capabilities.mjs && node test.mjs

- `test-capabilities.mjs` **18/18**：沙盒临时目录 + 注入假 `syncKit`，含"聚合目录被替换 → 链接悬空 → syncFull 修复"的回归
- `test.mjs` 协议层全绿（真起进程走 stdio 握手与 9 个工具调用）
- **未实测**：开发机未安装 Codex，故 `marketplace add` 的真实加载行为未验证；
  以及 `.mcp.json` 里 `args` 相对路径的解析规则。若加载失败，把 `args` 改为绝对路径并写在
  `~/.codex/config.toml` 的 `[mcp_servers.sharedev]` 里即可绕过。

依赖：Node.js ≥ 20 与 `sharedev` CLI（`npm i -g @share-crm/sharedev-cli`）。无 CLI 时工具会如实报"不可用"。

## 插件自带 assets（修复记录）

第一版 `findAssetRoot` 去探测**同级的 `dsh-sharedev` checkout**，错在两点：从 GitHub
安装的插件根本没有那个邻居；marketplace 重排后连开发树也超出了候选深度——探测静默返回
`null`，5 个插件自有技能（`sharedev-init` 与 4 个适配副本）就这样从聚合里消失了。

现在 `sync-lib.mjs` 把 `assets/`（73 个文件）一并打进 `plugins/sharedev/`，
`findAssetRoot` 只认 `插件目录/assets`（env `SHAREDEV_ASSET_ROOT` 仍可覆盖）。
对应地，原先那条 `found === null || existsSync(found)` 的断言永远不会失败——null 探测
正是它该拦的 bug 却照样放行——已改为要求解析到含 `sharedev-init` 的真实目录。

## 技能文本的宿主适配（codexify）

`assets/` 里的技能文本来自 DSH 插件，说的是 DSH 的目录。`sync-lib.mjs` 在复制后按规则改写
（可重放：下次 sync 自动重做，不会被"公共库覆盖"问题吞掉）：

| 原文 | 改为 | 理由 |
|---|---|---|
| `` `$DSH_SHAREDEV_WORKSPACE_ROOT` `` ×4 | `` `$SHAREDEV_WORKSPACE_ROOT` `` | Codex 侧没有 DSH 环境变量 |
| `` `$DSH_SPEC_DIR`（本插件下为 `.dsh`）`` ×4 | `…（本插件下为 `.codex`）` | 宿主规格目录 |
| `…/kit/.dsh/skills` ×4 | `…/kit/.codex/skills` | store 内按 agent 分区 |
| `.dsh/sharedev/profiles.json` | `.codex/sharedev/profiles.json` | 多租户注册表的物理路径；**平台不共用** |
| `~/.dsh/sharedev-store` | `~/.codex/sharedev-store` | 公共库根；**平台不共用** |
| init 的"当前宿主是 DSH 时直接用 `deepseek`…"段 | 改为 `codex` / `~/.codex` 表述 | 该段教的是当前宿主怎么装 |
| init 的 `<spec-dir>=.dsh` 段 | `<spec-dir>=.codex` | 同上 |

配套把代码默认值一起改了（否则文档说 `.codex`、代码建 `.dsh` 的链）：
`server.mjs` 的 `SPEC_DIR`、`capabilities.mjs` 三处 `specDir` 默认、测试里的 `SPEC` — 共 5 处 → `.codex`。
store 因此使用 `kit/.codex` 区域，与 DSH 侧 `kit/.dsh` 互不干扰。

**物理路径也按平台分键**（DSH 与 Codex 各用各的，不共库不共注册表）：

- `lib/profiles.js` 的 `REGISTRY_DIR` → `.codex/sharedev`（注册表）
- `lib/store.js` 的 `defaultStoreRoot()` → `~/.codex/sharedev-store`（kit、docs 链、dev-metadata）
- 其余 `specDir || '.dsh'` 兜底全部 → `'.codex'`（`audit/cli/profiles/actions/commands/store`）

**故意没改的 `.dsh`**（改了会让文档对不上代码）：

- `sharedev-auto` 的平台矩阵行与 `preflight.py` 的 `SPEC_DIRS` 集合、init 表格里的
  `| deepseek | DSH | .dsh |` 行 —— 它们是跨宿主枚举，本来就该包含 `.dsh`

每条规则都断言命中数（`min`），0 命中即报错退出——前两次回归都是"静默没生效"，
所以这次让脚本自己拒绝悄悄失败。
