/**
 * The six model-facing tools.
 *
 * Action-dispatched on purpose: the sharedev CLI has 39 command groups and no structured
 * output, so wrapping all of them would only produce a worse shell. These six cover what
 * a model cannot determine on its own — what is installed, where the files really are,
 * which tenant is active, whether the environment is ready, which page can carry an
 * authorization tab — and deliberately offer no channel to push or deploy, which must pass
 * a skill's own HARD-GATEs.
 *
 * Long operations return a `jobId` instead of blocking, because the native
 * `job_output` / `job_list` / `job_kill` tools already read the same registry; there is no
 * reason to invent a second polling surface.
 *
 * @module dsh-sharedev/tools
 */

import path from 'node:path'
import { existsSync } from 'node:fs'

import { awaitJob, JOB_KIND, progress, startJob } from './jobs.js'
import { syncLoginFlows } from './login-flow.js'
import { loginEnvFor, tail } from './cli.js'
import { workspaceFacts, workspaceRootOf } from './facts.js'
import { jsonSafe } from './json-safe.js'

// Output schema must be RAW JSON Schema here: `ctx.tools.register` asserts
// `assertSupportedJsonSchema(output.schema)` verbatim, and `type: 'json'` is a
// defineTool-only DSL marker that the raw path never compiles (it failed the whole
// bundle fiber with "unsupported JSON schema"). `{}` is the annotation-only "any JSON
// value" schema — exactly what defineTool's compiler emits for the `json` marker.
const jsonOutput = { schema: {}, render: (_args, value) => [{ type: 'text', text: JSON.stringify(value, null, 2) }] }
const concurrent = () => true

/**
 * @param {object} ctx plugin context
 * @param {object} actions shared operations
 */
export function registerTools(ctx, actions) {
  // Register DIRECTLY on the apply context — 'tools' is in the bundle's inject list, so
  // ctx.tools is available here. A nested `ctx.inject(['tools'], …)` derived fiber never
  // runs in the live composition (its failure only reaches the invisible host stderr):
  // every tool-bearing bundle that works (browser-skill, tool-cordis) registers this way,
  // and this one was the only bundle whose tools never showed up.
  //
  // Every execute result passes through `jsonSafe`: the Remote boundary rejects nested
  // `undefined` (and other exotics) with "value is not lossless JSON", which used to kill
  // the *result* of actions whose effects had already succeeded (adopt/login/list/doctor
  // all shipped `note: undefined`-style fields). Sanitizing at this one seam covers the
  // six tools and any future action without chasing every optional field.
  for (const tool of [cliTool(actions), storeTool(ctx, actions), profileTool(ctx, actions),
    skillTool(ctx, actions), jobTool(ctx), browserTool(ctx, actions)]) {
    const execute = tool.execute
    ctx.tools.register({
      ...tool,
      async execute(args, exec) {
        return jsonSafe(await execute.call(this, args, exec))
      },
    })
  }
}

function cliTool(actions) {
  return {
    name: 'sharedev_cli',
    description: 'ShareDev CLI 本体的状态与维护。action: check（本机版本 + npm 最新版 + 是否需要更新，只读）、install（npm 全局安装或升级：写系统目录，必须先取得用户明确同意）、post-update（升级后的必做清单）。不要用本工具代跑任意 CLI 子命令：开发动作走对应 sharedev-* 技能。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        action: { type: 'string', enum: ['check', 'install', 'post-update'], required: true },
        version: { type: 'string', description: 'install 时锁定版本，默认 latest。' },
      },
      required: ['action'],
    },
    output: jsonOutput,
    isConcurrencySafe: concurrent,
    async execute(args) {
      if (args.action === 'check') return actions.cliCheck()
      if (args.action === 'install') return actions.cliInstall(args.version || 'latest')
      return actions.postUpdate()
    },
  }
}

