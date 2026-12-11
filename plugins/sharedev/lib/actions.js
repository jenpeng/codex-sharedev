/**
 * Shared operations, called by both the `sharedev_*` tools and the `/sd` command plane.
 *
 * One implementation, two callers: a human pressing `/sd sync` and a model calling
 * `sharedev_store.sync` must never drift apart.
 *
 * @module dsh-sharedev/actions
 */

import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, statSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  authLogin, authLogout, authStatus, cli, cliEntry, downloadDocs, downloadMetadata, fullObjectNames,
  installedVersion, latestVersion, npmArgv, parseLoginOutput, probeRefresh, pullObjects,
  agentFor, authHosts, knownDomains, loginEnvFor, logoutUrlFor, pullSources, skillDescription, storeSkills, syncKit, tail,
} from './cli.js'
import { openIncognito, closeIncognito } from './external-browser.js'
import { buildStatus, preflightRoot, requiredLinks, runPreflight } from './audit.js'
import {
  contentSignature, copyTree, ensureStore, formatBytes, inspectPath, linkPath, listMetadataKeys, storePaths, unlock, withLock, writeKitVersion,
} from './store.js'
import { adoptProfile, profileKey, readRegistry, removeProfile, setActiveProfile, upsertProfile } from './profiles.js'
import { run as runProc } from './proc.js'
import { awaitJob, progress as jobProgress, startJob } from './jobs.js'
import { ASSET_SKILLS, OWNED_SKILLS, PROVIDER as OWNED_SKILL_PROVIDER, readSkillAsset } from './skills.js'
import { buildAdaptedSkillsAggregate, reconcileOneSkillsDir, refreshAllAdaptedSkills } from './skill-adapt.js'

/** @param {{storeRoot: string, specDir: string, objectPullConcurrency: number,
 *   commandTimeoutMs: number, loginTimeoutMs: number}} options */
