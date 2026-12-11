/**
 * The sharedev CLI boundary.
 *
 * The CLI prints human prose and has no `--json` switch anywhere, so nothing here
 * pretends to parse structured data. Readers are line-anchored, tolerate the
 * `sharedev INFO|WARN|ERROR|SUCCESS` prefix, and always return the raw tail alongside
 * whatever they recognized — an unrecognized format surfaces as `UNKNOWN`, never as a
 * confident wrong answer.
 *
 * @module dsh-sharedev/cli
 */

import { existsSync, readFileSync, readdirSync, renameSync, rmSync, mkdtempSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { buildArgv, extendedPath, findGlobalFile, probe, run, runPool, stripAnsi } from './proc.js'
import { copyTree, publish } from './store.js'

/** npm package name of the CLI. */
export const CLI_PACKAGE = '@share-crm/sharedev-cli'

/** Snapshot of the CLI's DOMAIN_HOST_TO_LOGIN_ENV, kept only as an offline fallback. */
const DOMAIN_LOGIN_ENV_FALLBACK = {
  'www.fxiaoke.com': { authBaseUrl: 'https://open.fxiaoke.com/', apiBaseUrl: 'https://open.fxiaoke.com/cli/', logoutUrl: 'https://www.fxiaoke.com/logout' },
  'crm.ceshi112.com': { authBaseUrl: 'https://open.ceshi112.com/', apiBaseUrl: 'https://open.ceshi112.com/cli/', logoutUrl: 'https://crm.ceshi112.com/logout' },
  'ale.fxiaoke.com': { authBaseUrl: 'https://open-ale.fxiaoke.com/', apiBaseUrl: 'https://open-ale.fxiaoke.com/cli/', logoutUrl: 'https://ale.fxiaoke.com/logout' },
  'hwcloud.fxiaoke.com': { authBaseUrl: 'https://open-hwcloud.fxiaoke.com/', apiBaseUrl: 'https://open-hwcloud.fxiaoke.com/cli/', logoutUrl: 'https://hwcloud.fxiaoke.com/logout' },
  'ucdtest.fxiaoke.com': { authBaseUrl: 'https://open-ucdtest.fxiaoke.com/', apiBaseUrl: 'https://open-ucdtest.fxiaoke.com/cli/', logoutUrl: 'https://ucdtest.fxiaoke.com/logout' },
  'hk.sharecrm.com': { authBaseUrl: 'https://open-hk.sharecrm.com/', apiBaseUrl: 'https://open-hk.sharecrm.com/cli/', logoutUrl: 'https://hk.sharecrm.com/logout' },
  'eu.sharecrm.com': { authBaseUrl: 'https://open-eu.sharecrm.com/', apiBaseUrl: 'https://open-eu.sharecrm.com/cli/', logoutUrl: 'https://eu.sharecrm.com/logout' },
  'sea.sharecrm.com': { authBaseUrl: 'https://open-sea.sharecrm.com/', apiBaseUrl: 'https://open-sea.sharecrm.com/cli/', logoutUrl: 'https://sea.sharecrm.com/logout' },
  'na.sharecrm.com': { authBaseUrl: 'https://open-na.sharecrm.com/', apiBaseUrl: 'https://open-na.sharecrm.com/cli/', logoutUrl: 'https://na.sharecrm.com/logout' },
}

/**
 * The workspace's own sign-out page for a domain, or null. Opening it in the SAME browser
 * partition before a device-flow authorization clears that environment's login cookies, so
 * the device page starts from a signed-out state — the only way a second tenant on the same
 * gateway can be reached (the sidebar shares one process-lifetime partition per workspace
 * and exposes no clear-site-data IPC).
 */
export function logoutUrlFor(domain) {
  try {
    const env = loginEnvFor(domain)
    if (env?.logoutUrl) return env.logoutUrl
    const host = new URL(domain).hostname
    return `https://${host}/logout`
  } catch {
    return null
  }
}

/**
 * Known enterprise domains, in the CLI's own order (`www.fxiaoke.com` first, marked
 * default). Read from the installed CLI bundle when present so a new environment added
 * there shows up here without a plugin change; the snapshot below covers absent/older CLIs.
 */
let domainCache = null
let domainCacheKey = null

export function knownDomains() {
  const entry = cliEntry()
  // The bundle is ~3MB; parse it once per resolved CLI entry, not per call.
  if (domainCache && domainCacheKey === entry) return domainCache
  const built = buildDomains(entry)
  domainCache = built
  domainCacheKey = entry
  return built
}

function buildDomains(entry) {
  let hosts
  if (entry) {
    try {
      const bundle = readFileSync(entry, 'utf8')
      const table = bundle.match(/DOMAIN_HOST_TO_LOGIN_ENV\s*=\s*\{([\s\S]{0,4000}?)\n\}/)
      if (table) {
        hosts = [...table[1].matchAll(/'([a-z0-9.-]+)':\s*\{/g)].map((m) => m[1])
      }
    } catch { /* fall through to snapshot */ }
  }
  if (!hosts || !hosts.length) hosts = Object.keys(DOMAIN_LOGIN_ENV_FALLBACK)
  const seen = new Set()
  const ordered = [...hosts, ...Object.keys(DOMAIN_LOGIN_ENV_FALLBACK)].filter((host) => (seen.has(host) ? false : (seen.add(host), true)))
  return ordered.map((host, index) => ({
    host,
    url: `https://${host}`,
    label: host === 'www.fxiaoke.com' ? `${host} (default)` : host,
    loginEnv: DOMAIN_LOGIN_ENV_FALLBACK[host] || null,
    default: index === 0,
  }))
}

/**
 * Every gateway host the CLI can authorize against: the auth base of each known login
 * environment plus the enterprise hosts themselves. This is the allowlist the Sidebar tab
 * opens against, so a URL the plugin was told to open must be an official login gateway.
 */
export function authHosts() {
  const hosts = new Set()
  for (const entry of knownDomains()) {
    hosts.add(entry.host.toLowerCase())
    const env = entry.loginEnv || DOMAIN_LOGIN_ENV_FALLBACK[entry.host]
    if (env?.authBaseUrl) {
      try { hosts.add(new URL(env.authBaseUrl).hostname.toLowerCase()) } catch { /* skip */ }
    }
  }
  return [...hosts]
}

/** The login environment (auth/api gateway) for one domain, or null when unregistered. */
export function loginEnvFor(domain) {
  try {
    const host = new URL(domain).hostname
    return DOMAIN_LOGIN_ENV_FALLBACK[host] || null
  } catch {
    return null
  }
}

const CLI_ENTRY_INSIDE = `${CLI_PACKAGE}/bin/cli.mjs`
const NPM_ENTRY_INSIDE = 'npm/bin/npm-cli.js'

const PREFIX = /(?:^|\s)sharedev\s+(?:INFO|WARN|ERROR|SUCCESS)\s+/

/** Remove the CLI's log prefix from one line. */
export const deprefix = (line) => String(line).replace(PREFIX, ' ').trim()

/** @returns {string | undefined} installed CLI entry, if discoverable. */
export const cliEntry = () => findGlobalFile(CLI_ENTRY_INSIDE)

/** @returns {string | undefined} npm's own CLI script, so npm needs no PATH entry. */
export const npmEntry = () => findGlobalFile(NPM_ENTRY_INSIDE)

/** argv for one CLI invocation, preferring the user's bin and falling back to the entry. */
export function cliArgv(args) {
  const plan = buildArgv('sharedev', args, { entry: cliEntry() })
  if (plan.error) throw new Error(plan.error)
  return plan.argv
}

/** argv for one npm invocation. */
export function npmArgv(args) {
  const plan = buildArgv('npm', args, { entry: npmEntry() })
  if (plan.error) throw new Error(plan.error)
  return plan.argv
}

/**
 * Run one CLI command inside a working directory.
 * @param {string[]} args @param {{cwd: string} & object} options
 */
export function cli(args, options) {
  return run({ argv: cliArgv(args) }, { cwd: options.cwd, envPath: extendedPath(), ...options })
}

/** Installed CLI version, or `null`. */
export async function installedVersion() {
  const check = probe('sharedev', ['-v'])
  if (!check.ok) {
    const entry = cliEntry()
    if (!entry) return null
    const viaNode = await run({ argv: [process.env.DSH_NODE_EXECUTABLE || 'node', entry, '-v'] },
      { cwd: process.cwd(), timeoutMs: 10000 })
    return viaNode.code === 0 ? versionOf(viaNode.out) : null
  }
  return versionOf(check.out)
}

function versionOf(text) {
  return (stripAnsi(text || '').match(/\d+\.\d+\.\d+[0-9A-Za-z.+-]*/) || [null])[0]
}

/**
 * Latest published version from the npm registry (network; may be slow or blocked).
 * @returns {Promise<{ok: boolean, version?: string, error?: string}>}
 */
export async function latestVersion(cwd) {
  let result
  try {
    result = await run({ argv: npmArgv(['view', CLI_PACKAGE, 'version']) },
      { cwd: cwd || process.cwd(), timeoutMs: 25000, maxOutputBytes: 65536 })
  } catch (error) {
    return { ok: false, error: String(error?.message || error) }
  }
  if (result.code !== 0) return { ok: false, error: tail(result.out, 300) }
  return { ok: true, version: versionOf(result.out) }
}

/**
 * Install or upgrade the CLI globally. Writes outside the workspace, so the harness
 * approval layer gates it — this is an explicit action, never an automatic one.
 * @param {{version?: string, timeoutMs?: number, signal?: AbortSignal}} options
 */
export function installCli(options = {}) {
  const spec = `${CLI_PACKAGE}@${options.version || 'latest'}`
  return run({ argv: npmArgv(['install', '-g', spec]) },
    { cwd: process.cwd(), timeoutMs: options.timeoutMs ?? 300000, signal: options.signal })
}

/** The login states `sharedev-auto`'s preflight distinguishes. */
export const AUTH_STATES = ['LOGGED_IN', 'EXPIRED_AUTO_REFRESH', 'EXPIRED', 'NOT_LOGGED_IN', 'LEGACY', 'UNKNOWN']

/**
 * Classify `sharedev auth status` output into one of AUTH_STATES.
 * Full-phrase matching is deliberate: `certificate login: not configured` must not read
 * as "not logged in", and `token: expired, will auto-refresh` is not a re-login.
 * @returns {{state: string, detail: object}}
 */
export function classifyAuth(output) {
  const joined = stripAnsi(output || '').split('\n').map(deprefix).join('\n')
  const grab = (pattern) => (joined.match(pattern) || [])[1]?.trim() || ''
  const detail = {
    environment: grab(/Workspace environment:\s*(\S+)/),
    loginMethod: grab(/Login method:\s*(\S+)/),
    channel: grab(/Request channel:\s*(\S+)/),
    user: grab(/sharedev login:\s*(.+)/),
    tokenLine: grab(/token\s*:\s*(.+)/),
    certificate: grab(/certificate login:\s*(.+)/),
  }
  let state = 'UNKNOWN'
  if (/settings\.json was not found|Run `sharedev init`/i.test(joined)) state = 'NOT_LOGGED_IN'
  else if (/not logged in/i.test(joined)) state = 'NOT_LOGGED_IN'
  else if (/token\s*:\s*expired[^\n]*auto-refresh/i.test(joined)) state = 'EXPIRED_AUTO_REFRESH'
  else if (/token\s*:\s*expired/i.test(joined)) state = 'EXPIRED'
  else if (/sharedev login:/i.test(joined)) state = 'LOGGED_IN'
  else if (/certificate login:\s*(configured|ok|enabled)/i.test(joined)) state = 'LEGACY'
  return { state, detail }
}

/** Read one profile's login state, read-only. */
export async function authStatus(cwd) {
  const result = await cli(['auth', 'status'], { cwd, timeoutMs: 25000 })
  const { state, detail } = classifyAuth(result.out)
  return { state, detail, exitCode: result.code, raw: tail(result.out, 700) }
}

/**
 * Clear one workspace's login state (`sharedev auth logout`). The CLI only drops this
 * workspace's session/token — the sharecrm account itself stays signed in — so the
 * follow-up status must no longer read LOGGED_IN (a certificate-only workspace reads
 * LEGACY afterwards, which still counts as cleared).
 */
export async function authLogout(cwd) {
  const result = await cli(['auth', 'logout'], { cwd, timeoutMs: 25000 })
  const after = await authStatus(cwd)
  const cleared = after.state !== 'LOGGED_IN' && after.state !== 'EXPIRED_AUTO_REFRESH'
  return { ok: result.code === 0 && cleared, exitCode: result.code, state: after.state, raw: tail(result.out, 400) }
}

/**
 * Settle an ambiguous expiry with one cheap remote read: `token: expired` alone does not
 * mean the human must sign in again.
 */
export async function probeRefresh(cwd) {
  const first = await authStatus(cwd)
  if (first.state !== 'EXPIRED_AUTO_REFRESH') return { ...first, probed: false }
  const list = await cli(['object-dev', 'object', 'list', '--custom'], { cwd, timeoutMs: 60000 })
  const after = await authStatus(cwd)
  return {
    state: after.state,
    detail: after.detail,
    probed: true,
    probeExitCode: list.code,
    reloginNeeded: after.state === 'EXPIRED' || after.state === 'NOT_LOGGED_IN',
    raw: tail(list.out, 300),
  }
}

/**
 * Run `sharedev auth login`, reporting the device flow as soon as it is visible.
 * The CLI blocks waiting for browser authorization, so `onReady` fires mid-run.
 * @param {string} cwd @param {{onReady?: (info: object) => void, signal?: AbortSignal, timeoutMs?: number}} options
 */
export function authLogin(cwd, options = {}) {
  let buffer = ''
  let fired = false
  return cli(['auth', 'login'], {
    cwd,
    timeoutMs: options.timeoutMs ?? 300000,
    signal: options.signal,
    onChunk: (text) => {
      buffer += text
      if (!fired && options.onReady) {
        const parsed = parseLoginOutput(buffer)
        // Wait for the device code: the environment line alone arrives first and is
        // useless to the human. The CLI prints `等待用户授权` only after both.
        if (parsed.url && (parsed.code || parsed.waiting)) {
          fired = true
          options.onReady(parsed)
        }
      }
    },
  }).then((result) => ({ ...result, login: parseLoginOutput(buffer) }))
}

/**
 * Extract the device-flow URL, code and expected domain.
 * Real shape (captured from 0.0.5-rc.11):
 *   在浏览器中打开以下链接进行认证:
 *   https://open-na.sharecrm.com/oauth2.0/device?sourceType=sharedev-cli&userCode=XXXXXXXX
 *   设备验证码: XXXXXXXX
 *   安全提示：请确认浏览器地址栏为官方域名「open-na.sharecrm.com」…
 */
/**
 * Pick the URL the human must actually open.
 *
 * `sharedev auth login` prints two URLs: first the login *environment* line
 * (`Login environment …: https://open-na.sharedev.com/`), then the device link
 * (`…/oauth2.0/device?...&userCode=XXXXXXXX`). Taking the first one hands the human a
 * bare host with no code, so the device link wins whenever it is present.
 */
export function pickDeviceUrl(urls) {
  return urls.find((url) => /userCode=|\/device\b|oauth2\.0/i.test(url)) || urls[0]
}

export function parseLoginOutput(text) {
  const clean = stripAnsi(text || '')
  const urls = clean.match(/https?:\/\/[^\s"'）)】]+/g) || []
  const url = pickDeviceUrl(urls)
  const code = (clean.match(/设备验证码[:：]\s*([A-Za-z0-9-]{4,12})/) || [])[1]
    || (url && (url.match(/[?&]userCode=([A-Za-z0-9-]+)/) || [])[1])
    || undefined
  const domain = (clean.match(/官方域名「([^」]+)」/) || [])[1] || hostnameOf(url)
  return { url, code, domain, waiting: /等待用户授权/.test(clean) }
}

function hostnameOf(url) {
  if (!url) return undefined
  try {
    return new URL(url).hostname
  } catch {
    return undefined
  }
}

/** `sharedev spec version` → local/latest, tolerant of the `(not installed)` form. */
export async function specVersion(cwd) {
  const result = await cli(['spec', 'version'], { cwd, timeoutMs: 30000 })
  const clean = stripAnsi(result.out)
  const local = (clean.match(/local\)?:\s*(?:\(\s*)?(\d+\.\d+\.\d+[0-9A-Za-z.+-]*)/) || [])[1] || null
  const latest = (clean.match(/latest\)?:\s*(?:\(\s*)?(\d+\.\d+\.\d+[0-9A-Za-z.+-]*)/) || [])[1] || null
  return { local, latest, behind: Boolean(local && latest && local !== latest), raw: tail(clean, 300) }
}

/** Reverse the agent → spec-dir map so `--agent` can be derived from config. */
export function agentFor(specDir) {
  return ({ '.dsh': 'deepseek', '.claude': 'claude-code', '.codex': 'codex', '.cursor': 'cursor',
    '.qoder': 'qoder', '.trae': 'trae', '.workbuddy': 'workbuddy', '.agents': 'general' })[specDir] || 'deepseek'
}

/**
 * Download product docs. The CLI lands them at `~/.sharedev/docs` and takes no target
 * path, so the store links that real location instead of copying it.
 */
export async function downloadDocs(cwd) {
  const result = await cli(['docs', 'download'], { cwd, timeoutMs: 300000 })
  const docsRoot = path.join(os.homedir(), '.sharedev', 'docs')
  return {
    ok: result.code === 0,
    landedAt: docsRoot,
    exists: existsSync(docsRoot),
    groups: existsSync(docsRoot) ? readdirSafe(docsRoot) : [],
    raw: tail(result.out, 500),
  }
}

/**
 * Pull one tenant's metadata into its store key directory.
 * `dev-metadata download --all --output <dir>` honours an absolute output path, which is
 * what makes a store-keyed layout possible without a project-local copy.
 */
export async function downloadMetadata(cwd, keyDir, options = {}) {
  // `--output` names the PARENT: the CLI appends `objects/` and `namespaces/` itself
  // (verified: `--output <key>/objects` produced `<key>/objects/objects/*.md`). Passing the
  // key directory directly is what yields the layout the skills read, <key>/objects/*.md.
  const download = await cli(['dev-metadata', 'download', '--all', '--output', keyDir],
    { cwd, timeoutMs: options.timeoutMs ?? 300000, signal: options.signal })
  const namespace = await cli(['dev-metadata', 'namespace', '--output', keyDir],
    { cwd, timeoutMs: 180000, signal: options.signal })
  const objectsDir = path.join(keyDir, 'objects')
  const nested = path.join(objectsDir, 'objects')
  return {
    ok: download.code === 0,
    keyDir,
    download: { exitCode: download.code, raw: tail(download.out, 400) },
    namespace: { exitCode: namespace.code, raw: tail(namespace.out, 240) },
    landed: existsSync(objectsDir) ? readdirSafe(objectsDir).filter((n) => n.endsWith('.md')).length : 0,
    // Self-heal a key that an earlier build left double-nested, so readers see one layout.
    flattened: existsSync(nested) ? flattenNested(objectsDir, nested) : null,
    namespaces: existsSync(path.join(keyDir, 'namespaces', 'namespaces.json')),
  }
}

/**
 * Full object apiNames.
 *
 * `object list` clips apiName at 34 characters and ignores `COLUMNS` (verified), so the
 * trustworthy list is the store's own metadata directory — `dev-metadata` writes one
 * markdown per object under the complete name. Names that appear in the remote listing at
 * exactly the clip length but have no markdown are reported as suspects.
 */
export async function fullObjectNames(cwd) {
  const metaDir = path.join(cwd, '.sharedev', 'dev-metadata', 'objects')
  const fromFiles = existsSync(metaDir)
    ? readdirSafe(metaDir).filter((f) => f.endsWith('.md') && f !== 'objects.md').map((f) => f.slice(0, -3))
    : []
  const listed = await cli(['object-dev', 'object', 'list', '--custom'], { cwd, timeoutMs: 90000 })
  const suspects = []
  if (listed.code === 0) {
    for (const line of stripAnsi(listed.out).split('\n')) {
      const cell = deprefix(line).split(/\s{2,}|│|\|/)[0]
      if (cell && /^[A-Z][A-Za-z0-9]*Obj$/.test(cell) && cell.length >= 34 && !fromFiles.includes(cell)) suspects.push(cell)
    }
  }
  return { names: [...new Set(fromFiles)].sort(), suspects, listed: listed.code === 0 }
}

/**
 * Pull object definitions per object, into the project working tree.
 *
 * `object-dev object pull --all` aborts on the first server-side dangling reference and
 * produces nothing (reproduced three times against 40220267_sandbox, where the server
 * still lists a deleted `PartnerObj`), so a bounded pool is the only reliable shape.
 *
 * @param {{cwd: string, keyDir?: string, objects: string[], concurrency?: number,
 *   timeoutMs?: number, signal?: AbortSignal, onProgress?: (info: object) => void}} options
 */
export async function pullObjects(options) {
  const plans = options.objects.map((name) => ({ argv: cliArgv(['object-dev', 'object', 'pull', '--apiName', name, '--force', '--yes']), label: name }))
  let done = 0
  const failed = []
  const succeeded = []
  await runPool(plans, {
    cwd: options.cwd,
    concurrency: options.concurrency ?? 4,
    timeoutMs: options.timeoutMs ?? 120000,
    signal: options.signal,
    onItem: (index, result) => {
      done += 1
      const label = plans[index].label
      if (result.code === 0) succeeded.push(label)
      else failed.push({ object: label, error: tail(result.out, 200) })
      options.onProgress?.({ done, total: plans.length, object: label, ok: result.code === 0 })
    },
  })
  return { ok: failed.length === 0 && succeeded.length > 0, total: plans.length, succeeded: succeeded.length, failed,
    keyDir: options.keyDir }
}

/** Keep the last `limit` characters of captured output. */
export function tail(text, limit = 4000) {
  const clean = stripAnsi(text || '').trim()
  return clean.length <= limit ? clean : `…(省略前 ${clean.length - limit} 字)\n${clean.slice(-limit)}`
}

/** Skill names present in the store's kit region. */
export function storeSkills(storeRoot, specDir) {
  const dir = path.join(storeRoot, 'kit', specDir || '.codex', 'skills')
  if (!existsSync(dir)) return { dir, names: [], missing: true }
  return { dir, names: readdirSafe(dir).sort(), missing: false }
}

/** Read a skill's front-matter description for listings. */
export function skillDescription(skillsDir, name) {
  const file = path.join(skillsDir, name, 'SKILL.md')
  let text
  try {
    text = readFileSync(file, 'utf8')
  } catch {
    return ''
  }
  const block = text.match(/^---\n([\s\S]*?)\n---/)
  if (block) {
    const line = block[1].match(/^description:\s*(.+)$/m)
    if (line) return line[1].trim().replace(/^["']|["']$/g, '').slice(0, 240)
  }
  return (text.split('\n').find((l) => l.trim() && !l.startsWith('#') && !l.startsWith('---')) || '').trim().slice(0, 240)
}

function readdirSafe(dir) {
  try {
    return readdirSync(dir)
  } catch {
    return []
  }
}

/**
 * Move `<key>/objects/objects/*` up into `<key>/objects/`, the layout skills expect.
 * @returns {number} moved entries
 */
export function flattenNested(objectsDir, nested) {
  let moved = 0
  for (const entry of readdirSafe(nested)) {
    try {
      renameSync(path.join(nested, entry), path.join(objectsDir, entry))
      moved += 1
    } catch { /* keep going */ }
  }
  try {
    rmSync(nested, { recursive: true, force: true })
  } catch { /* ignore */ }
  return moved
}

/** Stage the kit in a throwaway dir and publish it into the store atomically. */
export async function syncKit(storePathsValue, specDir, options = {}) {
  const stage = mkdtemp('sd-kit-')
  try {
    const result = await cli(['spec', 'init', '--agent', agentFor(specDir), '--force'], {
      cwd: stage, timeoutMs: options.timeoutMs ?? 240000, signal: options.signal, maxOutputBytes: 500000,
    })
    const landed = path.join(stage, specDir)
    if (!existsSync(path.join(landed, 'skills'))) {
      return { ok: false, error: 'sharedev spec init 没有产出 skills 目录', exitCode: result.code, raw: tail(result.out, 600) }
    }
    const destination = storePathsValue.kitPlatform(specDir)
    const tmp = path.join(storePathsValue.kit, `.tmp-${specDir.replace(/[^a-z0-9]/gi, '')}-${Date.now()}`)
    const files = copyTree(landed, tmp)
    const { backup } = publish(tmp, destination)
    const version = (stripAnsi(result.out).match(/version:?\s*([0-9][0-9A-Za-z.+-]*)/) || [])[1] || null
    return {
      ok: true, version, files, backup, destination,
      skills: readdirSafe(path.join(destination, 'skills')).length,
      specs: readdirSafe(path.join(destination, 'specs')).length,
    }
  } catch (error) {
    return { ok: false, error: String(error?.message || error) }
  } finally {
    try {
      rmTree(stage)
    } catch { /* best effort */ }
  }
}

function mkdtemp(prefix) {
  return mkdtempSync(path.join(os.tmpdir(), prefix))
}

function rmTree(target) {
  try {
    rmSync(target, { recursive: true, force: true })
  } catch { /* best effort */ }
}

/**
 * Pull this tenant's APL sources and PWC resources into the PROJECT working tree.
 *
 * These are the directories the kit skills expect next to `.sharedev/`:
 *   package/fx/custom/apl/script/*.groovy   (APL sources, only when the tenant has functions)
 *   pwc/components/<apiName>/               (PWC components)
 *   pwc/plugins/<apiName>/                  (PWC plugins)
 * `sharedev init` writes them only when credentials already exist; without them it records
 * `pending-pulls.json` and redeems it on the next `auth login`. After a plugin-created
 * tenant we may already be past that point, so this pulls them explicitly.
 *
 * Known CLI defect (observed on 0.0.5-rc.11): `apl pull --all` prints `ERROR undefined` and
 * exits non-zero when the tenant has zero functions. That is not a real failure, so the
 * empty case is detected from `apl list` first and reported as skipped.
 */
export async function pullSources(cwd, options = {}) {
  const results = {}
  const count = await cli(['apl', 'list'], { cwd, timeoutMs: 60000 })
  const aplCount = Number((stripAnsi(count.out).match(/Fetched\s+(\d+)\s+APL/i) || [])[1])
  results.apl = Number.isFinite(aplCount) ? { counted: aplCount } : { counted: null, raw: tail(count.out, 200) }
  if (aplCount > 0) {
    const r = await cli(['apl', 'pull', '--all'], { cwd, timeoutMs: options.timeoutMs ?? 300000, signal: options.signal })
    results.apl.exitCode = r.code
    results.apl.raw = tail(r.out, 400)
  } else {
    results.apl.skipped = '该租户没有 APL 函数'
  }
  for (const type of ['component', 'plugin']) {
    const r = await cli(['pwc', 'pull', '--all', '--type', type], { cwd, timeoutMs: 300000, signal: options.signal })
    const summary = stripAnsi(r.out).match(/target=(\d+), success=(\d+), failed=(\d+)/)
    results[type] = {
      exitCode: r.code,
      target: summary ? Number(summary[1]) : null,
      success: summary ? Number(summary[2]) : null,
      failed: summary ? Number(summary[3]) : null,
      raw: tail(r.out, 300),
    }
  }
  const ok = (results.apl.exitCode ?? 0) === 0
    && (results.component.failed ?? 0) === 0 && (results.plugin.failed ?? 0) === 0
  return { ok, ...results }
}