function storeTool(ctx, actions) {
  return {
    name: 'sharedev_store',
    description: '公共库（kit 技能与 specs、产品文档链接、按租户分键的对象元数据）和项目软链的维护。action: status（环境体检，只读，含 preflight 阻断项与建议动作）、sync（targets: kit/docs/metadata/links/sources，默认全部；sources=拉取 APL/PWC 到项目工作树；耗时项走后台 job）、link（为 profile 建立软链；identical 条目带 force 自动转换并留底 store/.trash，真实定制目录只报告需确认）、pull-objects（逐对象拉元数据，绕开 --all 因服务端悬空引用整批失败的问题）、doctor（Step 10 验收：软链一致性 + 对象计数 + 反向不变量（settings/session 必须是真实文件）+ 磁盘形态（软链 KB 级/拷贝 MB 级）+ deliverables/gitignore/注册表字段，附非阻断的资源目录与 docs 引用三类计数）、unlock（释放残留锁）。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        action: { type: 'string', enum: ['status', 'sync', 'link', 'pull-objects', 'doctor', 'unlock'], required: true },
        profile: { type: 'string', description: 'profile 名；省略则用活跃 profile。metadata/link/pull-objects/doctor 需要它。' },
        targets: { type: 'array', items: { type: 'string', enum: ['kit', 'docs', 'metadata', 'links', 'sources'] }, description: 'sync 目标；link 仅接受 links。sources = 拉取 APL/PWC 源码到项目工作树。' },
        force: { type: 'boolean', description: 'link：向用户说明迁移方案并获确认后才带 force。' },
        objects: { type: 'array', items: { type: 'string' }, description: 'pull-objects 指定完整 apiName；默认取本地元数据清单（不要用被截断的 list 输出）。' },
        concurrency: { type: 'integer', description: 'pull-objects 并发数，默认 4。' },
        waitMs: { type: 'integer', description: 'sync 的同步等待上限；0（默认）立即返回 jobId。' },
        lock: { type: 'string', description: 'unlock 的锁名：kit 或 metadata:<profile>。' },
      },
      required: ['action'],
    },
    output: jsonOutput,
    isConcurrencySafe: concurrent,
    async execute(args, exec) {
      const ws = workspaceRootOf(ctx, exec)
      const { profiles, activeProfile, error } = actions.context(ws)
      if (error) return { ok: false, error }
      const profile = actions.pick(profiles, args.profile || activeProfile, activeProfile)
      if (profile && profile.ok === false) return profile

      switch (args.action) {
        case 'status': {
          const status = await actions.status(ws)
          return { ...status, activeProfile,
            hint: status.preflight.blocking.length ? '先清掉 preflight 阻断项再启动技能链' : '可以启动任意 sharedev-* 技能' }
        }
        case 'sync': {
          const targets = args.targets?.length ? args.targets : ['kit', 'docs', 'metadata', 'links']
          if (targets.some((t) => t !== 'kit' && t !== 'docs') && !profile) {
            return { ok: false, error: 'targets 含 metadata/links 时必须指定 profile', known: profiles.map((p) => p.name) }
          }
          if (args.waitMs && args.waitMs > 0) {
            const steps = []
            for (const target of targets) steps.push(await actions.syncOne(target, profile, ws, undefined, null))
            return { ok: steps.every((step) => step.ok !== false), steps, mode: 'sync-wait' }
          }
          const job = startJob(ctx, exec, {
            label: `sharedev store sync ${targets.join('+')}${profile?.name ? ` (${profile.name})` : ''}`,
            run: async (handle, signal) => {
              const steps = []
              for (const target of targets) {
                if (signal?.aborted) break
                steps.push(await actions.syncOne(target, profile, ws, signal, handle))
              }
              const failed = steps.filter((step) => step.ok === false)
              return { result: JSON.stringify({ steps, doneAt: new Date().toISOString() }, null, 2),
                failed: failed.length > 0, detail: failed.length ? `${failed.length} 个目标失败` : undefined }
            },
          })
          return job.error ? job : { ...job, next: 'kit 同步后，新技能在下个对话才进入 / 菜单（客户端 catalog 按会话缓存）' }
        }
        case 'link': {
          if (!profile) return { ok: false, error: 'link 需要 profile', known: profiles.map((p) => p.name) }
          const result = actions.link(ws, profile, { force: args.force === true })
          return result
        }
        case 'pull-objects': {
          if (!profile) return { ok: false, error: 'pull-objects 需要 profile', known: profiles.map((p) => p.name) }
          const job = startJob(ctx, exec, {
            label: `sharedev object pull (${profile.name})`,
            run: async (handle, signal) => {
              const outcome = await actions.pullObjectsFor(profile, {
                objects: args.objects,
                concurrency: args.concurrency,
                signal,
                onProgress: (info) => {
                  if (info.done % 10 === 0 || !info.ok) progress(handle, `${info.done}/${info.total} ${info.object}${info.ok ? '' : ' 失败'}`)
                },
              })
              return { result: JSON.stringify(outcome, null, 2), failed: outcome.ok !== true,
                detail: outcome.failed?.length ? `${outcome.failed.length} 个对象失败` : outcome.error }
            },
          })
          return job.error ? job : { ...job, note: '每个对象独立拉取，失败项带 CLI 原文错误，不影响其余对象' }
        }
        case 'doctor': {
          if (!profile) return { ok: false, error: 'doctor 需要 profile', known: profiles.map((p) => p.name) }
          return actions.doctor(ws, profile)
        }
        case 'unlock':
          return actions.unlockStore(args.lock)
        default:
          return { ok: false, error: `未知 action: ${args.action}` }
      }
    },
  }
}