export function makeActions(options) {
  const storeRoot = expand(options.storeRoot)
  const specDir = options.specDir || '.codex'
  const paths = storePaths(storeRoot)
  ensureStore(storeRoot)
  const state = { authorization: null, browser: null, browserRoutes: null, agents: null, skills: null, skillProvenance: null }

  function context(workspaceRoot) {
    const ws = path.resolve(workspaceRoot)
    const registry = readRegistry(ws)
    return { ws, profiles: registry.profiles, activeProfile: registry.activeProfile, error: registry.error }
  }

  function profileByName(profiles, wanted, activeName) {
    const name = wanted || activeName
    if (!name) return null
    const found = profiles.find((entry) => entry.name === name)
    if (found) return found
    return { ok: false, error: `未注册的 profile: ${name}`, known: profiles.map((entry) => entry.name) }
  }

  /**
   * Create every project→store link one profile needs.
   * A real directory holding data is never removed silently: it is reported as a
   * conflict until the caller confirms the migration with `force`.
   */
  function link(ws, profile, { force = false } = {}) {
    if (!profile || profile.ok === false) return { ok: false, error: profile?.error || 'link 需要有效 profile', created: [], already: [], repointed: [], converted: [], imported: [], forced: [], conflicts: [], skipped: [] }
    ensureStore(storeRoot)
    const items = requiredLinks(profile, storeRoot, profile.specDir || specDir, ws)
    const created = []
    const already = []
    const conflicts = []
    const skipped = []
    const repointed = []
    const converted = []
    const imported = []
    const forced = []
    for (let index = 0; index < items.length; index += 1) {
      // Reclassify against the live filesystem before deciding: an earlier iteration of this
      // same pass may have linked a parent (e.g. dev-metadata), and that changes what its
      // child path resolves to (dev-metadata/objects now resolves INTO the store). Stale
      // states produced a phantom "real-dir differs" conflict right after a good import.
      const current = requiredLinks(profile, storeRoot, profile.specDir || specDir, ws)[index]
      if (!current) { conflicts.push({ target: items[index].target, state: 'unknown', note: '无法重新解析链接状态' }); continue }
      const item = { ...items[index], ...current }
      items[index] = item
      if (item.state === 'ok') { already.push(item.target); continue }
      const sourceReady = existsSync(item.want)
      if (item.state === 'wrong-target') {
        // A symlink carries no data of its own: re-pointing it to the store is the fix.
        const made = linkPath(item.link, item.want, { force: true, backupRoot: paths.trash })
        if (made.state === 'created') repointed.push(item.target)
        else conflicts.push({ ...summarize(item), note: made.detail })
        continue
      }
      if (item.state === 'identical') {
        // Names and sizes matched; verify bytes before moving anything, because an edit can
        // preserve length. `unknown` (over budget) is treated as a difference: ask, don't act.
        const verified = contentSignature(item.link, item.want)
        if (verified.kind !== 'equal') {
          // A byte-level difference on a same-shaped tree is usually two generated pulls
          // whose rows sort differently, not a hand edit — but either way the migration
          // never destroys data: the original moves into store/.trash. A caller that passes
          // `force` has already explained the migration to the user, so refusing here made
          // the documented 「确认后带 force:true 重调 link」 contract a dead end (observed on
          // fktest10425: force was silently ignored and the same conflict returned forever).
          // `unknown` (the tree could not be fully verified) stays a conflict even under
          // force: never act blind on unverified content.
          if (verified.kind === 'different' && force) {
            const made = linkPath(item.link, item.want, { force: true, backupRoot: paths.trash })
            if (made.state === 'created') {
              converted.push(item.target)
              forced.push({ target: item.target, note: `字节级差异（比对 ${verified.files} 个文件后分叉）在 force 下转换，原件留底 store/.trash` })
            } else conflicts.push({ ...summarize(item), note: made.detail })
            continue
          }
          conflicts.push({ ...summarize(item), note: verified.kind === 'unknown'
            ? `内容过大未校验（${formatBytes(verified.bytes)}），需人工确认`
            : '名字与大小一致但内容不同（可能被原地编辑过）；确认迁移后带 force:true 重调 link' })
          continue
        }
        // Proven duplicate: swapping it for a link loses nothing and makes the store the
        // single refresh point, which is the whole purpose of the layout.
        const made = linkPath(item.link, item.want, { force: true, backupRoot: paths.trash })
        if (made.state === 'created') converted.push(item.target)
        else conflicts.push({ ...summarize(item), note: made.detail })
        continue
      }
      if (item.state === 'empty-dir') {
        if (!sourceReady) { already.push(item.target); continue }
        const made = linkPath(item.link, item.want, { force: true, backupRoot: paths.trash })
        if (made.state === 'created') converted.push(item.target)
        else conflicts.push({ ...summarize(item), note: made.detail })
        continue
      }
      if (item.state === 'real-dir' || item.state === 'real-file') {
        // A tenant's metadata region starts empty in the store, so the project's existing
        // pull is the only copy: importing it into the store key loses nothing.
        if (sourceReady === false && item.state === 'real-dir' && (item.entries || 0) > 0
          && item.target.startsWith('devMetadata')) {
          mkdirSync(path.dirname(item.want), { recursive: true })
          const files = copyTree(item.link, item.want)
          const made = linkPath(item.link, item.want, { force: true, backupRoot: paths.trash })
          if (made.state === 'created') imported.push({ target: item.target, files, into: item.want })
          else conflicts.push({ ...summarize(item), note: made.detail })
          continue
        }
        if (!force) { conflicts.push(summarize(item)); continue }
        const made = linkPath(item.link, item.want, { force: true, backupRoot: paths.trash })
        if (made.state === 'created') converted.push(item.target)
        else conflicts.push({ ...summarize(item), note: made.detail })
        continue
      }
      if (!sourceReady) { skipped.push({ target: item.target, reason: `公共库内还没有 ${item.want}` }); continue }
      const made = linkPath(item.link, item.want, { force, backupRoot: paths.trash })
      if (made.state === 'created') created.push(item.target)
      else if (made.state === 'already') already.push(item.target)
      else if (made.state === 'missing-source') skipped.push({ target: item.target, reason: made.detail })
      else conflicts.push({ ...summarize(item), note: made.detail })
    }
    return {
      ok: conflicts.length === 0,
      created,
      already,
      repointed,
      converted,
      imported,
      forced,
      conflicts,
      skipped,
      note: conflicts.length
        ? '这些是与公共库内容有差异的真实目录，可能含本地定制：不会被静默删除。内容一致（identical）的条目带 force:true 重调 link 即自动转换（原件留底 store/.trash）；仅真实定制目录（real-dir/real-file）需要先向用户说明迁移方案并取得确认。'
        : (converted.length || forced.length
          ? '重复目录已就地替换为软链（未删除任何数据：原件移入 store/.trash 留底）。'
          : undefined),
    }
  }

  function summarize(item) {
    return { target: item.target, link: item.link, state: item.state, note: item.note }
  }

  /** Verify the docs double-hop by opening real files, not by trusting existsSync. */
  function probeDocs(root) {
    if (!existsSync(root)) return { ok: false, root, groups: [], checked: 0, readable: 0, reason: '全局文档根不存在（先 docs download）' }
    const groups = readdirSafe(root).filter((name) => isDirectorySafe(path.join(root, name)))
    const files = []
    for (const group of groups) {
      for (const entry of readdirSafe(path.join(root, group))) {
        const dir = path.join(root, group, entry)
        if (!isDirectorySafe(dir)) continue
        for (const leaf of readdirSafe(dir)) {
          if (/\.(md|html|json)$/i.test(leaf)) { files.push(path.join(dir, leaf)); break }
        }
        if (files.length >= 3) break
      }
      if (files.length >= 3) break
    }
    const readable = files.filter((file) => {
      try {
        return statSync(file).size > 0
      } catch {
        return false
      }
    })
    return { ok: files.length === 0 || readable.length === files.length, root, groups, checked: files.length, readable: readable.length }
  }

  function doctor(ws, profile) {
    if (!profile || profile.ok === false) return { ok: false, error: profile?.error || 'doctor 需要有效 profile' }
    const items = requiredLinks(profile, storeRoot, profile.specDir || specDir, ws)
    const keyDir = paths.metadata(profile.key || profile.name)
    const objects = inspectPath(path.join(keyDir, 'objects'))
    // Step 10 acceptance beyond the link layer: reverse invariants (settings/session must
    // stay real files), disk shape (a linked spec tree is KB-sized, a copy carries MBs),
    // scaffold and gitignore, registry fields — plus two non-blocking reports.
    const acceptance = doctorAcceptance(ws, profile)
    return {
      ok: items.every((item) => item.state === 'ok' || item.state === 'identical')
        && (objects.entries || 0) > 0
        && acceptance.blocked.length === 0,
      autoConvergent: items.filter((item) => item.state === 'identical').map(summarize),
      links: items.map(summarize),
      dangling: items.filter((item) => item.state === 'missing' || item.state === 'wrong-target').map(summarize),
      realDirectories: items.filter((item) => item.state === 'real-dir' || item.state === 'real-file').map(summarize),
      metadata: { keyDir, objects: objects.entries || 0, bytes: formatBytes(objects.bytes || 0) },
      docs: probeDocs(paths.docsSource),
      storeKeys: listMetadataKeys(storeRoot),
      acceptance,
      resources: probeResources(profile),
      docsReferences: collectDocsReferences(ws, profile),
    }
  }

  /** One sync target; shared by the tool's job body and the `/sd sync` handler. */
  async function syncOne(target, profile, ws, signal, handle) {
    if (target === 'kit') {
      if (handle?.updateProgress) handle.updateProgress('拉取 kit 技能与 specs…')
      const result = await withLock(storeRoot, 'kit', async () => {
        const synced = await syncKit(paths, specDir, { timeoutMs: options.commandTimeoutMs * 2, signal })
        if (synced.ok) writeKitVersion(storeRoot, { version: synced.version, specDir, files: synced.files })
        return synced
      })
      // A kit sync REPLACES `<store>/kit/<specDir>`, which deletes the aggregated skills dir
      // the project symlinks to — leaving every `.dsh/skills` dangling. Rebuild it and
      // re-derive the adapted skill right here so a sync never breaks the served skills.
      if (result.ok) {
        try {
          if (handle?.updateProgress) handle.updateProgress('重建聚合技能目录与适配技能…')
          const assetRoot = state.skills?.assetRoot
          if (assetRoot) {
            const refresh = refreshAllAdaptedSkills({ kitSkillsDir: paths.kitSkills(specDir), assetRoot })
            const aggregate = buildAdaptedSkillsAggregate({
              aggregateDir: paths.kitSkillsAggregated(specDir),
              kitSkillsDir: paths.kitSkills(specDir),
              assetRoot,
              ownedSkills: ASSET_SKILLS,
            })
            const repaired = []
            for (const skillsDir of [path.join(ws, specDir, 'skills'), path.join(profile?.rootPath || ws, specDir, 'skills')]) {
              repaired.push({ skillsDir, ...reconcileOneSkillsDir(skillsDir, paths.kitSkillsAggregated(specDir), paths.kitSkills(specDir), ASSET_SKILLS) })
            }
            result.skillsReconciled = { refresh: refresh.ok, aggregate: aggregate.ok, dirs: repaired }
          }
        } catch (error) { result.skillsReconcileError = String(error?.message || error) }
      }
      return { target, ...result }
    }
    if (target === 'docs') {
      if (handle?.updateProgress) handle.updateProgress('下载产品文档（固定落 ~/.sharedev/docs）…')
      // `context()` never has a `.profile` field; resolve the active tenant explicitly.
      const { profiles, activeProfile } = context(ws)
      const root = profiles.find((entry) => entry.name === activeProfile)?.rootPath || ws
      return { target, ...(await downloadDocs(root)) }
    }
    if (target === 'metadata') {
      if (!profile) return { target, ok: false, error: 'metadata 需要同步目标 profile' }
      if (handle?.updateProgress) handle.updateProgress(`拉取 ${profile.name} 对象元数据…`)
      const keyDir = paths.metadata(profile.key || profile.name)
      mkdirSync(keyDir, { recursive: true })
      return { target, ...(await withLock(storeRoot, `metadata:${profile.name}`, () => downloadMetadata(profile.rootPath, keyDir, { signal }))) }
    }
    if (target === 'links') {
      if (!profile) return { target, ok: false, error: 'links 需要 profile' }
      return { target, ...link(path.resolve(ws), profile, { force: false }) }
    }
    if (target === 'sources') {
      if (!profile) return { target, ok: false, error: 'sources 需要 profile' }
      if (handle?.updateProgress) handle.updateProgress('拉取 APL 与 PWC 源码到项目工作树…')
      return { target, ...(await pullSources(profile.rootPath, { signal })) }
    }
    return { target, ok: false, error: `未知同步目标 ${target}` }
  }

  return {
    storeRoot,
    specDir,
    paths,
    context,
    pick: profileByName,
    link,
    doctor,
    probeDocs,
    syncOne,

    setAuthorization(service) { state.authorization = service },
    setBrowserChannel(channel, routes) { state.browser = channel; state.browserRoutes = routes || { available: false } },
    /** The `agents` registry, when the composition mounts it: names the initiating Session. */
    setAgentsService(service) { state.agents = service },
    /** What the bundle's own skill provider reported at mount. */
    setSkillRegistration(value) { state.skills = value || { registered: false, problems: ['未注册'] } },
    setSkillProvenance(fn) { state.skillProvenance = fn },
    /** Optional hook: reconcile skills-dir layout (per-skill symlinks, owned→assets). */
    setSkillReconcile(fn) { state.skillReconcile = typeof fn === 'function' ? fn : null },
    /** Run the reconcile hook for a workspace root, if one is registered. */
    reconcileSkills(workspaceRoot) {
      try { return state.skillReconcile ? state.skillReconcile(workspaceRoot) : undefined } catch { return undefined }
    },
    /**
     * Which copy of each owned skill the host catalog actually serves. Deliberately async and
     * on-demand: catalog discovery is workspace-sensitive, and ownership must be observed
     * rather than assumed — a stale same-named copy outranks the bundle and would otherwise
     * make the plugin's own definition silently dead.
     */
    async skillProvenance(options = {}) {
      const registration = state.skills || { registered: false }
      const base = {
        registered: Boolean(registration.registered),
        provider: registration.provider || 'dsh-sharedev',
        assetRoot: registration.assetRoot || null,
        bundleSkills: registration.skills || [],
        problems: registration.problems || [],
      }
      if (typeof state.skillProvenance !== 'function') return { ...base, ok: false, note: 'skills 服务不可用，无法核对生效副本' }
      // The mount snapshot travels with the lookup: an owned skill registered hidden in the
      // agent layer is deliberately absent from advertised catalogs, so the catalog read alone
      // cannot separate "hidden by design" from "never mounted". lib/skills.js needs the
      // registered names (and the asset root the links point into) to judge honestly.
      const live = await state.skillProvenance({
        ...options,
        bundleSkills: base.bundleSkills,
        ...(base.assetRoot ? { assetRoot: base.assetRoot } : {}),
      })
      return { ...base, ...live }
    },

    /**
     * Hosts an authorization URL may be opened against: every gateway the installed CLI
     * knows, plus this profile's own login gateway (its domain and any configured Open API
     * host). The Sidebar tab is only ever pointed at a device-flow page on one of these.
     */
    authAllowlist(profile) {
      const hosts = new Set(authHosts())
      for (const candidate of [profile?.domain, profile?.openApiUrl]) {
        if (!candidate) continue
        try { hosts.add(new URL(candidate).hostname.toLowerCase()) } catch { /* not a URL */ }
        const source = typeof candidate === 'string' && !candidate.startsWith('http') ? `https://${candidate}` : candidate
        const env = loginEnvFor(source)
        if (env?.authBaseUrl) {
          try { hosts.add(new URL(env.authBaseUrl).hostname.toLowerCase()) } catch { /* skip */ }
        }
      }
      return [...hosts]
    },

    /**
     * The Session that initiated the current call chain, or undefined (a settings-surface
     * login has no initiating agent, so it simply gets no tab). The registry arrives through
     * `setAgentsService`: it is not in this bundle's `inject`, and an undeclared service read
     * off `ctx` is a silent undefined rather than the service.
     */
    initiatorSessionId() {
      try {
        const agent = state.agents?.currentInitiator?.()
        const id = agent?.session?.id ?? agent?.id
        return typeof id === 'string' ? id : undefined
      } catch {
        return undefined
      }
    },

    /**
     * Ask the GUI page to open the Sidebar Browser tab on an authorization URL.
     * Best effort by design: no session, no page, or a refused address all return
     * `via: 'none' | 'unconfirmed'` and the caller keeps the link-in-chat path.
     */
    async openAuthTab(sessionId, info, profile) {
      const channel = state.browser
      if (!channel || !sessionId || !info?.url) return { ok: false, via: 'none' }
      // When the login goes to an external incognito window (same-domain tenant, or the
      // caller asked for an external browser), do NOT also open a sidebar tab: it shares the
      // poisoned partition and would re-authorize the wrong tenant alongside the external one.
      if (info?.skipTab) return { ok: false, via: 'external', note: '改用系统浏览器无痕窗口，未开侧边栏 tab' }
      // Arm the page's poll for roughly the lifetime of this device flow, so the command is
      // picked up in seconds rather than at the idle cadence.
      channel.arm?.(sessionId, options.loginTimeoutMs)
      // Same-gateway tenant present → have the tab sign out of the gateway first (clean
      // partition), then load the device page. Without this the device page re-binds the
      // tenant already signed in (the sidebar partition never clears cookies).
      const preLogoutUrl = info.sameDomain ? (logoutUrlFor(profile?.domain) || undefined) : undefined
      return channel.openTab(sessionId, { ...info, preLogoutUrl, allowedHosts: info.allowedHosts || this.authAllowlist(profile) })
    },

    closeAuthTab(sessionId, requestId) {
      const channel = state.browser
      if (!channel || !sessionId || !requestId) return { ok: false, via: 'none' }
      return channel.closeTab(sessionId, requestId)
    },

    browserChannelStatus() {
      if (!state.browser) return { available: false, reason: '通道未初始化' }
      const routes = state.browserRoutes || {}
      if (!routes.available) return { available: false, reason: routes.reason || '路由未注册', ...state.browser.status() }
      return { available: true, routes: routes.paths || [], ...state.browser.status() }
    },

    // ── cli ───────────────────────────────────────────────────────────────────
    async cliCheck() {
      const local = await installedVersion()
      const remote = await latestVersion(process.cwd())
      const needsUpdate = Boolean(local && remote.ok && remote.version && remote.version !== local)
      let entry = null
      try {
        entry = cliEntry()
      } catch { /* unreadable */ }
      return {
        ok: true,
        installed: Boolean(local),
        local,
        latest: remote.version ?? null,
        needsUpdate,
        entry,
        lookupError: remote.ok ? undefined : remote.error,
        note: needsUpdate ? '升级是系统级变更：需用户明确同意后再调 install。' : undefined,
      }
    },

    cliInstall(spec = 'latest') {
      return runProc({ argv: npmArgv(['install', '-g', `@share-crm/sharedev-cli@${spec}`]) },
        { cwd: process.cwd(), timeoutMs: 300000 })
        .then((result) => Promise.all([result, installedVersion()]))
        .then(([result, version]) => ({ ok: result.code === 0, exitCode: result.code, version, raw: tail(result.out, 1500) }))
    },

    postUpdate() {
      return {
        ok: true,
        reinitRequired: true,
        next_actions: [
          'sharedev_store.sync {targets:["kit"]} 刷新技能与 specs',
          '若 kit 结构变化：cd $DSH_ENTERPRISE_ROOT && sharedev init -e . -p .',
          '本地定制技能不受影响：公共库只存 kit 产物，项目侧是软链而非副本',
        ],
        note: 'CLI 无 --json：判定基于目录与文件事实，不解析命令输出结构。',
      }
    },

    // ── store ─────────────────────────────────────────────────────────────────
    status(workspaceRoot, extra = {}) {
      const { profiles, activeProfile } = context(workspaceRoot)
      return buildStatus({ workspaceRoot: path.resolve(workspaceRoot), storeRoot, specDir, profiles, activeProfile, ...extra })
    },

    async pullObjectsFor(profile, { objects, concurrency, signal, onProgress } = {}) {
      const names = objects?.length ? objects : (await fullObjectNames(profile.rootPath)).names
      if (!names.length) return { ok: false, error: '拿不到完整对象名清单（元数据目录为空？先 sync metadata）' }
      const keyDir = paths.metadataObjects(profile.key || profile.name)
      mkdirSync(keyDir, { recursive: true })
      const outcome = await withLock(storeRoot, `metadata:${profile.name}`, () => pullObjects({
        cwd: profile.rootPath,
        keyDir,
        objects: names,
        concurrency: concurrency ?? options.objectPullConcurrency,
        timeoutMs: options.commandTimeoutMs,
        signal,
        onProgress,
      }))
      return { ...outcome, strategy: 'per-object（不用 --all：服务端悬空引用会让整批退出码 1 且零产出）' }
    },

    // ── profile ───────────────────────────────────────────────────────────────
    async list(workspaceRoot) {
      const { ws, profiles, activeProfile, error } = context(workspaceRoot)
      if (error) return { ok: false, error }
      const rows = []
      for (const profile of profiles) {
        const auth = existsSync(profile.rootPath) ? await authStatus(profile.rootPath) : { state: 'ROOT_MISSING', detail: {} }
        rows.push({
          name: profile.name,
          ea: profile.enterpriseEA,
          domain: profile.domain,
          root: profile.rootPath,
          active: profile.name === activeProfile,
          auth: auth.state,
          user: auth.detail.user || '',
          method: auth.detail.loginMethod || '',
        })
      }
      return { ok: true, workspaceRoot: ws, activeProfile, profiles: rows,
        hint: rows.length ? undefined : '尚无 profile：adopt 纳管已有项目，或 add 新建' }
    },

    adopt(workspaceRoot, rootPath, name) {
      const { ws } = context(workspaceRoot)
      const adopted = adoptProfile({ workspaceRoot: ws, rootPath, name })
      if (!adopted.ok) return adopted
      const profile = { ...adopted.profile, storeRootHint: storeRoot }
      const stored = upsertProfile(ws, profile)
      // Never force on adopt: a real directory holding project data is reported, not moved.
      const links = link(ws, profile, { force: false })
      // link() makes skills dirs whole-dir symlinks again; re-assert the per-skill layout so
      // the plugin-owned skill resolves to the adapted asset, not the store's native copy.
      try { state.skillReconcile?.(ws) } catch { /* advisory */ }
      return { ok: true, profile, activeProfile: stored.activeProfile, links,
        note: links.conflicts.length ? 'identical 条目带 force:true 重调 link 即自动转换；真实定制目录需确认迁移方案' : undefined }
    },

    /**
     * Build a login-capable profile object from a directory that `sharedev init` already
     * produced, WITHOUT registering it. A first-run login happens exactly between init and
     * adopt, when the registry is still empty — and refusing to start the device flow there
     * forced the runbook onto a hand-rolled CLI background job (observed on fktest10425).
     * The device flow only needs rootPath/key; adoption stays a separate, explicit step.
     */
    candidateProfile(workspaceRoot, rootPath, name) {
      const { ws } = context(workspaceRoot)
      const adopted = adoptProfile({ workspaceRoot: ws, rootPath, name })
      if (!adopted.ok) return adopted
      return { ok: true, profile: { ...adopted.profile, storeRootHint: storeRoot } }
    },

    /**
     * Create a new tenant project.
     *
     * `sharedev init -p <name>` creates the folder **relative to the working directory**,
     * so init runs in the workspace with the project name as `-p`, and the resulting root is
     * `<parent>/<name>`. Pre-creating that leaf and running init inside it would nest the
     * workspace one level deeper (verified: `/tmp/EA_x/EA_x/.sharedev/settings.json`).
     */
    async add(workspaceRoot, input) {
      const { ws, profiles, activeProfile } = context(workspaceRoot)
      const current = profiles.find((entry) => entry.name === activeProfile) || null
      if (!input.ea) return { ok: false, error: 'add 需要 ea（企业 EA）；项目名默认用 EA，可用 projectName 指定' }
      // `init --yes` skips the CLI's own interactive domain picker, so the plugin must
      // present the same list; silently defaulting a domain would create a tenant that
      // cannot log in (an unregistered host has no login environment mapping).
      if (!input.domain && !input.openApiUrl) {
        return { ok: false, requires: 'domain', error: '请选择企业域名', choices: domainChoices(current?.domain) }
      }
      const plan = planInit({ ws, ea: input.ea, parent: input.parentDir, projectName: input.projectName,
        domain: input.domain, currentDomain: current?.domain, openApiUrl: input.openApiUrl })
      if (!plan.domain) return { ok: false, requires: 'domain', error: '域名无效', choices: domainChoices(current?.domain) }
      if (!plan.openApiUrl && !loginEnvFor(plan.domain)) {
        return { ok: false, requires: 'openApiUrl',
          error: `${plan.domain} 不在 CLI 的登录环境映射表里：这类自定义域名必须同时提供 openApiUrl，否则无法登录`,
          choices: domainChoices(current?.domain) }
      }
      if (existsSync(path.join(plan.rootPath, '.sharedev', 'settings.json'))) {
        return { ok: false, error: `${plan.rootPath} 已是一个 ShareDev 工作区；要覆盖请加 overwrite:true，或换个项目名`, hint: plan.rootPath }
      }
      const init = await cli(initArgv({
        ea: input.ea, domain: plan.domain, projectName: plan.projectName, specDir,
        openApiUrl: plan.openApiUrl, pullAllApl: true, pullAllPwc: true,
        certificate: input.certificate, developerName: input.developerName, developerMobile: input.developerMobile,
        force: input.overwrite === true,
      }), { cwd: plan.parent, timeoutMs: options.commandTimeoutMs * 2 })
      if (!existsSync(path.join(plan.rootPath, '.sharedev', 'settings.json'))) {
        return {
          ok: false,
          error: `init 没有产出 ${plan.rootPath}/.sharedev/settings.json`,
          hint: 'CLI 的 init 可能仍在等输入：请在终端跑一次 sharedev init，再用 adopt 纳管',
          initExitCode: init.code,
          initTail: tail(init.out, 600),
        }
      }
      // Project skeleton the kit skills assume. The CLI creates `tenant-config/` and
      // `pwc/` while pulling, and `package/fx/...` only when APL code is written, but
      // nothing creates `deliverables/`, which sharedev-auto documents as the output
      // location for PRD/ARCH/TASKS documents. Pre-create it so a first run does not
      // depend on the agent guessing the path.
      const scaffold = ensureScaffold(plan.rootPath)
      const adopted = adoptProfile({ workspaceRoot: ws, rootPath: plan.rootPath, name: input.profile || profileKey(input.ea) })
      if (!adopted.ok) return { ok: false, error: adopted.error, initExitCode: init.code, initTail: tail(init.out, 400) }
      const profile = { ...adopted.profile, storeRootHint: storeRoot }
      const stored = upsertProfile(ws, profile)
      return {
        ok: init.code === 0,
        profile,
        created: plan.rootPath,
        scaffold,
        initExitCode: init.code,
        activeProfile: stored.activeProfile,
        links: link(ws, profile, { force: false }),
        auth: await authStatus(plan.rootPath),
        // init writes settings without contacting the server, so a wrong EA is not caught here.
        eaVerified: false,
        next: '登录并跑一条远程命令后才能确认 EA 是否真实存在：sharedev_profile.login → status',
        tail: tail(init.out, 500),
      }
    },

    /**
     * One tenant's login state as the tool layer should see it. The per-tenant
     * `.sharedev/session.json` (accessToken + refreshToken) IS the login state — every
     * CLI command reads it from the profile root — so this is the seam both the login
     * short-circuit and the switch auto-refresh go through, and the seam tests stub.
     * With `settle: true` an auto-refreshable expiry is probed once (a cheap remote read
     * uses the refreshToken) instead of being reported as ambiguous.
     */
    async sessionState(profile, { settle = false } = {}) {
      const base = await authStatus(profile.rootPath)
      if (base.state === 'EXPIRED_AUTO_REFRESH' && settle) {
        const settled = await probeRefresh(profile.rootPath)
        return { state: settled.state, detail: settled.detail, settled: true, reloginNeeded: settled.reloginNeeded, raw: settled.raw }
      }
      return { state: base.state, detail: base.detail, settled: false, reloginNeeded: false, raw: base.raw }
    },

    /**
     * The `ea` a project's `.sharedev/session.json` currently holds, when it differs from
     * that profile's own enterpriseEA — i.e. a stale/mis-bound login left behind in this
     * project. Returns null when absent or matching. Used to clear it before a fresh flow.
     */
    staleSessionEa(profile) {
      const ea = readSessionEa(profile.rootPath)
      const want = String(profile.enterpriseEA || profile.name || '').trim()
      return ea && want && ea !== want ? ea : null
    },

    /** {expected, actual} when the tenant's own session.json names a different enterprise. */
    tenantMismatch(profile) {
      return detectTenantMismatch(profile.rootPath, profile.enterpriseEA || profile.name)
    },

    login(profile, hooks = {}) {
      return authLogin(profile.rootPath, {
        timeoutMs: options.loginTimeoutMs,
        signal: hooks.signal,
        onReady: hooks.onReady,
      }).then(async (result) => {
        const auth = await authStatus(profile.rootPath)
        const end = describeLoginEnd(result)
        const okBase = result.code === 0 && auth.state !== 'NOT_LOGGED_IN'
        // Tenant-binding guard: the device flow authorizes whatever account the browser is
        // signed into, so a same-gateway login can succeed yet land on a DIFFERENT tenant.
        // Read what actually got written and, if it names another enterprise, log it out so
        // the wrong session never lingers in this project, and report the mismatch loudly.
        let tenantMismatch = null
        if (okBase) {
          tenantMismatch = detectTenantMismatch(profile.rootPath, profile.enterpriseEA)
          if (tenantMismatch) {
            try { await authLogout(profile.rootPath) } catch { /* best effort */ }
          }
        }
        return {
          ok: okBase && !tenantMismatch,
          exitCode: result.code,
          endedBy: end.endedBy,
          retryable: end.retryable,
          login: parseLoginOutput(result.out),
          auth: tenantMismatch ? 'TENANT_MISMATCH' : auth.state,
          tenantMismatch,
          raw: tail(result.out, 400),
        }
      })
    },

    /**
     * Start a device-flow login as a background job and return the link immediately.
     *
     * A blocking wait is wrong here: the CLI polls until the human finishes in the browser,
     * so the code would only reach the user after it had already expired. The job stream
     * carries the link as soon as the CLI prints it, and the caller confirms later with
     * `profileStatus`.
     *
     * Two things the caller must know, because both replace manual steps:
     *  - `browser` reports whether the authorization URL also reached the right Sidebar as a
     *    Browser tab (see lib/browser-channel). The tab is opened from the Host side and
     *    closed by the job the moment the login settles.
     *  - The job's completion is the authorization result: the harness notifies the session
     *    when a background job settles, so the caller waits for that notification instead of
     *    polling the page or asking the human to confirm. Success is still only claimed after
     *    `sharedev auth status` says logged in.
     */
    async beginLogin(ctx, exec, profile, { waitMs = 12000, sameDomainProfiles = [], externalPrivate = true } = {}) {
      const sessionId = exec?.agent?.session?.id
      let tab = null
      let tabPromise = null
      let external = null
      // The close is queued by whoever settles last: a device flow whose tab confirmation
      // arrives after the CLI already exited must still retire the tab it eventually opened.
      const retireTab = (opened) => {
        if (opened?.requestId) this.closeAuthTab(sessionId, opened.requestId)
      }
      const job = startJob(ctx, exec, {
        label: `sharedev auth login (${profile.name})`,
        run: (handle, signal) => this.login(profile, {
          signal,
          onReady: (info) => {
            jobProgress(handle, `授权链接 ${info.url} 验证码 ${info.code}`)
            // Prefer a fresh external browser (incognito) when the caller asks for it or a
            // same-gateway tenant would otherwise poison the sidebar partition. The sidebar
            // tab is best-effort and only a courtesy surface; the external incognito window
            // is what actually lets a second same-domain tenant sign in.
            const preferExternal = externalPrivate || sameDomainProfiles.length > 0
            if (preferExternal) {
              external = (options.openBrowser || openIncognito)(info.url)
              jobProgress(handle, '已在系统浏览器的无痕/访客窗口打开授权链接。')
            }
            tabPromise = this.openAuthTab(sessionId, { ...info, sameDomain: sameDomainProfiles.length > 0, skipTab: preferExternal }, profile).then((opened) => {
              tab = opened
              if (!preferExternal) {
                jobProgress(handle, opened?.ok
                  ? '授权页已在右侧 Sidebar 浏览器 tab 打开；页面上的授权按钮仍需你亲自点击。'
                  : `未在侧边栏自动打开（${opened?.via || 'none'}），请手动打开授权链接。`)
              }
              return opened
            }).catch(() => { tab = null; return null })
          },
        }).then((result) => {
          // Close whenever the open was at least enqueued: the page retires only a tab it
          // actually opened, so an unconfirmed open cannot leak a hanging authorization page.
          // When the open has not landed yet, its own settlement performs the close.
          if (tabPromise && tab === null) void tabPromise.then(retireTab).catch(() => null)
          else retireTab(tab)
          // Retire the external incognito window now that the device flow has settled: the
          // code is redeemed (or expired), so the isolated browser + throwaway profile are
          // done. Never leaves a stray window on the user's desktop.
          if (external) {
            void Promise.resolve(external).then((ext) => {
              if (ext?.id) { try { closeIncognito(ext.id) } catch { /* best effort */ } }
            }).catch(() => null)
          }
          return {
            result: JSON.stringify(result, null, 2),
            failed: !result.ok,
            detail: result.endedBy === 'timeout'
              ? '等待超时（插件预算）：设备码可能已被吊销，重跑 login 取新码'
              : undefined,
          }
        }),
      })
      if (job.error) return { ok: false, error: job.error }
      const login = await this.peekLoginLink(ctx, job.jobId, exec, waitMs)
      // The open usually settles during peekLoginLink; give it one bounded extra wait so the
      // reported state is a fact and not a guess. It is never a precondition for continuing.
      if (tabPromise && tab === null) {
        await Promise.race([tabPromise, new Promise((resolve) => setTimeout(resolve, 2500))])
      }
      // Resolve the incognito launch result (already fired); do not block longer than a beat.
      const ext = external
        ? await Promise.race([external, new Promise((resolve) => setTimeout(() => resolve({ ok: false, private: false, error: '启动超时' }), 2000))])
        : null
      return {
        ok: true,
        ...job,
        profile: profile.name,
        login,
        externalBrowser: ext,
        browser: {
          // Report the last thing the job told us; the open may still be in flight when
          // this returns, which is exactly `pending` — the tab is not a precondition.
          state: tab ? (tab.ok ? 'opened' : tab.via || 'none') : 'pending',
          note: tab?.note,
        },
        // Same-domain different-tenant hazard: the device page authorizes whichever
        // account the browser is already signed into on this gateway host, so the
        // human must switch to THIS tenant's account before entering the code.
        sameDomainNote: sameDomainProfiles.length
          ? `同登录网关/同主域租户提醒：本工作区还有 ${sameDomainProfiles.map((p) => `${p.name}/${p.enterpriseEA} @ ${p.rootPath}`).join('、')}。侧边栏浏览器与它们共用同一存储分区、无法清 cookie，因此本次改用【系统浏览器的无痕/访客窗口】打开授权链接——无痕窗口是全新会话，请在其中用本工程租户（${profile.enterpriseEA || profile.name}）的账号登录后输码。`
          : undefined,
        instruction: login?.url
          ? `授权链接：${login.url}；设备验证码 ${login.code}，核对地址栏域名为 ${login.domain}。验证码有效期很短，拿到后请尽快完成；不要转发链接或验证码。${sameDomainProfiles.length ? `⚠️ 本工作区存在同登录网关/同主域的其他租户（${sameDomainProfiles.map((p) => p.enterpriseEA || p.name).join('、')}），侧边栏浏览器共用分区、无法清 cookie。${ext?.ok && ext.private ? '已在系统浏览器（' + ext.browser + '）的无痕窗口打开授权页，请在其中用本工程租户（' + (profile.enterpriseEA || profile.name) + '）的账号登录后输码。' : '请用【系统浏览器无痕/访客窗口】打开上面的链接，用本工程租户（' + (profile.enterpriseEA || profile.name) + '）的账号登录后输码。'}${ext?.ok && !ext.private ? '（未检测到 Chromium 浏览器，已用系统默认浏览器，可能带旧登录态）' : ''}` : ''}${sameDomainProfiles.length ? '' : (tab?.ok ? '授权页已由插件在本会话右侧 Sidebar 的浏览器 tab 打开。' : '未能确认侧边栏浏览器 tab 已打开，请把链接与验证码转达用户，由用户手动打开。')}若授权页在登录页与设备页之间反复刷新（open.fxiaoke.com 网关已知问题：returnUrl 被降级为 http 导致回环），用无痕窗口重试——CLI 在服务端轮询，授权在哪个浏览器完成都有效。`
          : '未抓到授权链接：用 sharedev_job.read 看原始输出，或重跑 login。',
        // The job settles when the human finishes; the harness delivers that as a completion
        // notice. Verify, do not assume: an exit 0 alone is not proof of a usable session.
        waitMode: 'job-completion',
        onJobComplete: `执行 sharedev auth status 复核：已登录 → 把状态原样回显并继续下一步；仍未登录 → 如实报告并重新发起授权，不得谎称已登录。`,
        confirmWith: `sharedev_profile.status {profile:"${profile.name}"}`,
      }
    },

    /** Read the job's early output until the device URL appears, then stop waiting. */
    async peekLoginLink(ctx, jobId, exec, budgetMs) {
      const deadline = Date.now() + Math.max(0, budgetMs)
      for (;;) {
        let text = ''
        try {
          const owner = exec?.agent?.session?.id ?? exec?.agent?.id
          const read = ctx.jobs.read(jobId, owner)
          text = (read?.chunks || []).map((chunk) => (typeof chunk === 'string' ? chunk : chunk.text || '')).join('')
        } catch (error) {
          return parseLoginOutput(String(error?.message || error))
        }
        const parsed = parseLoginOutput(text)
        if (parsed.code) return parsed
        if (Date.now() >= deadline) return parsed.url ? parsed : null
        await new Promise((resolve) => setTimeout(resolve, 400))
      }
    },

    async beginAuthorization(profile) {
      const service = state.authorization
      if (!service) return { ok: false, via: 'none', error: 'authorization 服务不可用' }
      const key = credentialKey(profile)
      const entry = service.describe?.(key)
      if (!entry) return { ok: false, via: 'none', key, error: '该 profile 的授权流尚未注册' }
      if (entry.inFlight) return { ok: true, via: 'authorization', state: 'in-flight', note: '该 profile 已有一个 attempt 正在等待用户授权。' }
      const notices = []
      try {
        const outcome = await service.begin({
          key,
          method: entry.methods?.[0]?.id,
          interaction: { notify: (notice) => notices.push(notice), prompt: async () => '' },
        })
        return { ok: outcome?.status === 'authorized', via: 'authorization', status: outcome?.status, notices }
      } catch (error) {
        return { ok: false, via: 'authorization', error: String(error?.message || error), notices }
      }
    },

    /**
     * Clear one profile's workspace login state and verify with a fresh status read.
     * Deliberately scoped to one tenant: each project keeps its own
     * `.sharedev/session.json`, so logging out never touches another tenant's tokens.
     */
    async logout(workspaceRoot, wanted) {
      const { profiles, activeProfile } = context(workspaceRoot)
      const profile = profileByName(profiles, wanted || activeProfile, activeProfile)
      if (!profile || profile.ok === false) {
        return { ok: false, error: profile?.error || 'logout 需要有效 profile', known: profiles.map((entry) => entry.name) }
      }
      const result = await authLogout(profile.rootPath)
      return { ...result, profile: profile.name, rootPath: profile.rootPath,
        note: '只清除本工作区令牌，sharecrm 账号本身仍在线；重新授权用 sharedev_profile.login 或 /sd login。' }
    },

    async profileStatus(workspaceRoot, wanted, { probe = false } = {}) {
      const { profiles, activeProfile } = context(workspaceRoot)
      const target = wanted ? profileByName(profiles, wanted, activeProfile) : profiles
      if (target && target.ok === false) return target
      const rows = []
      for (const profile of (Array.isArray(target) ? target : [target])) {
        const base = await authStatus(profile.rootPath)
        const row = { name: profile.name, ea: profile.enterpriseEA, state: base.state, detail: base.detail }
        if (probe && base.state === 'EXPIRED_AUTO_REFRESH') {
          const settled = await probeRefresh(profile.rootPath)
          row.probe = { probed: settled.probed, state: settled.state, reloginNeeded: settled.reloginNeeded }
        }
        rows.push(row)
      }
      return { ok: true, profiles: rows,
        note: 'token 过期不等于必须重登：EXPIRED_AUTO_REFRESH 会在任一远程命令时自动续期。' }
    },

    switch(workspaceRoot, name) {
      const { ws, profiles } = context(workspaceRoot)
      const result = setActiveProfile(ws, name)
      if (!result.ok) return { ...result, known: profiles.map((entry) => entry.name) }
      const warnings = []
      const broken = requiredLinks(result.profile, storeRoot, result.profile.specDir || specDir, ws)
        .filter((item) => item.state !== 'ok')
      if (broken.length) warnings.push(`链接待收敛：${broken.map((item) => `${item.target}(${item.state})`).join(', ')} → sharedev_store.link`)
      if (!existsSync(paths.metadata(result.profile.key || result.profile.name))) {
        warnings.push('该租户元数据为空：sharedev_store.sync {targets:["metadata"]}')
      }
      try { state.skillReconcile?.(ws) } catch { /* advisory */ }
      return {
        ok: true,
        activeProfile: result.activeProfile,
        previous: result.previous,
        restarted: false,
        skillsUnchanged: true,
        warnings,
        profile: result.profile,
        shellEnvNextExecutions: {
          DSH_ENTERPRISE_ROOT: result.profile.rootPath,
          DSH_ACTIVE_SHAREDEV_PROFILE: result.activeProfile,
        },
      }
    },

    remove(workspaceRoot, name) {
      const { ws } = context(workspaceRoot)
      const result = removeProfile(ws, name)
      if (!result.ok) return result
      return {
        ok: true,
        unregistered: name,
        activeProfile: result.activeProfile,
        storeKeyRetained: paths.metadata(profileKey(name)),
        note: '项目真实目录与 store 元数据都不删除（元数据再生代价高）；确认后再手工清理。',
      }
    },

    // ── skill ─────────────────────────────────────────────────────────────────
    skillList() {
      const skills = storeSkills(storeRoot, specDir)
      if (skills.missing) return { ok: false, error: 'kit 尚未同步到公共库', next: 'sharedev_store.sync {targets:["kit"]}', dir: skills.dir }
      return { ok: true, total: skills.names.length, dir: skills.dir, groups: groupSkills(skills.names),
        note: '技能正文由 / 菜单或 skill 工具加载；本清单只说明公共库里有什么。' }
    },

    skillInfo(name) {
      const skills = storeSkills(storeRoot, specDir)
      const dir = path.join(skills.dir, name)
      if (!existsSync(path.join(dir, 'SKILL.md'))) {
        return { ok: false, error: `公共库内没有技能 ${name}`, hint: 'sharedev_store.sync {targets:["kit"]}' }
      }
      return {
        ok: true,
        name,
        path: path.join(dir, 'SKILL.md'),
        description: skillDescription(skills.dir, name),
        scripts: readdirSafe(path.join(dir, 'scripts')).filter((file) => file.endsWith('.py')),
        references: readdirSafe(path.join(dir, 'references')),
      }
    },

    /**
     * Serve a bundle-owned skill's body straight from the plugin's assets.
     *
     * The owned skills are deliberately not advertised in the host catalog (both
     * invocation flags false — see lib/skills.js), so this is the on-demand read path:
     * the model learns the name from the prompt section and loads the runbook here.
     * Assets are re-read per call, so an edit to the plugin takes effect on the next
     * call without a catalog refresh.
     */
    skillRead(name) {
      const assetRoot = state.skills?.assetRoot
      if (!assetRoot) {
        return { ok: false, error: `技能资产未注册（provider ${OWNED_SKILL_PROVIDER} 不可用）`, owned: OWNED_SKILLS }
      }
      const read = readSkillAsset(assetRoot, name)
      if (!read.ok) {
        return { ok: false, error: read.error, file: read.file, owned: OWNED_SKILLS }
      }
      return {
        ok: true,
        name: read.name,
        description: read.description,
        file: read.file,
        resourceBase: path.join(assetRoot, read.name),
        content: read.content,
        references: read.references,
        note: '正文以本结果为唯一执行标准；references/*.md 按 resourceBase 下的相对路径用 read 工具按需读取。',
      }
    },

    async skillStart(workspaceRoot, name, need) {
      const { ws, profiles, activeProfile } = context(workspaceRoot)
      const profile = profiles.find((entry) => entry.name === activeProfile) || null
      const skills = storeSkills(storeRoot, specDir)
      if (!existsSync(path.join(skills.dir, name, 'SKILL.md'))) {
        return { ok: false, gate: 'blocked', reason: `公共库内没有技能 ${name}`, next: ['sharedev_store.sync {targets:["kit"]}'], doNotStart: true }
      }
      // Gate on the tenant the skill will actually work in, not the workspace folder.
      const preflight = await runPreflight(preflightRoot(ws, profile), specDir)
      if (!preflight.available) {
        return { ok: true, gate: 'unchecked', skill: name, warning: `preflight 不可用：${preflight.summary}` }
      }
      const blocking = preflight.report?.blocking ?? []
      if (blocking.length) {
        return {
          ok: false,
          gate: 'blocked',
          reason: blocking.join('; '),
          next: preflight.report?.next_actions ?? [],
          doNotStart: true,
          note: '阻断项修好前不要启动技能链，否则技能会在自己的 preflight 处失败。',
        }
      }
      return {
        ok: true,
        gate: 'passed',
        skill: name,
        activeProfile,
        enterpriseRoot: profile?.rootPath ?? null,
        profiles: profiles.map((entry) => entry.name),
        injected: `以 ${name} 的 SKILL.md 为唯一执行标准，严格走它的 Phase Gate 与 HARD-GATE；所有 sharedev 命令先 cd $DSH_ENTERPRISE_ROOT；对象元数据读 $DSH_ENTERPRISE_ROOT/.sharedev/dev-metadata/objects/。需求：${need || '（未填写）'}`,
      }
    },

    domainChoices(preferred) {
      return domainChoices(preferred)
    },

    unlockStore(name) {
      return { ok: true, ...unlock(storeRoot, name || 'kit') }
    },
  }
}

