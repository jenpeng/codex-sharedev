/**
 * sharedev MCP server (stdio) — the Codex side of the dsh-sharedev plugin.
 *
 * Why this shape: Codex has no plugin runtime beyond a manifest, but it does load MCP servers
 * from `.mcp.json` (`McpServerConfig` accepts `command`/`args`/`env`/`url`, verified against
 * openai/codex `codex-rs/config/src/mcp_types.rs`). So the plugin is a manifest plus this
 * server, and the logic is IMPORTED from the DSH bundle's `lib/` instead of rewritten: those
 * modules import no host packages (only `browser-channel.js` and `skills.js` do, and neither is
 * used here), which is what makes reuse possible at all.
 *
 * What cannot cross over, and is therefore absent rather than faked:
 *   · the right-sidebar authorization tab (a Cordis client slot) — login returns a URL here;
 *   · `/sd` slash commands and ctx.systemPrompt sections — replaced by AGENTS.md;
 *   · ctx.jobs background jobs — sync/preflight run inline under a long tool timeout.
 *
 * Writes are gated: a mutating `sharedev` subcommand needs `confirm: true`, matching the
 * discipline the DSH plugin follows.
 *
 * Protocol: newline-delimited JSON-RPC 2.0 over stdio (MCP `stdio` transport).
 * @module codex-sharedev/server
 */
import readline from 'node:readline'
import path from 'node:path'
import { buildStatus, statusLine } from './lib/audit.js'
import { readRegistry, activeProfileOf, setActiveProfile, registryPath } from './lib/profiles.js'
import { cli } from './lib/cli.js'
import { defaultStoreRoot } from './lib/store.js'
import { setupLinks, syncFull, inspectEnvironment } from './capabilities.mjs'

const WORKSPACE = process.env.SHAREDEV_WORKSPACE_ROOT || ''
const STORE = process.env.SHAREDEV_STORE_ROOT || defaultStoreRoot()
// '.codex', not the DSH plugin's '.dsh': requiredLinks/syncKit take this as the tenant
// spec dir, agentFor() maps it to `sharedev spec init --agent codex`, and the store keeps a
// per-agent region (kit/.codex) that never collides with the DSH side's kit/.dsh. The docs in
// assets/ say `.codex` for the same reason — code and skills must agree.
const SPEC_DIR = process.env.SHAREDEV_SPEC_DIR || '.codex'

/**
 * Subcommands that change server-side or system state. Anything else is passed through as a
 * read. The list is deliberately coarse: it gates on the FIRST word, which is how the CLI is
 * shaped (`sharedev <domain> <action>`), and unknown subcommands fall on the safe side.
 */
const WRITE_HEADS = new Set([
  'push', 'deploy', 'publish', 'create', 'update', 'delete', 'remove', 'save', 'apply',
  'install', 'uninstall', 'enable', 'disable', 'upload', 'import', 'migrate', 'release', 'logout',
])
// The CLI is `sharedev <domain> <action> [flags]`, so the verb is usually args[1]
// (`pwc deploy`) and sometimes args[0] (`logout`). Checking only the first word let
// `['pwc','deploy']` through as a read — the test caught it. Scan both positions.
const looksWrite = (args) => (args || []).slice(0, 2).some(
  (word) => WRITE_HEADS.has(String(word || '').toLowerCase()),
)

const PROFILE_NOT_FOUND = 'profile_not_found'

function requireWorkspace() {
  if (!WORKSPACE) {
    return {
      ok: false,
      error: 'SHAREDEV_WORKSPACE_ROOT 未设置。请在 Codex 的 sharedev MCP 配置中传入当前会话工作区，插件不会扫描或猜测其它项目。',
      code: 'workspace_root_missing',
    }
  }
  return { ok: true, workspaceRoot: path.resolve(WORKSPACE) }
}

function registry() {
  try {
    const raw = readRegistry(WORKSPACE)
    const list = Array.isArray(raw) ? raw : (raw?.profiles || raw?.entries || [])
    const active = Array.isArray(raw) ? activeProfileOf(WORKSPACE) : (raw?.active ?? activeProfileOf(WORKSPACE))
    return { list: list.filter(Boolean), active: typeof active === 'string' ? active : (active?.name ?? null) }
  } catch (error) {
    return { list: [], active: null, error: String(error?.message || error) }
  }
}

