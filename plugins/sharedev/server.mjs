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
import fs from 'node:fs'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { readFile } from 'node:fs/promises'
import { writeFile } from 'node:fs/promises'
import { buildStatus, statusLine } from './lib/audit.js'
import { readRegistry, activeProfileOf, setActiveProfile, registryPath, adoptProfile, profileKey, upsertProfile } from './lib/profiles.js'
import { cli } from './lib/cli.js'
import { defaultStoreRoot } from './lib/store.js'
import { setupLinks, syncFull, inspectEnvironment, OWNED_SKILLS } from './capabilities.mjs'
import { openIncognito } from './lib/external-browser.js'
import { normalizeSkillTree, repairStalePluginSkillLinks } from './lib/skill-adapt.js'
import { createPluginUpdateChecker } from './lib/plugin-update.js'

const WORKSPACE = process.env.SHAREDEV_WORKSPACE_ROOT || ''
const STORE = process.env.SHAREDEV_STORE_ROOT || defaultStoreRoot()
// '.codex', not the DSH plugin's '.dsh': requiredLinks/syncKit take this as the tenant
// spec dir, agentFor() maps it to `sharedev spec init --agent codex`, and the store keeps a
// per-agent region (kit/.codex) that never collides with the DSH side's kit/.dsh. The docs in
// assets/ say `.codex` for the same reason — code and skills must agree.
const SPEC_DIR = process.env.SHAREDEV_SPEC_DIR || '.codex'
const pendingLogins = new Map()
const PLUGIN_ROOT = path.dirname(fileURLToPath(import.meta.url))
const PLUGIN_VERSION = (() => {
  try { return JSON.parse(fs.readFileSync(path.join(PLUGIN_ROOT, 'plugin.json'), 'utf8')).version || '0.0.0' }
  catch { return '0.0.0' }
})()
const checkPluginUpdate = createPluginUpdateChecker({ currentVersion: PLUGIN_VERSION })
const ASSET_ROOT = path.join(PLUGIN_ROOT, 'skills')

void checkPluginUpdate()

// Serve already-installed skills with the Codex-native ask tool even before the next sync.
try { normalizeSkillTree(ASSET_ROOT) } catch { /* read-only cache: sync will retry */ }
try { normalizeSkillTree(path.join(STORE, 'kit', SPEC_DIR, 'skills')) } catch { /* store not ready */ }

/**
 * The shared store outlives plugin upgrades, so its skills-adapted aggregate can keep
 * pointing at the cache dir of the version that first ran a sync (e.g. 1.3.3). Repair
 * those stale owned-skill links against THIS running bundle before any tool serves skills.
 */
function repairStaleAggregate() {
  try {
    const result = repairStalePluginSkillLinks({
      aggregateDir: path.join(STORE, 'kit', SPEC_DIR, 'skills-adapted'),
      kitSkillsDir: path.join(STORE, 'kit', SPEC_DIR, 'skills'),
      assetRoot: ASSET_ROOT,
    })
    if (!result.ok) return { ok: false, error: result.error }
    return { ok: true, repointed: result.repointed || [], refreshed: result.refreshed || [] }
  } catch (error) {
    return { ok: false, error: String(error?.message || error) }
  }
}

const STARTUP_REPAIR = repairStaleAggregate()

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