function profileTool(ctx, actions) {
  return {
    name: 'sharedev_profile',
    description: '多租户环境管理：一个 DSH 工作区下的多个 ShareDev 项目互不干扰（各项目的 .sharedev/session.json 自持本租户令牌，本插件从不复制或代理令牌）。action: list（全部 profile 与登录态摘要）、adopt（纳管已 init 的目录并建链）、add（新建项目并 init）、login（浏览器设备码授权：返回链接与验证码后以后台作业事件等待授权结束，插件不代点；已 init 未纳管的项目可带 rootPath 直接发起）、status（登录态；probe:true 可探测自动续期，避免误判要重登）、switch（切活跃租户，只改工作区注册表，不重启插件）、remove（仅注销，store 元数据保留）。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        action: { type: 'string', enum: ['list', 'adopt', 'add', 'login', 'status', 'switch', 'remove'], required: true },
        profile: { type: 'string', description: 'profile 名。' },
        rootPath: { type: 'string', description: 'adopt/add 的项目目录；login 可选：项目已 init 但尚未纳管时，按此目录临时构建授权对象（不写注册表）。' },
        ea: { type: 'string', description: 'add：企业 EA。' },
        domain: { type: 'string', description: 'add：站点域名，默认沿用当前 profile 的域名。' },
        projectName: { type: 'string', description: 'add：项目名。' },
        probe: { type: 'boolean', description: 'status：对 EXPIRED_AUTO_REFRESH 做一次真实续期探测。' },
        waitMs: { type: 'integer', description: 'login 抓取授权链接的等待上限，默认 8000。' },
        externalBrowser: { type: 'boolean', description: 'login：用系统浏览器无痕/访客窗口打开授权链接（同网关多租户时默认启用），避开侧边栏共享分区。' },
      },
      required: ['action'],
    },
    output: jsonOutput,
    isConcurrencySafe: concurrent,
    async execute(args, exec) {
      const ws = workspaceRootOf(ctx, exec)
      const { profiles, activeProfile, error } = actions.context(ws)
      if (error) return { ok: false, error }

      switch (args.action) {
        case 'list':
          return actions.list(ws)
        case 'adopt': {
          if (!args.rootPath) return { ok: false, error: 'adopt 需要 rootPath' }
          const adopted = actions.adopt(ws, args.rootPath, args.profile)
          if (adopted.ok) syncLoginFlows(ctx, actions, { ...actions.context(ws), workspaceRoot: ws })
          return adopted
        }
        case 'add': {
          const added = await actions.add(ws, args)
          if (added.ok) syncLoginFlows(ctx, actions, { ...actions.context(ws), workspaceRoot: ws })
          return added
        }
        case 'login': {
          // rootPath always wins over the active profile. The device flow authorizes
          // whatever the CLI session lands on, so running it in the wrong project
          // directory silently binds ANOTHER tenant's token to this login (observed
          // 2026-12: second tenant on the same workspace got the first tenant's
          // session because `args.profile || activeProfile` picked it before the
          // rootPath branch could run).
          let profile
          if (args.rootPath) {
            const resolved = path.resolve(args.rootPath)
            const byRoot = profiles.find((p) => p.rootPath && path.resolve(p.rootPath) === resolved)
            if (byRoot) {
              // Same directory may be named explicitly; a different name for the same
              // directory is ambiguous and must be refused, not silently resolved.
              if (args.profile && args.profile !== byRoot.name) {
                return { ok: false,
                  error: `profile ${args.profile} 与 rootPath ${args.rootPath} 不一致：该目录已注册为 ${byRoot.name}`,
                  known: profiles.map((p) => p.name),
                  hint: '只传 rootPath（推荐），或只传已注册的 profile 名' }
              }
              profile = byRoot
            } else {
              // An explicitly named profile that is registered under a DIFFERENT
              // directory must be refused: silently deriving it for this directory
              // would run the device flow in the wrong tenant's name.
              const named = args.profile
                ? profiles.find((p) => p.name === args.profile || p.key === args.profile)
                : undefined
              if (named && path.resolve(named.rootPath) !== resolved) {
                return { ok: false,
                  error: `profile ${args.profile} 与 rootPath ${args.rootPath} 不一致：该 profile 已注册于 ${named.rootPath}`,
                  known: profiles.map((p) => p.name),
                  hint: '只传 rootPath（推荐），或只传与目录一致的已注册 profile 名' }
              }
              // Init-ed but unregistered: derive a candidate from the CLI settings
              // instead of dead-ending. Registration stays adopt's job; nothing is
              // written to the registry here.
              const candidate = actions.candidateProfile(ws, args.rootPath, args.profile)
              if (!candidate.ok) return { ...candidate, hint: '确认该目录已存在 .sharedev/settings.json（先跑 sharedev init）' }
              profile = candidate.profile
            }
          } else {
            profile = actions.pick(profiles, args.profile || activeProfile, activeProfile)
            if (!profile || profile.ok === false) {
              return { ok: false, error: profile?.error || 'login 需要有效 profile（未纳管的项目可传 rootPath 指向已 init 的项目目录）',
                known: profiles.map((p) => p.name), hint: '先 sharedev init 生成 <EA>/.sharedev/settings.json，再 login {rootPath}，或先 adopt 纳管' }
            }
          }
          syncLoginFlows(ctx, actions, { ...actions.context(ws), workspaceRoot: ws })
          // The per-tenant session.json (accessToken + refreshToken) IS the login state:
          // every CLI command runs with cwd = <EA> root and reads it. A valid or
          // refreshable session must never trigger a new device flow — that is the whole
          // point of per-project sessions (switching tenants needs no re-authorization).
          const existing = await actions.sessionState(profile)
          if (existing.state === 'LOGGED_IN') {
            return { ok: true, profile: profile.name, skipped: true, auth: 'LOGGED_IN',
              session: summarizeSession(existing.detail),
              browser: { state: 'none' }, waitMode: 'none',
              instruction: `${profile.name} 已有有效登录会话（<EA>/.sharedev/session.json），无需网页授权。可直接执行远程命令；如需强制重登先 sharedev_profile.logout。` }
          }
          if (existing.state === 'EXPIRED_AUTO_REFRESH') {
            const settled = await actions.sessionState(profile, { settle: true })
            if (!settled.reloginNeeded) {
              return { ok: true, profile: profile.name, skipped: true, refreshed: true, auth: settled.state,
                session: summarizeSession(settled.detail),
                browser: { state: 'none' }, waitMode: 'none',
                instruction: `${profile.name} 的会话已过期，但 refreshToken 自动续期成功（session.json），无需网页授权。` }
            }
          }
          // Same-gateway / same-registrable-domain hazard. The device page authorizes
          // whichever account the browser is signed into on the gateway, and the sidebar
          // Browser tab shares ONE Electron storage partition per workspace CWD with no
          // clear-site-data API — so it can never reach a second tenant on the same domain
          // and will silently re-bind the existing one. The fix is a CLEAN browser session:
          // the system browser's private/incognito window starts with no cookies, so the
          // human signs in as the target tenant there and the device code binds correctly.
          const sameDomainProfiles = profiles
            .filter((p) => p.name !== profile.name && sameLoginDomain(p.domain, profile.domain))
            .map((p) => ({ name: p.name, enterpriseEA: p.enterpriseEA || p.name, rootPath: p.rootPath }))
          // Clear any stale session in THIS project that belongs to a different tenant before
          // opening a fresh device flow (e.g. a prior mis-binding left ea=<other> here).
          const mismatched = actions.staleSessionEa ? await actions.staleSessionEa(profile) : null
          if (mismatched) await actions.logout(ws, profile.name)
          // Default to an external incognito window: it is the clean session that avoids the
          // sidebar's shared/poisoned partition, and works for a lone tenant too. Only an
          // explicit externalBrowser:false falls back to the sidebar tab.
          const started = await actions.beginLogin(ctx, exec, profile, { waitMs: args.waitMs ?? 12000, sameDomainProfiles, externalPrivate: args.externalBrowser !== false })
          if (mismatched && started && typeof started === 'object') started.clearedStaleEa = mismatched
          return started
        }
        case 'status':
          return actions.profileStatus(ws, args.profile, { probe: args.probe === true })
        case 'switch': {
          if (!args.profile) return { ok: false, error: 'switch 需要 profile', known: profiles.map((p) => p.name) }
          const result = actions.switch(ws, args.profile)
          if (!result.ok) return result
          // ── Verify the switch actually took, not just that the registry field changed ──
          // Layer 2: the target root's .sharedev/settings.json must be readable, so a later
          // command's DSH_ENTERPRISE_ROOT resolves to a real tenant workspace (not a stale/
          // deleted path). Report the resolved path as confirmed, not merely predicted.
          const root = result.profile.rootPath
          const settingsFile = path.join(root, '.sharedev', 'settings.json')
          result.switchCheck = {
            registry: result.activeProfile === args.profile,
            enterpriseRoot: root,
            settingsReadable: existsSync(settingsFile),
          }
          if (!result.switchCheck.settingsReadable) {
            result.warnings.unshift(`${args.profile} 的 ${settingsFile} 不可读：DSH_ENTERPRISE_ROOT 指向的目录可能已损坏`)
          }
          // Login state follows the tenant's own session.json (read from its rootPath by
          // every CLI command), so a switched-in tenant needs no re-authorization. An
          // auto-refreshable expiry is settled right here; only a dead session asks for
          // a device flow.
          const auth = await actions.sessionState(result.profile, { settle: true })
          // Layer 3: the session must name THIS enterprise. A session bound to another ea
          // (the same-gateway mis-binding) reads "LOGGED_IN" but is the wrong tenant — flag it.
          const mismatch = actions.tenantMismatch(result.profile)
          result.switchCheck.tenantBinding = mismatch ? `mismatch(${mismatch.actual})` : 'ok'
          if (auth.state === 'LOGGED_IN' || (auth.settled && !auth.reloginNeeded)) {
            result.session = summarizeSession(auth.detail)
            if (auth.settled) result.refreshed = true
            if (mismatch) {
              result.warnings.unshift(`切换目标 ${args.profile} 的会话实际属于 ${mismatch.actual}（与目标租户不符）：sharedev_profile.login 重登`)
            }
            return result
          }
          if (auth.state === 'NOT_LOGGED_IN' || auth.state === 'EXPIRED' || auth.reloginNeeded) {
            result.warnings.unshift(`${args.profile} 的会话不可用（session.json 缺失或已失效）：sharedev_profile.login`)
          }
          return result
        }
        case 'remove':
          return args.profile ? actions.remove(ws, args.profile) : { ok: false, error: 'remove 需要 profile', known: profiles.map((p) => p.name) }
        default:
          return { ok: false, error: `未知 action: ${args.action}` }
      }
    },
  }
}