/**
 * Non-interactive `sharedev init` argv.
 *
 * Flag names verified against `sharedev init --help` on 0.0.5-rc.11: `-e/--ea`,
 * `-p/--project-name`, `-d/--domain`, `--agent`, `-y/--yes`, `-c/--certificate`.
 * There is no `--project` or `--enterprise`, which is why this is built in one place
 * and covered by a test rather than written inline.
 */
export function initArgv(input) {
  const argv = ['init', '--yes', '-e', input.ea, '-d', input.domain,
    '-p', input.projectName, '--agent', agentFor(input.specDir || '.codex')]
  if (input.openApiUrl) argv.push('--open-api-url', input.openApiUrl)
  // On by default: without credentials init skips remote pulls and only records
  // pending-pulls.json; omitting these flags in a non-interactive run would never even
  // write that marker, so the login-time redemption would have nothing to redeem.
  if (input.pullAllApl !== false) argv.push('--pull-all-apl')
  if (input.pullAllPwc !== false) argv.push('--pull-all-pwc')
  if (input.force) argv.push('--force')
  if (input.certificate) argv.push('-c', input.certificate)
  if (input.developerName) argv.push('--developer-name', input.developerName)
  if (input.developerMobile) argv.push('--developer-mobile', input.developerMobile)
  return argv
}