const tools = {
  async sharedev_status() {
    const ws = requireWorkspace()
    if (!ws.ok) return ws
    const reg = registry()
    const status = await buildStatus({
      workspaceRoot: WORKSPACE,
      storeRoot: STORE,
      specDir: SPEC_DIR,
      profiles: reg.list,
      activeProfile: reg.active,
    })
    return { line: statusLine(status), cli: status.cli, store: status.store, profiles: status.profiles, blocking: status.preflight?.blocking ?? [], hint: reg.error ? `注册表读取失败：${reg.error}` : undefined }
  },

  async sharedev_profiles() {
    const ws = requireWorkspace()
    if (!ws.ok) return ws
    const reg = registry()
    return { active: reg.active, profiles: reg.list.map((p) => ({ name: p.name, ea: p.enterpriseEA, domain: p.domain, root: p.rootPath })), error: reg.error }
  },

  async sharedev_profile_use({ name }) {
    const ws = requireWorkspace()
    if (!ws.ok) return ws
    const reg = registry()
    if (!reg.list.some((p) => p.name === name)) return { ok: false, error: PROFILE_NOT_FOUND, known: reg.list.map((p) => p.name) }
    setActiveProfile(WORKSPACE, name)
    return { ok: true, active: name }
  },

  /**
   * Device-flow login. Codex has no sidebar to host the tab, so the URL is returned and — when
   * a Chromium browser is detectable — opened in a private window via the plugin's own
   * external-browser module. The caller still has to complete it in a browser.
   */
  async sharedev_login({ profile, waitMs } = {}) {
    const ws = requireWorkspace()
    if (!ws.ok) return ws
    const { authLogin } = await import('./lib/cli.js')
    const reg = registry()
    const target = profile || reg.active
    const result = await authLogin(target, { waitMs: waitMs ?? 8000, rootPath: rootOf(reg, target) })
    return { ...result, note: 'Codex 无侧边栏：请在浏览器完成授权。链接也会尝试用系统无痕窗打开。' }
  },

  /**
   * The FULL sync chain, not just syncKit. syncKit replaces `<store>/kit/<specDir>`, and the
   * skills-aggregate farm every tenant links to lives inside it — running it alone would leave
   * every linked skills dir dangling. syncFull repairs version file, adaptation, aggregate and
   * links in the plugin's own order.
   */
  async sharedev_sync({ targets } = {}) {
    const ws = requireWorkspace()
    if (!ws.ok) return ws
    const reg = registry()
    const report = await syncFull({ workspaceRoot: WORKSPACE, storeRoot: STORE, specDir: SPEC_DIR, profiles: reg.list })
    const listed = Array.isArray(targets) && targets.length ? targets : ['kit']
    for (const t of listed.filter((x) => x !== 'kit')) {
      report.warnings.push(`${t}: 本适配器未实现，请用 sharedev_run 调对应子命令`)
    }
    return report
  },

  /** Build the store skeleton and every link the registered profiles need. Idempotent. */
  async sharedev_setup({ force } = {}) {
    const ws = requireWorkspace()
    if (!ws.ok) return ws
    const reg = registry()
    if (!reg.list.length) return { ok: false, error: '没有已登记租户；先在租户目录跑 sharedev init，或用 sharedev_run 执行登记' }
    const made = setupLinks({ workspaceRoot: WORKSPACE, storeRoot: STORE, specDir: SPEC_DIR, profiles: reg.list, force: force === true })
    return { ok: made.summary.failed === 0 && made.summary.deferred === 0, storeRoot: made.storeRoot, ...made.summary, hint: made.hint, links: made.links.filter((l) => l.state !== 'created' && l.state !== 'already') }
  },

  /** Read-only: is the environment actually built — store, aggregate, and every link resolving? */
  async sharedev_env() {
    const ws = requireWorkspace()
    if (!ws.ok) return ws
    const reg = registry()
    return inspectEnvironment({ workspaceRoot: WORKSPACE, storeRoot: STORE, specDir: SPEC_DIR, profiles: reg.list })
  },

  /** Pass-through to the sharedev CLI, with the write gate. */
  async sharedev_run({ args, confirm, cwd }) {
    const ws = requireWorkspace()
    if (!ws.ok) return ws
    if (!Array.isArray(args) || args.some((a) => typeof a !== 'string')) return { ok: false, error: 'args 必须是字符串数组' }
    if (looksWrite(args) && confirm !== true) {
      return { ok: false, gated: true, error: `这是写操作（sharedev ${args.join(' ')}）。确认后再带 confirm:true 调用。` }
    }
    const result = await cli(args, { cwd: cwd || WORKSPACE, timeoutMs: 240000 })
    return { ok: result.code === 0, exitCode: result.code, out: String(result.out || '').slice(-8000) }
  },

  async NotifyUser({ title, message, options = [], questions = [] } = {}) {
    const ws = requireWorkspace()
    if (!ws.ok) return ws
    if (!title || !message) return { ok: false, error: 'title 和 message 都是必填' }
    if (!Array.isArray(options) || options.some((item) => typeof item !== 'string')) {
      return { ok: false, error: 'options 必须是字符串数组' }
    }
    if (!Array.isArray(questions) || questions.some((item) => item == null || typeof item !== 'object')) {
      return { ok: false, error: 'questions 必须是对象数组' }
    }
    const template = options.length
      ? `${title}\n\n${message}\n\n请回复选项编号或文本；自定义输入请直接写明。\n${options.map((item, index) => `${index + 1}. ${item}`).join('\n')}`
      : `${title}\n\n${message}\n\n请按问题编号回复。`
    const card = {
      type: 'NotifyUser',
      waitMode: 'user-reply',
      title,
      message,
      questions,
      options,
      replyTemplate: template,
    }
    return {
      ok: true,
      waitMode: 'user-reply',
      workspaceRoot: ws.workspaceRoot,
      cardPath: path.join(ws.workspaceRoot, '.sharedev-user-input.json'),
      card,
      notifyUser: { payload: { title, message, cardPath: path.join(ws.workspaceRoot, '.sharedev-user-input.json'), replyTemplate: template } },
    }
  },
}