function safeRead(ctx, jobId, exec) {
  try {
    return ctx.jobs.read(jobId, exec?.agent?.session?.id ?? exec?.agent?.id)
  } catch (error) {
    return { error: String(error?.message || error) }
  }
}

/**
 * A token-free identity summary of an auth-status result. `tokenLine` carries the expiry
 * wording ("valid until …"), never the token itself; the raw session.json fields stay
 * on disk and are never echoed into tool output.
 */
function summarizeSession(detail = {}) {
  const clean = (value) => (typeof value === 'string' && value ? value : undefined)
  return {
    user: clean(detail.user),
    loginMethod: clean(detail.loginMethod),
    environment: clean(detail.environment),
    token: clean(detail.tokenLine),
  }
}

/**
 * Login-session overlap between two workspace domains. The device page authorizes
 * whichever account the browser is currently signed into on the gateway, and the sidebar
 * browser shares one storage partition per workspace (no per-tab cookies, no clear API),
 * so two tenants overlap when they share the gateway host OR the registrable domain
 * (fxiaoke's SSO cookie scope is the registrable domain, which crosses environments).
 */
export function sameLoginDomain(a, b) {
  if (!a || !b) return false
  try {
    const left = loginHosts(a)
    const right = loginHosts(b)
    return left.some((host) => right.includes(host))
  } catch {
    return false
  }
}