/**
 * Where a new tenant project goes.
 *
 * init takes a folder *name* and creates it under its working directory, so the caller
 * must pass the parent rather than the leaf.
 */
export function planInit(input) {
  const projectName = profileKey(input.projectName || input.ea)
  const parent = path.resolve(input.parent || input.ws)
  const domain = (input.domain || '').trim() || null
  return {
    parent,
    projectName,
    rootPath: path.join(parent, projectName),
    domain,
    openApiUrl: (input.openApiUrl || '').trim() || null,
  }
}

/**
 * Create the directories the kit skills assume but the CLI never makes.
 *
 * Only `deliverables/` is genuinely missing from the CLI's output; the other project
 * directories appear as soon as their first resource is pulled or written, so creating
 * empty versions of them would only add noise (and git does not track empty dirs).
 * @returns {{created: string[], present: string[]}}
 */
export function ensureScaffold(rootPath) {
  const wanted = ['deliverables']
  const created = []
  const present = []
  for (const name of wanted) {
    const dir = path.join(rootPath, name)
    if (existsSync(dir)) { present.push(name); continue }
    try {
      mkdirSync(dir, { recursive: true })
      created.push(name)
    } catch { /* reported through present being empty */ }
  }
  return { created, present }
}

/**
 * How a finished `sharedev auth login` should be described.
 *
 * A null exit code means OUR budget or a cancel killed the wait: the device code may still
 * be redeemable in the browser, and flattening that into "not logged in" sends the user
 * down the wrong path. Only a real exit is an authorization outcome.
 */