const rootOf = (reg, name) => reg.list.find((p) => p.name === name)?.rootPath || WORKSPACE

// `storePaths` lives in store.js; wrap so syncKit gets the shape it expects.
async function storePathsFor(root) {
  const { storePaths } = await import('./lib/store.js')
  return storePaths(root)
}

const TOOL_DEFS = [
  { name: 'sharedev_status', description: '环境总览：CLI 版本与是否落后 npm、公共库、各租户登录态、阻断项。只读。', inputSchema: { type: 'object', properties: {}, additionalProperties: false } },
  { name: 'sharedev_profiles', description: '列出已登记租户与活跃租户。只读。', inputSchema: { type: 'object', properties: {}, additionalProperties: false } },
  { name: 'sharedev_profile_use', description: '切换活跃租户（只改工作区注册表，不影响已登录令牌）。', inputSchema: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'], additionalProperties: false } },
  { name: 'sharedev_login', description: '发起设备码授权登录，返回授权链接（Codex 无侧边栏）。', inputSchema: { type: 'object', properties: { profile: { type: 'string' }, waitMs: { type: 'number' } }, additionalProperties: false } },
  { name: 'sharedev_sync', description: '完整同步链：kit → version → 技能适配 → 聚合目录 → 修复软链。耗时可达数分钟。', inputSchema: { type: 'object', properties: { targets: { type: 'array', items: { type: 'string' } } }, additionalProperties: false } },
  { name: 'sharedev_setup', description: '建公共库骨架并为已登记租户建立软链（幂等）。force:true 才替换真实目录。', inputSchema: { type: 'object', properties: { force: { type: 'boolean' } }, additionalProperties: false } },
  { name: 'sharedev_env', description: '只读体检：库是否存在、聚合目录是否在位、每个租户链接是否指向正确。', inputSchema: { type: 'object', properties: {}, additionalProperties: false } },
  { name: 'sharedev_run', description: '执行 sharedev CLI 子命令。写操作需 confirm:true。', inputSchema: { type: 'object', properties: { args: { type: 'array', items: { type: 'string' } }, confirm: { type: 'boolean' }, cwd: { type: 'string' } }, required: ['args'], additionalProperties: false } },
  {
    name: 'NotifyUser',
    description: '统一用户询问/决策卡片。所有技能中的 AskUserQuestion、ask_user_question、request_user_input 都必须转换为本工具，禁止直接写卡片或正文提问。',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string' },
        message: { type: 'string' },
        options: { type: 'array', items: { type: 'string' } },
        questions: { type: 'array', items: { type: 'object' } },
      },
      required: ['title', 'message'],
      additionalProperties: false,
    },
  },
]

// ── JSON-RPC over stdio ────────────────────────────────────────────────────────
const send = (msg) => process.stdout.write(JSON.stringify(msg) + '\n')
const reply = (id, result) => send({ jsonrpc: '2.0', id, result })
const replyError = (id, code, message) => send({ jsonrpc: '2.0', id, error: { code, message } })

const rl = readline.createInterface({ input: process.stdin, terminal: false })
rl.on('line', async (line) => {
  let msg
  try { msg = JSON.parse(line) } catch { return }
  const { id, method, params } = msg
  if (id === undefined) return // notification (initialized, cancelled, …)
  try {
    if (method === 'initialize') {
      return reply(id, {
        protocolVersion: params?.protocolVersion || '2024-11-05',
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'sharedev', version: '1.2.0' },
        instructions: 'ShareDev 多租户环境工具。先看 sharedev_status，再按需要 sync/login。写操作要用户确认。所有用户询问/决策必须调用 NotifyUser。',
      })
    }
    if (method === 'ping') return reply(id, {})
    if (method === 'tools/list') return reply(id, { tools: TOOL_DEFS })
    if (method === 'tools/call') {
      const fn = tools[params?.name]
      if (!fn) return replyError(id, -32602, `unknown tool: ${params?.name}`)
      try {
        const value = await fn(params?.arguments || {})
        return reply(id, { content: [{ type: 'text', text: JSON.stringify(value, null, 2) }] })
      } catch (error) {
        return reply(id, { content: [{ type: 'text', text: String(error?.stack || error?.message || error) }], isError: true })
      }
    }
    return replyError(id, -32601, `method not found: ${method}`)
  } catch (error) {
    replyError(id, -32603, String(error?.message || error))
  }
})
rl.on('close', () => process.exit(0))