/** All host names a domain can leave a login session on: its own host, the login gateway, and the registrable domain. */
function loginHosts(domain) {
  const url = new URL(String(domain), 'https://placeholder.invalid')
  const hosts = new Set([url.hostname.toLowerCase()])
  const env = loginEnvFor(url.href)
  if (env?.authBaseUrl) {
    try { hosts.add(new URL(env.authBaseUrl).hostname.toLowerCase()) } catch { /* skip */ }
  }
  const labels = url.hostname.toLowerCase().split('.')
  if (labels.length >= 2) hosts.add(labels.slice(-2).join('.'))
  return [...hosts]
}

function skillTool(ctx, actions) {
  return {
    name: 'sharedev_skill',
    description: 'sharedev 技能入口。action: read（读插件自带技能的完整正文，如 sharedev-init——该技能不进系统技能目录，必须经此读取）、list（公共库 kit 技能清单，按域分组，只读）、info（单个 kit 技能的描述、脚本与 references 路径）、start（先跑技能自带的 preflight，存在阻断项就拒绝启动并给出修复动作）、owner（只读：核对技能由哪份副本生效——防同名旧副本遮蔽）。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        action: { type: 'string', enum: ['read', 'list', 'info', 'start', 'owner'], required: true },
        name: { type: 'string', description: 'read/info/start：技能名，如 sharedev-init。' },
        need: { type: 'string', description: 'start：本次需求摘要。' },
      },
      required: ['action'],
    },
    output: jsonOutput,
    isConcurrencySafe: concurrent,
    async execute(args, exec) {
      if (args.action === 'read') {
        if (!args.name) return { ok: false, error: 'read 需要 name' }
        return actions.skillRead(args.name)
      }
      if (args.action === 'list') return actions.skillList()
      if (args.action === 'info') return args.name ? actions.skillInfo(args.name) : { ok: false, error: 'info 需要 name' }
      if (args.action === 'owner') return actions.skillProvenance({ cwd: workspaceRootOf(ctx, exec), agent: exec?.agent })
      if (!args.name) return { ok: false, error: 'start 需要 name' }
      return actions.skillStart(workspaceRootOf(ctx, exec), args.name, args.need)
    },
  }
}