export function describeLoginEnd(result) {
  if (result?.timedOut) return { endedBy: 'timeout', retryable: true }
  if (result?.killed) return { endedBy: 'cancelled', retryable: true }
  if (result?.code === 0) return { endedBy: 'exit-0', retryable: false }
  if (result?.code === null || result?.code === undefined) return { endedBy: 'spawn-failed', retryable: false }
  return { endedBy: `exit-${result.code}`, retryable: false }
}

/** The `ea` a project's session.json records, or null. Token material is never read out. */
function readSessionEa(rootPath) {
  try {
    const file = path.join(rootPath, '.sharedev', 'session.json')
    if (!existsSync(file)) return null
    const session = JSON.parse(readFileSync(file, 'utf8'))
    return String(session?.ea || session?.authContext?.ea || '').trim() || null
  } catch { return null }
}

/**
 * Detect a tenant mis-binding: the session.json at `rootPath` names an enterprise other
 * than `wantEa`. Returns {expected, actual} or null. Pure (reads one file), so it is the
 * unit under test for the login rollback guard.
 */
export function detectTenantMismatch(rootPath, wantEa) {
  const gotEa = readSessionEa(rootPath)
  const want = String(wantEa || '').trim()
  return gotEa && want && gotEa !== want ? { expected: want, actual: gotEa } : null
}