function requestUserInputEnabled() {
  try {
    const configPath = process.env.CODEX_HOME
      ? path.join(process.env.CODEX_HOME, 'config.toml')
      : path.join(os.homedir(), '.codex', 'config.toml')
    const text = fs.readFileSync(configPath, 'utf8')
    return !/^\s*default_mode_request_user_input\s*=\s*false\s*(#.*)?$/m.test(text)
  } catch {
    return true
  }
}

function resolveWorkspace(workspaceRoot) {
  if (workspaceRoot != null && typeof workspaceRoot !== 'string') {
    return { ok: false, error: 'workspace_root 必须是字符串', code: 'workspace_root_invalid' }
  }
  if (!workspaceRoot && !WORKSPACE) {
    return {
      ok: false,
      error: 'SHAREDEV_WORKSPACE_ROOT 未设置且未传入 workspace_root。请在宿主 MCP 配置中设置该变量，或在当前会话工作区路径下按次传入 workspace_root，插件不会扫描或猜测其它项目。',
      code: 'workspace_root_missing',
    }
  }
  if (workspaceRoot) {
    const root = path.resolve(workspaceRoot)
    if (root === WORKSPACE) {
      return { ok: false, error: 'workspace_root 必须与当前会话工作区一致。', code: 'workspace_root_invalid' }
    }
    return { ok: true, workspaceRoot: root }
  }
  return { ok: true, workspaceRoot: path.resolve(WORKSPACE) }
}

function registry(workspaceRoot) {
  const root = workspaceRoot || WORKSPACE
  try {
    const raw = readRegistry(root)
    const list = Array.isArray(raw) ? raw : (raw?.profiles || raw?.entries || [])
    const active = Array.isArray(raw) ? activeProfileOf(root) : (raw?.active ?? activeProfileOf(root))
    return { list: list.filter(Boolean), active: typeof active === 'string' ? active : (active?.name ?? null) }
  } catch (error) {
    return { list: [], active: null, error: String(error?.message || error) }
  }
}

const tools = {
  async sharedev_status(args) {
    const ws = resolveWorkspace(args?.workspace_root)
    if (!ws.ok) return ws
    const reg = registry(ws.workspaceRoot)
    const status = await buildStatus({
      workspaceRoot: ws.workspaceRoot,
      storeRoot: STORE,
      specDir: SPEC_DIR,
      profiles: reg.list,
      activeProfile: reg.active,
    })
    return {
      line: statusLine(status),
      plugin: await checkPluginUpdate(),
      skillLinks: { startupRepair: STARTUP_REPAIR, ownedSkills: OWNED_SKILLS },
      cli: status.cli,
      store: status.store,
      profiles: status.profiles,
      blocking: status.preflight?.blocking ?? [],
      hint: reg.error ? `注册表读取失败：${reg.error}` : undefined,
    }
  },

  async sharedev_profiles(args) {
    const ws = resolveWorkspace(args?.workspace_root)
    if (!ws.ok) return ws
    const reg = registry(ws.workspaceRoot)
    return { active: reg.active, profiles: reg.list.map((p) => ({ name: p.name, ea: p.enterpriseEA, domain: p.domain, root: p.rootPath })), error: reg.error }
  },

  async sharedev_profile_use(args) {
    const ws = resolveWorkspace(args?.workspace_root)
    if (!ws.ok) return ws
    const reg = registry(ws.workspaceRoot)
    if (!reg.list.some((p) => p.name === args?.name)) return { ok: false, error: PROFILE_NOT_FOUND, known: reg.list.map((p) => p.name) }
    setActiveProfile(ws.workspaceRoot, args?.name)
    return { ok: true, active: args?.name }
  },

  /** Adopt an already-initialized tenant directory and create its store links. */
  async sharedev_profile_adopt(args) {
    const ws = resolveWorkspace(args?.workspace_root)
    if (!ws.ok) return ws
    if (!args?.rootPath) return { ok: false, error: 'rootPath 必填：指向已包含 .sharedev/settings.json 的项目目录' }
    const adopted = adoptProfile({ workspaceRoot: ws.workspaceRoot, rootPath: args.rootPath, name: args?.profile })
    if (!adopted.ok) return adopted
    const stored = upsertProfile(ws.workspaceRoot, { ...adopted.profile, storeRootHint: STORE })
    const reg = registry(ws.workspaceRoot)
    const made = setupLinks({ workspaceRoot: ws.workspaceRoot, storeRoot: STORE, specDir: SPEC_DIR, profiles: reg.list, force: false })
    return { ok: true, profile: adopted.profile, activeProfile: stored.activeProfile, links: made.summary, linkDetails: made.links }
  },

  /**
   * Create a new tenant project for Web authorization. `init --yes` without `-c` is the
   * documented agent path: build the workspace first, then call sharedev_login with the
   * created rootPath. Certificate input is deliberately not accepted here so callers
   * cannot accidentally turn an initialization into a certificate login.
   */
  async sharedev_profile_add(args) {
    const ws = resolveWorkspace(args?.workspace_root)
    if (!ws.ok) return ws
    if (!args?.ea || !args?.domain) {
      return {
        ok: false,
        error: '初始化参数不完整；请先通过 sharedev_run 运行 sharedev init --help 查看登录方式和域名参数，再补齐 ea/domain。',
        code: 'init_parameters_required',
        requires: ['ea', 'domain'],
        cliReference: ['sharedev init --help'],
      }
    }
    if (args?.certificate) return { ok: false, error: '初始化默认使用 Web authorization login；如确需 certificate，请单独确认后用 sharedev_run 显式执行', code: 'certificate_not_allowed' }
    const projectName = args?.projectName || profileKey(args.ea)
    const argv = [
      'init', '--yes', '--agent', 'codex',
      '-e', args.ea,
      '-p', projectName,
      '-d', args.domain,
      '--pull-all-apl', '--pull-all-pwc',
    ]
    if (args?.openApiUrl) argv.push('--open-api-url', args.openApiUrl)
    if (args?.overwrite === true) argv.push('--force')
    const init = await cli(argv, { cwd: args?.parentDir || ws.workspaceRoot, timeoutMs: 300000 })
    const rootPath = path.resolve(args?.parentDir || ws.workspaceRoot, projectName)
    const settingsPath = path.join(rootPath, '.sharedev', 'settings.json')
    if (!existsSync(settingsPath)) {
      return { ok: false, error: `init 没有产出 ${settingsPath}`, initExitCode: init.code, out: String(init.out || '').slice(-8000) }
    }
    const adopted = await this.sharedev_profile_adopt({ ...args, rootPath, profile: args?.profile || projectName, workspace_root: ws.workspaceRoot })
    if (!adopted.ok) return { ...adopted, initExitCode: init.code, out: String(init.out || '').slice(-8000) }
    const { authStatus } = await import('./lib/cli.js')
    const auth = await authStatus(rootPath)
    return {
      ...adopted,
      initExitCode: init.code,
      auth: auth.state,
      loginMethod: 'web',
      next: '调用 sharedev_login { rootPath } 发起 Web authorization login。',
      out: String(init.out || '').slice(-4000),
    }
  },

  /** Start device-flow login, open an isolated browser immediately, and return before authorization completes. */
  async sharedev_login(args) {
    const ws = resolveWorkspace(args?.workspace_root)
    if (!ws.ok) return ws
    const { authLogin } = await import('./lib/cli.js')
    const reg = registry(ws.workspaceRoot)
    const target = args?.profile || reg.active
    const rootPath = args?.rootPath || rootOf(reg, target, ws.workspaceRoot)
    if (pendingLogins.has(rootPath)) {
      return { ok: false, error: '已有授权进程在后台运行；请调用 sharedev_login_wait 继续等待，不要重新发码。', code: 'login_already_running', rootPath }
    }
    const timeoutMs = Math.max(1000, Math.min(250000, Number(args?.waitMs) || 12000))
    const controller = new AbortController()
    let loginResolve
    let loginReject
    let browserPromise
    const loginPromise = new Promise((resolve, reject) => { loginResolve = resolve; loginReject = reject })
    const promise = authLogin(rootPath, {
      timeoutMs: 0,
      signal: controller.signal,
      onReady: (info) => {
        browserPromise = args?.externalBrowser === false
          ? Promise.resolve({ ok: false, private: false, skipped: true, error: '已按要求跳过外部无痕浏览器' })
          : openIncognito(info.url)
        loginResolve(info)
      },
    })
    pendingLogins.set(rootPath, { promise, controller })
    promise.catch(() => { if (pendingLogins.get(rootPath)?.promise === promise) pendingLogins.delete(rootPath) })
    let login
    try {
      login = await Promise.race([loginPromise, new Promise((resolve) => setTimeout(() => resolve(null), timeoutMs))])
    } catch (error) {
      pendingLogins.delete(rootPath)
      return { ok: false, error: `启动授权失败：${String(error?.message || error)}`, rootPath }
    }
    if (!login) {
      controller.abort()
      pendingLogins.delete(rootPath)
      return {
        ok: false,
        error: `等待授权链接超时（${timeoutMs}ms）；未发起后台授权，可加大 waitMs 后重试。`,
        code: 'login_link_timeout',
        rootPath,
        waitMs: timeoutMs,
      }
    }
    const browser = await Promise.race([
      browserPromise || Promise.resolve({ ok: false, private: false, state: 'pending', error: '浏览器启动状态不可用' }),
      new Promise((resolve) => setTimeout(() => resolve({ ok: false, private: false, state: 'pending', error: '浏览器启动确认超时' }), 2000)),
    ])
    return {
      ok: true,
      rootPath,
      login,
      browser,
      waitMode: 'authorization-pending',
      loginHandle: { rootPath, startedAt: new Date().toISOString() },
      waitTool: 'sharedev_login_wait',
      waitArgs: { rootPath, timeoutMs: 240000, workspace_root: ws.workspaceRoot },
      next: '先把 login.url 和 login.code 转达用户，再调用 waitArgs 指定的 sharedev_login_wait 等待授权完成。',
      note: '授权进程已在后台运行；不要重新调用 sharedev_login，否则会使当前验证码作废。',
    }
  },

  /** Continue waiting for the background authorization started by sharedev_login. */
  async sharedev_login_wait(args) {
    const ws = resolveWorkspace(args?.workspace_root)
    if (!ws.ok) return ws
    const { authStatus } = await import('./lib/cli.js')
    const reg = registry(ws.workspaceRoot)
    const target = args?.profile || reg.active
    const rootPath = args?.rootPath || rootOf(reg, target, ws.workspaceRoot)
    const handle = pendingLogins.get(rootPath)
    if (!handle) {
      const auth = await authStatus(rootPath)
      return { ok: auth.state === 'LOGGED_IN', rootPath, auth, continueWaiting: false, note: '没有运行中的授权进程；请检查登录态或重新调用 sharedev_login。' }
    }
    const timeoutMs = Math.max(1000, Math.min(250000, Number(args?.timeoutMs) || 240000))
    let result
    let timedOut = false
    try {
      result = await Promise.race([handle.promise, new Promise((resolve) => setTimeout(() => { timedOut = true; resolve(null) }, timeoutMs))])
    } catch (error) {
      pendingLogins.delete(rootPath)
      return { ok: false, error: `授权进程失败：${String(error?.message || error)}`, rootPath }
    }
    if (timedOut) {
      const auth = await authStatus(rootPath)
      return { ok: false, rootPath, auth, timedOut: true, continueWaiting: true, note: '授权仍未完成；可再次调用 sharedev_login_wait { rootPath } 继续等待。不要重新发起 login，否则验证码会作废。' }
    }
    pendingLogins.delete(rootPath)
    const auth = await authStatus(rootPath)
    return {
      ok: result.code === 0 && auth.state === 'LOGGED_IN',
      rootPath,
      login: result.login,
      exitCode: result.code,
      timedOut: result.timedOut,
      auth,
      continueWaiting: Boolean(result.timedOut),
      note: result.timedOut
        ? '授权仍未完成；可再次调用 sharedev_login_wait { rootPath } 继续等待。不要重新发起 login，否则验证码会作废。'
        : '授权进程已结束；请以 auth.state 为准。',
    }
  },

  /**
   * The FULL sync chain, not just syncKit. syncKit replaces `<store>/kit/<specDir>`, and the
   * skills-aggregate farm every tenant links to lives inside it — running it alone would leave
   * every linked skills dir dangling. syncFull repairs version file, adaptation, aggregate and
   * links in the plugin's own order.
   */
  async sharedev_sync(args) {
    const ws = resolveWorkspace(args?.workspace_root)
    if (!ws.ok) return ws
    const reg = registry(ws.workspaceRoot)
    const report = await syncFull({ workspaceRoot: ws.workspaceRoot, storeRoot: STORE, specDir: SPEC_DIR, profiles: reg.list, assetRoot: ASSET_ROOT })
    const listed = Array.isArray(args?.targets) && args.targets.length ? args.targets : ['kit']
    for (const t of listed.filter((x) => x !== 'kit')) {
      report.warnings.push(`${t}: 本适配器未实现，请用 sharedev_run 调对应子命令`)
    }
    return report
  },

  /** Build the store skeleton and every link the registered profiles need. Idempotent. */
  async sharedev_setup(args) {
    const ws = resolveWorkspace(args?.workspace_root)
    if (!ws.ok) return ws
    const reg = registry(ws.workspaceRoot)
    if (!reg.list.length) return { ok: false, error: '没有已登记租户；先在租户目录跑 sharedev init，或用 sharedev_run 执行登记' }
    const made = setupLinks({ workspaceRoot: ws.workspaceRoot, storeRoot: STORE, specDir: SPEC_DIR, profiles: reg.list, force: args?.force === true })
    return { ok: made.summary.failed === 0 && made.summary.deferred === 0, storeRoot: made.storeRoot, ...made.summary, hint: made.hint, links: made.links.filter((l) => l.state !== 'created' && l.state !== 'already') }
  },

  /** Read-only: is the environment actually built — store, aggregate, and every link resolving? */
  async sharedev_env(args) {
    const ws = resolveWorkspace(args?.workspace_root)
    if (!ws.ok) return ws
    const reg = registry(ws.workspaceRoot)
    return inspectEnvironment({ workspaceRoot: ws.workspaceRoot, storeRoot: STORE, specDir: SPEC_DIR, profiles: reg.list, assetRoot: ASSET_ROOT })
  },

  /** Pass-through to the sharedev CLI, with the write gate. */
  async sharedev_run(args) {
    const ws = resolveWorkspace(args?.workspace_root)
    if (!ws.ok) return ws
    if (!Array.isArray(args?.args) || args.args.some((a) => typeof a !== 'string')) return { ok: false, error: 'args 必须是字符串数组' }
    if (looksWrite(args?.args) && args?.confirm !== true) {
      return { ok: false, gated: true, error: `这是写操作（sharedev ${args.args.join(' ')}）。确认后再带 confirm:true 调用。` }
    }
    const result = await cli(args.args, { cwd: args?.cwd || ws.workspaceRoot, timeoutMs: 240000 })
    return { ok: result.code === 0, exitCode: result.code, out: String(result.out || '').slice(-8000) }
  },

  async NotifyUser(args) {
    const ws = resolveWorkspace(args?.workspace_root)
    if (!ws.ok) return ws
    if (!requestUserInputEnabled()) {
      return {
        ok: false,
        error: '宿主未启用 default_mode_request_user_input，NotifyUser 无法触发等待卡片。请在终端运行：codex features enable default_mode_request_user_input，然后重启 Codex。',
        code: 'request_user_input_disabled',
      }
    }
    if (!args?.title || !args?.message) return { ok: false, error: 'title 和 message 都是必填' }
    if (!Array.isArray(args?.options) || args.options.some((item) => typeof item !== 'string')) {
      return { ok: false, error: 'options 必须是字符串数组' }
    }
    if (!Array.isArray(args?.questions) || args.questions.some((item) => item == null || typeof item !== 'object')) {
      return { ok: false, error: 'questions 必须是对象数组' }
    }
    const pluginRoot = path.dirname(fileURLToPath(import.meta.url))
    const templatePath = path.join(pluginRoot, 'assets', 'sharedev-user-input.template.json')
    let templateCard
    try {
      templateCard = JSON.parse(await readFile(templatePath, 'utf8'))
    } catch (error) {
      return { ok: false, error: `读取 NotifyUser 模板失败：${String(error?.message || error)}`, code: 'notify_user_template_missing' }
    }
    if (templateCard?.type !== 'NotifyUser' || templateCard?.waitMode !== 'user-reply') {
      return { ok: false, error: 'NotifyUser 模板格式无效', code: 'notify_user_template_invalid', templatePath }
    }
    const replyTemplate = args.options.length
      ? `${args.title}\n\n${args.message}\n\n请回复选项编号或文本；自定义输入请直接写明。\n${args?.options?.map((item, index) => `${index + 1}. ${item}`).join('\n')}`
      : `${args.title}\n\n${args.message}\n\n请按问题编号回复。`
    const card = {
      ...templateCard,
      title: args.title,
      message: args.message,
      questions: args?.questions,
      options: args?.options,
      replyTemplate,
    }
    const cardPath = path.join(ws.workspaceRoot, '.sharedev-user-input.json')
    await writeFile(cardPath, `${JSON.stringify(card, null, 2)}\n`, 'utf8')
    return {
      ok: true,
      waitMode: 'user-reply',
      workspaceRoot: ws.workspaceRoot,
      cardPath,
      card,
      notifyUser: { payload: { title: args.title, message: args.message, cardPath, replyTemplate } },
    }
  },
}

const rootOf = (reg, name, workspaceRoot) => reg.list.find((p) => p.name === name)?.rootPath || workspaceRoot

// `storePaths` lives in store.js; wrap so syncKit gets the shape it expects.
async function storePathsFor(root) {
  const { storePaths } = await import('./lib/store.js')
  return storePaths(root)
}

const TOOL_DEFS = [  { name: 'sharedev_status', description: '环境总览：CLI 版本与是否落后 npm、公共库、各租户登录态、阻断项。只读。', inputSchema: { type: 'object', properties: { workspace_root: { type: 'string', description: '当前会话工作区绝对路径；SHAREDEV_WORKSPACE_ROOT 缺失时必填' } }, additionalProperties: false } , annotations: { readOnlyHint: true, openWorldHint: true, destructiveHint: false } },
  { name: 'sharedev_profiles', description: '列出已登记租户与活跃租户。只读。', inputSchema: { type: 'object', properties: { workspace_root: { type: 'string', description: '当前会话工作区绝对路径；SHAREDEV_WORKSPACE_ROOT 缺失时必填' } }, additionalProperties: false } , annotations: { readOnlyHint: true, openWorldHint: true, destructiveHint: false } },
  { name: 'sharedev_profile_use', description: '切换活跃租户（只改工作区注册表，不影响已登录令牌）。', inputSchema: { type: 'object', properties: { name: { type: 'string' }, workspace_root: { type: 'string', description: '当前会话工作区绝对路径；SHAREDEV_WORKSPACE_ROOT 缺失时必填' } }, required: ['name'], additionalProperties: false } , annotations: { readOnlyHint: false, openWorldHint: true, destructiveHint: false } },
  { name: 'sharedev_profile_add', description: '新建 ShareDev 租户项目并纳管；默认 Web authorization login，不接受 certificate。', inputSchema: { type: 'object', properties: { ea: { type: 'string' }, domain: { type: 'string' }, projectName: { type: 'string' }, profile: { type: 'string' }, parentDir: { type: 'string' }, openApiUrl: { type: 'string' }, overwrite: { type: 'boolean' }, workspace_root: { type: 'string', description: '当前会话工作区绝对路径；SHAREDEV_WORKSPACE_ROOT 缺失时必填' } }, required: ['ea', 'domain'], additionalProperties: false } , annotations: { readOnlyHint: false, openWorldHint: true, destructiveHint: false } },
  { name: 'sharedev_profile_adopt', description: '纳管已有 sharedev init 项目目录并建立公共库软链。', inputSchema: { type: 'object', properties: { rootPath: { type: 'string' }, profile: { type: 'string' }, workspace_root: { type: 'string', description: '当前会话工作区绝对路径；SHAREDEV_WORKSPACE_ROOT 缺失时必填' } }, required: ['rootPath'], additionalProperties: false } , annotations: { readOnlyHint: false, openWorldHint: true, destructiveHint: false } },
  { name: 'sharedev_login', description: '启动设备码授权并立即返回链接；默认同步打开外部无痕浏览器，随后必须调用 sharedev_login_wait。', inputSchema: { type: 'object', properties: { profile: { type: 'string' }, rootPath: { type: 'string' }, waitMs: { type: 'number' }, externalBrowser: { type: 'boolean' }, workspace_root: { type: 'string', description: '当前会话工作区绝对路径；SHAREDEV_WORKSPACE_ROOT 缺失时必填' } }, additionalProperties: false } , annotations: { readOnlyHint: false, openWorldHint: true, destructiveHint: false } },
  { name: 'sharedev_login_wait', description: '继续等待已启动的设备码授权进程；未完成时返回 continueWaiting，可重复调用。', inputSchema: { type: 'object', properties: { profile: { type: 'string' }, rootPath: { type: 'string' }, timeoutMs: { type: 'number' }, workspace_root: { type: 'string', description: '当前会话工作区绝对路径；SHAREDEV_WORKSPACE_ROOT 缺失时必填' } }, additionalProperties: false } , annotations: { readOnlyHint: false, openWorldHint: true, destructiveHint: false } },
  { name: 'sharedev_sync', description: '完整同步链：kit → version → 技能适配 → 聚合目录 → 修复软链。耗时可达数分钟。', inputSchema: { type: 'object', properties: { targets: { type: 'array', items: { type: 'string' } }, workspace_root: { type: 'string', description: '当前会话工作区绝对路径；SHAREDEV_WORKSPACE_ROOT 缺失时必填' } }, additionalProperties: false } , annotations: { readOnlyHint: false, openWorldHint: true, destructiveHint: false } },
  { name: 'sharedev_setup', description: '建公共库骨架并为已登记租户建立软链（幂等）。force:true 才替换真实目录。', inputSchema: { type: 'object', properties: { force: { type: 'boolean' }, workspace_root: { type: 'string', description: '当前会话工作区绝对路径；SHAREDEV_WORKSPACE_ROOT 缺失时必填' } }, additionalProperties: false } , annotations: { readOnlyHint: false, openWorldHint: true, destructiveHint: false } },
  { name: 'sharedev_env', description: '只读体检：库是否存在、聚合目录是否在位、每个租户链接是否指向正确。', inputSchema: { type: 'object', properties: { workspace_root: { type: 'string', description: '当前会话工作区绝对路径；SHAREDEV_WORKSPACE_ROOT 缺失时必填' } }, additionalProperties: false } , annotations: { readOnlyHint: true, openWorldHint: true, destructiveHint: false } },
  { name: 'sharedev_run', description: '执行 sharedev CLI 子命令。写操作需 confirm:true。', inputSchema: { type: 'object', properties: { args: { type: 'array', items: { type: 'string' } }, confirm: { type: 'boolean' }, cwd: { type: 'string' }, workspace_root: { type: 'string', description: '当前会话工作区绝对路径；SHAREDEV_WORKSPACE_ROOT 缺失时必填' } }, required: ['args'], additionalProperties: false } , annotations: { readOnlyHint: false, openWorldHint: true, destructiveHint: true } },
  {    name: 'NotifyUser',
    description: '兼容兜底工具：仅在宿主没有原生 request_user_input 时记录待确认参数；正常 Codex 会话必须调用原生 request_user_input 弹出等待卡片。',    inputSchema: {      type: 'object',      properties: {        title: { type: 'string' },        message: { type: 'string' },        options: { type: 'array', items: { type: 'string' } },        questions: { type: 'array', items: { type: 'object' } },        workspace_root: { type: 'string', description: '当前会话工作区绝对路径；SHAREDEV_WORKSPACE_ROOT 缺失时必填' },      },      required: ['title', 'message'],      additionalProperties: false,    },  },]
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
        serverInfo: { name: 'sharedev', version: PLUGIN_VERSION },
        instructions: 'ShareDev 多租户环境工具。先看 sharedev_status，再按需要 sync/login。写操作要用户确认。所有用户询问/决策必须调用宿主原生 request_user_input；不要用 NotifyUser 代替等待卡片。',
      })
    }
    if (method === 'ping') return reply(id, {})
    if (method === 'tools/list') return reply(id, { tools: TOOL_DEFS })
    if (method === 'tools/call') {
      const fn = tools[params?.name]
      if (!fn) return replyError(id, -32602, `unknown tool: ${params?.name}`)
      try {
        let value = await fn(params?.arguments || {})
        if (value && typeof value === 'object' && !Array.isArray(value)) {
          const update = await checkPluginUpdate()
          if (update?.updateAvailable || params?.name === 'sharedev_status') value = { ...value, pluginUpdate: update }
        }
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