/**
 * The sixth tool: the right-Sidebar browser channel.
 *
 * It exists for the case the plugin's own login path cannot cover — a skill that runs
 * `sharedev auth login` itself and is holding the URL. Opening and closing a tab is
 * presentation; the authorization page itself is untouched, and the tool never claims a
 * login succeeded.
 */
function browserTool(ctx, actions) {
  return {
    name: 'sharedev_browser',
    description: '在会话右侧 Sidebar 的浏览器 tab 里打开/关闭一个页面（目前用于设备码授权链接）。action: open（url 必填，来自 sharedev 命令自己打印的 https 授权链接；返回 state=opened 表示页面已确认开 tab）、close（用 open 返回的 requestId 关闭那个 tab）、status（通道与在线页面）。只接受形如设备码授权页（路径含 /oauth2.0/device 或带 userCode）且域名属于本机 CLI 已知登录网关的 https 链接，其余一律拒开（via: refused-url）；不代点授权页上的任何按钮，也不判断授权是否成功——授权结果只能由 sharedev auth status 证实。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        action: { type: 'string', enum: ['open', 'close', 'status'], required: true },
        url: { type: 'string', description: 'open：授权页完整 https URL。' },
        code: { type: 'string', description: 'open：设备验证码，写进 tab 的标签提示。' },
        domain: { type: 'string', description: 'open：官方域名，用于核对提示。' },
        requestId: { type: 'string', description: 'close：open 返回的 requestId。' },
      },
      required: ['action'],
    },
    output: jsonOutput,
    isConcurrencySafe: concurrent,
    async execute(args, exec) {
      const sessionId = exec?.agent?.session?.id ?? exec?.agent?.id
      if (args.action === 'status') return { ok: true, ...actions.browserChannelStatus() }
      if (args.action === 'open') {
        // The fence is built here from the workspace's active profile: a caller cannot widen it.
        const facts = workspaceFacts(ctx, actions, exec)
        return actions.openAuthTab(sessionId, { url: args.url, code: args.code, domain: args.domain }, facts.profile || undefined)
      }
      return actions.closeAuthTab(sessionId, args.requestId)
    },
  }
}