/**
 * The domain list `sharedev init` shows interactively, so a non-interactive add offers the
 * same choices. `preferred` (an existing tenant's domain) is marked but never auto-selected.
 */
export function domainChoices(preferred) {
  return knownDomains().map((entry) => ({
    host: entry.host,
    url: entry.url,
    label: entry.label,
    default: entry.host === 'www.fxiaoke.com',
    preferred: Boolean(preferred) && preferred.includes(entry.host),
  }))
}

/** Credential record key for one profile: `<scope>/<id>`, both lowercase-hyphen. */
export function credentialKey(profile) {
  const slug = String(profile.key || profile.name || '')
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '')
  return `sharedev/p-${(slug || 'unnamed').slice(0, 60)}`
}

function expand(value) {
  if (!value) return path.join(os.homedir(), '.codex', 'sharedev-store')
  return value.startsWith('~') ? path.join(os.homedir(), value.replace(/^~\/?/, '')) : path.resolve(value)
}

// ─── Step 10 acceptance (the skill runbook's final verification, as code) ─────────────

/** A linked spec tree is KB-sized; a copied kit carries multiple MBs. */
const COPIED_TREE_THRESHOLD = 1024 * 1024

/** Recurse without following directory symlinks; symlinks count their own length. */
function directorySize(root) {
  let total = 0
  const walk = (dir, depth) => {
    if (depth > 16 || total > 512 * 1024 * 1024) return
    let entries
    try {
      entries = readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      const child = path.join(dir, entry.name)
      try {
        if (entry.isSymbolicLink()) total += lstatSync(child).size
        else if (entry.isDirectory()) walk(child, depth + 1)
        else total += statSync(child).size
      } catch { /* unreadable entries contribute nothing */ }
    }
  }
  try {
    if (!statSync(root).isDirectory()) return null
  } catch {
    return null
  }
  walk(root, 0)
  return total
}

