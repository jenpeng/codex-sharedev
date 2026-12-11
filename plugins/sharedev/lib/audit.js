/**
 * Environment facts and the readiness gate.
 *
 * `status` deliberately does not reimplement `sharedev-auto`'s preflight: it runs that
 * script (read-only by contract) when present and merges its verdict with plugin-level
 * facts the script cannot know — the profile registry, store layout, link health, CLI
 * currency. When the script is absent the gate degrades to plugin checks only and says
 * so, instead of inventing a pass.
 *
 * @module dsh-sharedev/audit
 */

import { existsSync, readdirSync, realpathSync, statSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { extendedPath, run } from './proc.js'
import { formatBytes, inspectPath, readKitVersion, storePaths, treeSignature } from './store.js'
import { profileHealth, readSettings } from './profiles.js'
import { authStatus, installedVersion, latestVersion, specVersion } from './cli.js'

/** Absolute path of the orchestrator's own preflight script, if installed. */
export function preflightScript(workspaceRoot, specDir) {
  const file = path.join(workspaceRoot, specDir || '.codex', 'skills', 'sharedev-auto', 'scripts', 'preflight.py')
  return existsSync(file) ? file : undefined
}

/**
 * Run preflight.py and extract its JSON report. The script prints JSON followed by a
 * Chinese summary; only the JSON block is parsed, and a parse failure yields `null`
 * rather than a fabricated result.
 * @returns {Promise<{available: boolean, exitCode: number|null, report: object|null, summary: string}>}
 */
export async function runPreflight(workspaceRoot, specDir) {
  const script = preflightScript(workspaceRoot, specDir)
  if (!script) return { available: false, exitCode: null, report: null, summary: '未找到 preflight.py（kit 未同步或 spec 目录不是 .codex）' }
  const python = findPython()
  if (!python) return { available: false, exitCode: null, report: null, summary: '未找到 python3，无法执行 preflight' }
  const result = await run({ argv: [python, script, '--workspace-root', path.resolve(workspaceRoot)] },
    { cwd: path.resolve(workspaceRoot), envPath: extendedPath(), timeoutMs: 120000 })
  return { available: true, exitCode: result.code, ...extractPreflight(result.out) }
}

/**
 * The interpreter used to run the orchestrator's preflight script.
 *
 * Windows exposes `python.exe` on PATH and has no `python3.exe` convention, so the POSIX
 * absolute probes always miss there and preflight silently degraded to `unchecked` on every
 * Windows run. `py.exe` is deliberately not used: it needs a `-3` argument before the script,
 * which this fixed argv cannot express.
 *
 * `platform` / `exists` / `pathDirs` are injectable so the Windows branch is actually
 * exercised by the suite instead of only existing in source.
 */
export function findPython(options = {}) {
  const platform = options.platform ?? process.platform
  const exists = options.exists ?? existsSync
  const dirs = options.pathDirs ?? extendedPath().split(path.delimiter)
  if (platform === 'win32') {
    for (const dir of dirs) {
      if (!dir) continue
      for (const name of ['python.exe', 'python3.exe']) {
        const found = path.join(dir, name)
        if (exists(found)) return found
      }
    }
    return 'python'
  }
  for (const candidate of ['/usr/bin/python3', '/usr/local/bin/python3', '/opt/homebrew/bin/python3']) {
    if (exists(candidate)) return candidate
  }
  return 'python3'
}

/** Split preflight stdout into its JSON report and human summary. */
export function extractPreflight(output) {
  const text = output || ''
  const start = text.indexOf('{')
  if (start < 0) return { report: null, summary: text.slice(0, 400) }
  let depth = 0
  let end = -1
  let inString = false
  let escaped = false
  for (let i = start; i < text.length; i += 1) {
    const ch = text[i]
    if (inString) {
      if (escaped) escaped = false
      else if (ch === '\\') escaped = true
      else if (ch === '"') inString = false
      continue
    }
    if (ch === '"') inString = true
    else if (ch === '{') depth += 1
    else if (ch === '}') {
      depth -= 1
      if (depth === 0) { end = i; break }
    }
  }
  if (end < 0) return { report: null, summary: text.slice(0, 400) }
  try {
    return {
      report: JSON.parse(text.slice(start, end + 1)),
      summary: text.slice(end + 1).replace(/^[\s\-─=]*摘要[\s\-─=]*/, '').trim().slice(0, 700),
    }
  } catch (error) {
    return { report: null, summary: `preflight JSON 解析失败: ${String(error?.message || error)}` }
  }
}

/**
 * The link contract, taken from preflight.py's required-directory checks:
 *
 *   enterprise-specs        <EA>/.sharedev/specs
 *   workspace-skills        <ws>/<spec-dir>/skills
 *   enterprise-skills       <EA>/<spec-dir>/skills
 *   dev-metadata-objects    <EA>/.sharedev/dev-metadata/objects
 *   docs                    <EA>/.sharedev/docs   (else global ~/.sharedev/docs)
 *
 * Every one of those is blocking when absent, so each path must exist — and a symlink
 * satisfies it exactly as a real directory does. That is why this plugin links the store
 * instead of installing a provider: the skills path may be a link, it may not be gone.
 *
 * @returns {Array<{target: string, link: string, want: string, state: string, note: string}>}
 */
export function requiredLinks(profile, storeRoot, specDir, workspaceRoot) {
  const dir = specDir || profile.specDir || '.codex'
  const p = storePaths(storeRoot)
  const sd = path.join(profile.rootPath, '.sharedev')
  // The store owns the docs path; it is itself a link to the CLI's fixed global root.
  const docsSource = p.docs
  const keyDir = p.metadata(profile.key || profile.name)
  const specsSource = p.kitSpecs(dir)
  const skillsSource = existsSync(p.kitSkillsAggregated(dir)) ? p.kitSkillsAggregated(dir) : p.kitSkills(dir)
  const ws = path.resolve(workspaceRoot || profile.rootPath)
  const items = [
    { target: 'workspaceSkills', link: path.join(ws, dir, 'skills'), want: skillsSource },
    // store/docs itself is pointed at the global root by ensureStore(); see store.js.
    { target: 'enterpriseSkills', link: path.join(profile.rootPath, dir, 'skills'), want: skillsSource },
    // The platform spec dir (<ea>/.dsh/specs) is the same content as .sharedev/specs and
    // comes from the same kit: leaving it as a copy would let the two drift apart silently
    // after a `sharedev spec init --force` or a kit sync.
    { target: 'platformSpecs', link: path.join(profile.rootPath, dir, 'specs'), want: specsSource },
    { target: 'enterpriseSpecs', link: path.join(sd, 'specs'), want: specsSource },
    { target: 'docs', link: path.join(sd, 'docs'), want: docsSource },
    { target: 'devMetadata', link: path.join(sd, 'dev-metadata'), want: keyDir },
    { target: 'devMetadataObjects', link: path.join(sd, 'dev-metadata', 'objects'), want: path.join(keyDir, 'objects') },
  ]
  return items.map(describeLink)
}

/**
 * Classify one required path.
 *
 * `identical` means a real directory whose name+size signature equals the store source:
 * it can be replaced by a link without losing anything, so it needs no confirmation.
 * Anything else that is a real directory may hold local customization and does.
 */
function describeLink(item) {
  // A child of an already-linked parent resolves into the store itself: it is the same
  // inode as `item.want`, so linking or retiring it would move the store's own data.
  // Such a path is verified, never rewritten.
  if (isSameObject(item.link, item.want)) return { ...item, state: 'ok', note: '经由父链即公共库本体', entries: inspectPath(item.link).entries ?? 0 }
  const info = inspectPath(item.link)
  let state = 'missing'
  let note
  if (info.kind === 'link') {
    state = samePath(info.target, item.want) ? 'ok' : 'wrong-target'
    note = `-> ${info.target}`
  } else if (info.kind === 'dir') {
    if ((info.entries || 0) === 0) {
      // Empty: it already satisfies a directory check, and swapping it for a link cannot
      // lose data, so it is auto-convergent rather than a conflict.
      state = 'empty-dir'
      note = '空目录'
    } else {
      const sourceExists = existsSync(item.want)
      state = sourceExists && treeSignature(item.link) === treeSignature(item.want) ? 'identical' : 'real-dir'
      // `identical` is a name+size verdict only: the byte-level check happens in link()
      // right before the swap. Saying "内容一致" here made a byte-different tree look
      // already verified and made the subsequent conflict look like a plugin bug.
      note = `真实目录 ${info.entries} 项${state === 'identical' ? '（名字与大小一致，字节级未复核）' : '（与公共库有差异）'}`
    }
  } else if (info.kind === 'file') {
    state = 'real-file'
    note = '真实文件'
  }
  if (!existsSync(item.want) && state !== 'ok') note = `${note || ''}；公共库侧还没有 ${item.want}`.trim()
  return { ...item, state, note, entries: info.entries ?? 0 }
}

/**
 * Whether a path and a store target are literally the same object.
 *
 * `realpathSync` follows every parent symlink, so `<EA>/.sharedev/dev-metadata/objects`
 * (through its linked parent) and `<store>/dev-metadata/<p>/objects` compare equal. This is
 * the check that stops a link pass from archiving the store's own metadata directory.
 */
function isSameObject(link, want) {
  try {
    return existsSync(link) && existsSync(want) && realpathSync(link) === realpathSync(want)
  } catch {
    return false
  }
}

function samePath(a, b) {
  if (!a || !b) return false
  return path.resolve(a) === path.resolve(b) || a === b
}

/**
 * The directory `preflight.py --workspace-root` must receive.
 *
 * The script derives `<enterpriseRoot>` from the folder that actually holds
 * `.sharedev/settings.json` (its own fallback chain). Pointing it at a DSH workspace root
 * that only *contains* tenant folders makes it exit early with blockers that do not exist
 * for the tenant being checked, so prefer the active profile's project directory.
 */
export function preflightRoot(workspaceRoot, profile) {
  for (const dir of [profile && profile.rootPath, workspaceRoot].filter(Boolean)) {
    if (existsSync(path.join(dir, '.sharedev', 'settings.json')) || existsSync(path.join(dir, 'settings.json'))) {
      return path.resolve(dir)
    }
  }
  return path.resolve(workspaceRoot)
}

/**
 * Aggregate everything `sharedev_store.status` reports.
 * @param {{workspaceRoot: string, storeRoot: string, specDir?: string,
 *   profiles: object[], activeProfile: string|null, probe?: boolean}} input
 */
export async function buildStatus(input) {
  const p = storePaths(input.storeRoot)
  const specDir = input.specDir || '.codex'
  const cli = await installedVersion()
  // The CLI package and the spec template are two different artifacts: `sharedev -v`
  // reports 0.0.5-rc.x while `sharedev spec version` reports 1.0.0-rc.x. Reporting only
  // "installed" hid that a CLI can sit several releases behind npm, so the registry lookup
  // runs here and its result is reported BESIDE — never merged with — the spec verdict.
  // A blocked registry leaves `latest` null and says why.
  const cliRemote = cli ? await latestVersion(input.workspaceRoot) : { ok: false, error: 'CLI 未安装' }
  const cliBehind = Boolean(cli && cliRemote.ok && cliRemote.version && cliRemote.version !== cli)
  const kit = readKitVersion(input.storeRoot)
  const skills = inspectPath(p.kitSkills(specDir))
  const specs = inspectPath(p.kitSpecs(specDir))
  const docs = inspectPath(p.docs)
  const profiles = []
  for (const profile of input.profiles) {
    const entry = {
      name: profile.name,
      ea: profile.enterpriseEA,
      domain: profile.domain,
      root: profile.rootPath,
      active: profile.name === input.activeProfile,
      links: requiredLinks(profile, input.storeRoot, specDir, input.workspaceRoot),
      health: profileHealth(input.workspaceRoot, profile, p),
    }
    if (existsSync(profile.rootPath)) {
      if (!input.probe) {
        const auth = await authStatus(profile.rootPath)
        entry.auth = auth.state
        entry.authDetail = auth.detail
        const version = await specVersion(profile.rootPath)
        entry.spec = { local: version.local, latest: version.latest, behind: version.behind }
      }
    } else {
      entry.auth = 'ROOT_MISSING'
    }
    profiles.push(entry)
  }
  const active = input.profiles.find((entry) => entry.name === input.activeProfile) || null
  const root = preflightRoot(input.workspaceRoot, active)
  const preflight = await runPreflight(root, specDir)
  return {
    ok: true,
    workspaceRoot: input.workspaceRoot,
    preflightRoot: root,
    store: {
      root: p.root,
      kitVersion: kit?.version ?? null,
      syncedAt: kit?.at ?? null,
      skills: { count: skills.entries || 0, bytes: formatBytes(skills.bytes || 0), present: skills.kind === 'dir' },
      specs: { count: specs.entries || 0, present: specs.kind === 'dir' },
      docs: { path: p.docs, kind: docs.kind, target: docs.target || p.docsSource, entries: docs.entries || 0, bytes: formatBytes(docs.bytes || 0) },
      metadataKeys: listKeys(p),
    },
    cli: {
      installed: cli,
      latest: cliRemote.version ?? null,
      needsUpdate: cliBehind,
      lookupError: cliRemote.ok ? undefined : cliRemote.error,
    },
    profiles,
    preflight: {
      available: preflight.available,
      exitCode: preflight.exitCode,
      blocking: preflight.report?.blocking ?? [],
      nextActions: preflight.report?.next_actions ?? [],
      summary: preflight.summary,
    },
  }
}

function listKeys(p) {
  const dir = path.join(p.root, 'dev-metadata')
  if (!existsSync(dir)) return []
  try {
    return readdirSync(dir).filter((name) => {
      try {
        return statSync(path.join(dir, name)).isDirectory()
      } catch {
        return false
      }
    })
  } catch {
    return []
  }
}

/** Settings snapshot for command output; carries no secret material. */
export function settingsSnapshot(enterpriseRoot) {
  const read = readSettings(enterpriseRoot)
  if (!read.ok) return { ok: false, error: read.error }
  return { ok: true, ...read.settings }
}

/** Compact one-line rendering used by `/sd status`. */
export function statusLine(status) {
  const active = status.profiles.find((profile) => profile.active)
  return [
    `CLI ${status.cli.installed || '未安装'}${status.cli.needsUpdate ? `（落后，npm ${status.cli.latest}）` : ''}${status.cli.lookupError ? '（未查到最新版）' : ''}`,
    `kit ${status.store.kitVersion || '未同步'}（${status.store.skills.count} 技能）`,
    `profile ${active ? `${active.name}/${active.auth || '?'}` : '无'}`,
    `阻断 ${status.preflight.available ? status.preflight.blocking.length : '?'}`,
  ].join(' · ')
}

/** Where the product docs really live, for reporting. */
export const globalDocsRoot = () => path.join(os.homedir(), '.sharedev', 'docs')