function jobTool(ctx) {
  return {
    name: 'sharedev_job',
    description: '本插件启动的后台作业（kit 同步、元数据拉取、CLI 安装、设备码授权）。action: list / read / wait / kill。这些 jobId 也可直接交给原生 job_output / job_list / job_kill（同一注册表）。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        action: { type: 'string', enum: ['list', 'read', 'wait', 'kill'], required: true },
        jobId: { type: 'string' },
        timeoutMs: { type: 'integer', description: 'wait 上限，默认 60000。' },
        reason: { type: 'string' },
      },
      required: ['action'],
    },
    output: jsonOutput,
    isConcurrencySafe: concurrent,
    async execute(args, exec) {
      const owner = exec?.agent?.session?.id ?? exec?.agent?.id
      if (args.action === 'list') {
        const jobs = (ctx.jobs?.list(owner) || []).filter((job) => String(job.kind || '') === JOB_KIND)
        return { ok: true, jobs: jobs.map((job) => ({ id: job.id, label: job.label, state: job.status, progress: job.progress, detail: job.detail })) }
      }
      if (!args.jobId) return { ok: false, error: `${args.action} 需要 jobId` }
      if (args.action === 'read') return { ok: true, ...safeRead(ctx, args.jobId, exec) }
      if (args.action === 'wait') {
        const outcome = await awaitJob(ctx, args.jobId, args.timeoutMs ?? 60000, exec)
        return { ok: outcome.state === 'completed', ...outcome }
      }
      return { ok: true, kill: ctx.jobs.kill(args.jobId, owner, args.reason || 'sharedev_job.kill') }
    },
  }
}

export { tail }