/** Non-blocking: presence of the resource dirs whose existence depends on the tenant. */
function probeResources(profile, specDir) {
  const root = profile.rootPath
  const rel = {
    aplScript: path.join('package', 'fx', 'custom', 'apl', 'script'),
    pwcComponents: path.join('pwc', 'components'),
    tenantObjects: path.join('tenant-config', 'objects'),
    objectDevObjects: path.join('object-dev', 'objects'),
  }
  const out = {}
  for (const [name, value] of Object.entries(rel)) {
    out[name] = { path: path.join(root, value), present: isDirectorySafe(path.join(root, value)) }
  }
  return { specDir, ...out }
}

/**
 * Non-blocking citation report: classify every `<EA>/.sharedev/docs/…` reference in the
 * installed skills' markdown into resolvable / pages-only / unresolved, exactly the three
 * classes the runbook asks the report to carry. Placeholders (`…`) and refs with
 * escapes are skipped; resolution walks the enterprise docs link via the workspace root.
 */
function collectDocsReferences(ws, profile, specDir) {
  const root = profile.rootPath
  const dir = specDir || profile.specDir || '.codex'
  const skillsDir = path.join(root, dir, 'skills')
  const ea = profile.ea || path.basename(root)
  const refPattern = /([A-Za-z0-9_.-]+)\/\.sharedev\/docs\/([^\s`'")\]，。；】》>"']+)/g
  const unique = new Map()
  let scanned = 0
  const walk = (dir, depth) => {
    if (depth > 12 || scanned > 3000) return
    for (const entry of readdirSafe(dir)) {
      if (scanned > 3000) return
      const child = path.join(dir, entry)
      if (isDirectorySafe(child)) { walk(child, depth + 1); continue }
      if (!entry.endsWith('.md')) continue
      let text
      try {
        if (statSync(child).size > 512 * 1024) continue
        text = readFileSync(child, 'utf8')
      } catch { continue }
      scanned += 1
      for (const match of text.matchAll(refPattern)) {
        const [, seg, rest] = match
        if (rest.includes('…') || rest.includes('...')) continue
        const key = `${seg}/.sharedev/docs/${rest}`
        if (!unique.has(key)) unique.set(key, { ref: key, file: child })
      }
    }
  }
  walk(skillsDir, 0)
  const classes = { resolvable: [], pagesOnly: [], unresolved: [] }
  for (const [key, meta] of unique) {
    const { seg, rest } = { seg: key.split('/.sharedev/docs/')[0], rest: key.split('/.sharedev/docs/')[1] }
    const direct = path.join(ws, seg, '.sharedev', 'docs', ...rest.split('/'))
    if (existsSync(direct)) { classes.resolvable.push({ ref: key }); continue }
    // The server docs tree sometimes carries one extra `pages/` level that the citation
    // omits: try inserting it at every position before declaring the ref unresolved.
    const segments = rest.split('/')
    const pagesHit = segments.some((_, index) => {
      const withPages = [...segments.slice(0, index), 'pages', ...segments.slice(index)]
      return existsSync(path.join(ws, seg, '.sharedev', 'docs', ...withPages))
    })
    if (pagesHit) classes.pagesOnly.push({ ref: key })
    else classes.unresolved.push({ ref: key })
  }
  return {
    scannedFiles: scanned,
    skillsDir,
    total: unique.size,
    resolvable: classes.resolvable.length,
    pagesOnly: classes.pagesOnly.length,
    unresolved: classes.unresolved.length,
    unresolvedRefs: classes.unresolved.slice(0, 10).map((entry) => entry.ref),
  }
}

/**
 * The blocking acceptance half of the runbook's Step 10: reverse invariants
 * (`settings.json` / `session.json` must stay real files — linking the whole `.sharedev`
 * directory breaks the CLI's upward discovery and token writes), disk shape, scaffold,
 * gitignore, and the registry fields the multi-tenant surfaces need.
 */
function doctorAcceptance(ws, profile, specDir) {
  const root = profile.rootPath
  const dir = specDir || profile.specDir || '.codex'
  const items = []
  const checkRealFile = (rel, required) => {
    const file = path.join(root, rel)
    let state = 'ok'
    let note
    try {
      const st = lstatSync(file)
      if (st.isSymbolicLink()) { state = 'incident'; note = '软链即事故：立即还原为真实文件（链接整目录会破坏 CLI 的向上查找与令牌写入）' }
      else if (!st.isFile()) { state = 'incident'; note = '不是常规文件' }
    } catch {
      state = required ? 'missing' : 'absent'
      note = required ? '文件缺失' : '尚未生成（首次登录后出现）'
    }
    items.push({ check: rel, state, note })
  }
  checkRealFile(path.join('.sharedev', 'settings.json'), true)
  checkRealFile(path.join('.sharedev', 'session.json'), false)

  const wsTree = path.join(ws, dir)
  const bytes = directorySize(wsTree)
  items.push({
    check: `${dir}/ 磁盘形态（工作区）`,
    state: bytes === null ? 'absent' : bytes > COPIED_TREE_THRESHOLD ? 'copied' : 'linked',
    note: bytes === null
      ? `工作区尚无 ${wsTree}`
      : bytes > COPIED_TREE_THRESHOLD
        ? `约 ${formatBytes(bytes)}：疑似实体拷贝而非软链，重跑 link 换成公共库单源`
        : `约 ${formatBytes(bytes)}（软链形态）`,
  })

  items.push({
    check: 'deliverables/',
    state: isDirectorySafe(path.join(root, 'deliverables')) ? 'ok' : 'missing',
    note: isDirectorySafe(path.join(root, 'deliverables')) ? undefined : 'mkdir -p <enterpriseRoot>/deliverables',
  })
  const ignore = (() => {
    try { return readFileSync(path.join(root, '.gitignore'), 'utf8') } catch { return null }
  })()
  const hasIgnore = ignore !== null && ignore.split(/\r?\n/).some((line) => line.trim() === `${dir}/`)
  items.push({
    check: '.gitignore 条目',
    state: hasIgnore ? 'ok' : 'missing',
    note: hasIgnore ? undefined : `追加一行 ${dir}/，避免十几 MB 技能进 git 视图`,
  })
  items.push({
    check: '注册表字段（ea/domain/root）',
    state: profile.enterpriseEA && profile.domain && profile.rootPath ? 'ok' : 'missing',
    note: profile.enterpriseEA && profile.domain ? undefined : 'profile 缺 enterpriseEA/domain：重新 adopt 登记',
  })

  const BLOCKING = ['incident', 'copied', 'missing']
  return {
    items,
    blocked: items.filter((item) => BLOCKING.includes(item.state)),
    incomplete: items.filter((item) => item.state === 'absent'),
    ok: items.every((item) => !BLOCKING.includes(item.state)),
  }
}

function readdirSafe(dir) {
  try {
    return readdirSync(dir)
  } catch {
    return []
  }
}

function isDirectorySafe(target) {
  try {
    return statSync(target).isDirectory()
  } catch {
    return false
  }
}

/** Group skill names by domain so an 82-item listing is scannable. */
export function groupSkills(names) {
  const table = [
    ['编排与治理', ['-auto', '-init', '-audit', '-export', '-migrate', '-scope-resolver', '-bi-cli']],
    ['对象与字段', ['-object', '-field', '-option-set', '-record-type', '-validation-rule', '-duplicate-rule', '-import-setting', '-object-import', '-object-extension', '-object-plugin', '-tag', '-currency', '-global-variable']],
    ['布局与页面', ['-layout', '-scene', '-button', '-custom-page', '-custom-page-component', '-pwc', '-paas-app', '-custom-app', '-custom-menu', '-main-navigation']],
    ['流程与自动化', ['-approval', '-bpm', '-workflow', '-stage', '-flow', '-oneflow', '-agent-schedule']],
    ['运行时查询', ['-runtime', '-apl-logs']],
    ['集成', ['-erpdss']],
    ['组织与权限', ['-role-management', '-user-group', '-data-auth', '-license', '-translation-workbench']],
    ['服务与客服', ['-service-config', '-mock-data', '-convert-rule', '-mapping-rule', '-archive-rule', '-template-', '-apl', '-translation']],
  ]
  const groups = {}
  const assigned = new Set()
  for (const [label, patterns] of table) {
    const hits = names.filter((name) => !assigned.has(name) && patterns.some((pattern) => name.includes(pattern)))
    for (const hit of hits) assigned.add(hit)
    if (hits.length) groups[label] = hits
  }
  const rest = names.filter((name) => !assigned.has(name))
  if (rest.length) groups.其他 = rest
  return groups
}
