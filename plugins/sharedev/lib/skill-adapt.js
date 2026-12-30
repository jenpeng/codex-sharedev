/**
 * Adapt the PUBLIC `sharedev-auto` skill into the plugin's own asset form.
 *
 * Why this exists: `sharedev-auto` (in the shared kit under the store) carries its own
 * "check & update the local skills/docs/metadata" routine, written for a plain `<spec-dir>`
 * install. That routine conflicts with this plugin's model, where `<spec-dir>/skills` is a
 * SYMLINK into the shared store and must never be `rsync`-overwritten — and `sharedev-auto`
 * is itself one of the skills being refreshed, so it can't simply live in the store and
 * track updates while also obeying the store's single-source rule.
 *
 * The resolution mirrors `sharedev-init`: keep a plugin-owned copy under `assets/`, served
 * by `sharedev_skill.read`, and RE-DERIVE it from the latest store copy each time so the
 * plugin always tracks upstream. The derivation is a pure text transform — the public skill
 * is never modified — that:
 *   1. prepends an "adapted-for-plugin" header declaring that path variables resolve to the
 *      plugin's model and that the store-update routine is replaced by `/sd sync`;
 *   2. replaces the one conflicting section ("技能模板版本自检与本地资料库强制拉取", whose
 *      `sharedev spec update` + `rsync --delete` + `dev-metadata download` would clobber the
 *      symlinked single-source tree) with the plugin-equivalent: keep the symlink, refresh
 *      the store via the plugin, verify links — no rsync, no local copy.
 *
 * Everything else in the body and references stays verbatim; references are re-synced too
 * so the served tree is complete, but their text is not rewritten (they are read on demand
 * and the header's authority note covers the same rules).
 *
 * @module dsh-sharedev/skill-adapt
 */

import { copyFileSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync, realpathSync, rmSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { createDirLink } from './fslink.js'

/**
 * Skills this adapter materializes into the bundle's assets, in application order.
 *
 * `sharedev-auto` is the original case: it carries a whole "check & update the local
 * skills/docs/metadata" section whose `spec update` + `rsync --delete` would clobber the
 * symlinked single-source tree. Two more skills carry the same hazard in a lighter form —
 * a single executable line inside their own runbook rather than a dedicated section:
 *
 * - `sharedev-config-package-migrate` (Phase 0 step 2): `sharedev spec update` + `rsync`.
 * - `sharedev-mock-data` (Phase A): `sharedev docs download && sharedev spec update`.
 * - `sharedev-config-package-export` (Phase 0 step 3): `dev-metadata download --output …`
 *   writes a REAL directory over what must stay a store-managed link.
 *
 * They are adapted the same way as `sharedev-auto` — a plugin-owned copy re-derived from the
 * store on every refresh, so the public skill is never modified and upstream tracking keeps
 * working. Each entry declares HOW to rewrite: a whole `heading` section, or a list of
 * `lines` (exact executable command lines) to replace in place.
 */
export const ADAPTED_SKILLS = [
  { name: 'sharedev-auto', heading: '## 技能模板版本自检与本地资料库强制拉取' },
  {
    name: 'sharedev-config-package-migrate',
    lines: [
      {
        match: '`sharedev spec version`，落后则 `sharedev spec update` 后 `rsync -av --delete <enterpriseRoot>/.trae/skills/ <workspaceRoot>/.trae/skills/`。',
        replace: '技能/specs 更新走插件（**不要** `spec update` / `rsync`）：`sharedev_store.sync {targets:["kit"]}`，软链即刻全体生效。',
      },
    ],
  },
  {
    name: 'sharedev-mock-data',
    lines: [
      {
        match: 'sharedev docs download && sharedev spec update          # 刷新文档与规范',
        replace: 'sharedev_store.sync {targets:["docs","kit"]}          # 插件语义：刷新文档与技能/specs（勿用 spec update）',
      },
    ],
  },
  {
    name: 'sharedev-config-package-export',
    lines: [
      {
        match: '`dev-metadata download --all --output .sharedev/dev-metadata` 刷新本地字典（枚举与 Phase 1 都依赖它）',
        replace: '`sharedev_store.sync {targets:["metadata"]}` 刷新本地字典（枚举与 Phase 1 都依赖它；**不要**手工 `dev-metadata download --output` 覆盖软链）',
      },
    ],
  },
]

/** Back-compat: the original single adapted skill name. */
export const ADAPTED_SKILL = 'sharedev-auto'

/** Every adapted skill name, for aggregate wiring. */
export const ADAPTED_SKILL_NAMES = ADAPTED_SKILLS.map((s) => s.name)

/** Where the plugin keeps a skill's derived copy (beside sharedev-init). */
export function adaptedAssetDir(assetRoot, name = ADAPTED_SKILL) {
  return path.join(assetRoot, name)
}

/**
 * The header injected at the top of the adapted SKILL.md body. Deliberately explicit about
 * authority: when the body or a reference says `rsync`/`spec update`, THIS header wins.
 */
export const ADAPT_HEADER = adaptHeaderFor(ADAPTED_SKILL)

const ASK_TOOL_NAMES = ['AskUserQuestion', 'ask_user_question', 'NotifyUser']
const USER_INPUT_MARKER = '<!-- sharedev:request-user-input -->'
const USER_INPUT_NOTICE = `${USER_INPUT_MARKER}
> **ShareDev/Codex 统一确认规则（插件自动注入，优先级高于下文）**
>
> 凡是要求用户确认、选择、补充参数、授权完成或继续执行的地方，必须调用宿主原生
> \`request_user_input\` 并等待用户回复。不得使用其它平台的问询工具、正文裸提问、
> 自行采用需要用户确认的值，或用 MCP 工具返回值假装已经弹出卡片。
`

/**
 * Normalize every user-ask tool name to the Codex-native `request_user_input`.
 * This runs on the served skill tree, so upstream markdown is never edited by hand.
 */
export function normalizeAskTools(text) {
  let out = String(text || '')
  for (const name of ASK_TOOL_NAMES) {
    out = out.split(name).join('request_user_input')
  }
  return out
}

/** Add the universal confirmation rule once, after frontmatter when present. */
export function ensureUserInputNotice(text) {
  const source = String(text || '')
  if (source.includes(USER_INPUT_MARKER)) return source
  const fm = /^(---\r?\n[\s\S]*?\r?\n---\r?\n)/.exec(source)
  if (fm) return fm[1] + USER_INPUT_NOTICE + source.slice(fm[1].length)
  return USER_INPUT_NOTICE + source
}

/** Recursively normalize Markdown under one skills tree. */
export function normalizeSkillTree(root) {
  let files = 0
  let replacements = 0
  let notices = 0
  const walk = (dir) => {
    if (!existsSync(dir)) return
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        walk(file)
      } else if (entry.isFile() && (entry.name.endsWith('.md') || entry.name.endsWith('.yaml') || entry.name.endsWith('.yml'))) {
        const raw = readFileSync(file, 'utf8')
        let next = normalizeAskTools(raw)
        if (entry.name === 'SKILL.md') {
          const withNotice = ensureUserInputNotice(next)
          if (withNotice !== next) notices += 1
          next = withNotice
        }
        if (next !== raw) {
          writeFileSync(file, next)
          files += 1
          for (const name of ASK_TOOL_NAMES) replacements += raw.split(name).length - 1
        }
      }
    }
  }
  walk(root)
  return { files, replacements, notices }
}

/** Build the adapted-for-plugin header for one skill name. */
export function adaptHeaderFor(name) {
  return `> ⚠️ **本技能已由 dsh-sharedev 插件适配（自动生成，勿手改）**
>
> 本文件由插件从公共库 \`${name}\` 的最新版本派生并转换而来，用于「一个工作区多租户、技能与 specs 以软链单源共享」的插件模型。**当下文或 references 中的规则与本头部冲突时，以本头部为准。**
>
> **路径变量的插件解析（覆盖下文「技能模板版本自检」与「本地资料库强制拉取」）：**
> - \`<enterpriseRoot>\`：活动租户工程目录，即环境变量 \`$DSH_ENTERPRISE_ROOT\`（所有 CLI 命令在此执行）。
> - \`<workspaceRoot>\`：工作区根目录，即 \`$DSH_SHAREDEV_WORKSPACE_ROOT\`（含 \`.dsh/sharedev/profiles.json\` 多租户注册表）。
> - \`<spec-dir>\`：\`$DSH_SPEC_DIR\`（本插件下为 \`.dsh\`）。
> - \`<enterpriseRoot>/<spec-dir>/skills\` 与 \`<spec-dir>/skills\`：**均是指向公共库的软链**（\`~/.dsh/sharedev-store/kit/.dsh/skills\`），是单源共享，**禁止 rsync 覆盖或删除重建**。
>
> **资料库更新以插件为准（替换原文的 spec update / rsync --delete / dev-metadata download 一整段）：**
> - 技能/specs 更新：刷新公共库即可全体生效 —— 调 \`sharedev_store.sync {targets:["kit"]}\`；**不要** 用 \`rsync -av --delete\` 把软链换成实体拷贝（会破坏单源并导致 \`/sd sync\` 刷新失效）。
> - 文档 docs：真源在 \`$HOME/.sharedev/docs\`，工程侧为软链；缺失时 \`sharedev_store.sync {targets:["docs"]}\`。
> - 对象元数据：\`sharedev_store.sync {targets:["metadata"]}\`（按租户分键写公共库）。
> - 启动自检：用插件的 \`/sd status\` / \`sharedev_store.doctor\`（软链一致性 + 对象计数 + 反向不变量），**不要**依赖 \`scripts/preflight.py\` 的 rsync/spec-update 路径动作；若需其业务检查，可在 \`cd $DSH_ENTERPRISE_ROOT\` 下运行并**仅采纳 blocking/next_actions 中与本次需求有关的部分**，忽略其 spec-update/rsync 建议。
>
> **用户确认统一走宿主原生 \`request_user_input\`：** 下文或 references 里的
> \`AskUserQuestion\`、\`ask_user_question\`、\`NotifyUser\` 均在服务时自动改写为
> \`request_user_input\`；不要调用其它平台的问询工具，也不要用正文或卡片文件代替确认。

`
}

/** The exact section heading the adapter replaces (from the store skill's SKILL.md). */
const CONFLICT_HEADING = '## 技能模板版本自检与本地资料库强制拉取'

/** The plugin-equivalent replacement for the conflicting section. */
const REPLACEMENT_SECTION = `## 技能模板与资料库更新（插件语义）

本工作区的技能与 specs 是**指向公共库的单源软链**，更新只需刷新公共库，无需 rsync/复制；本技能的更新动作统一走插件：

\`\`\`text
# 技能/specs 最新版：刷新公共库（全体租户软链即刻生效）
sharedev_store.sync { targets: ["kit"] }

# 文档 docs（真源 $HOME/.sharedev/docs，工程侧软链）
sharedev_store.sync { targets: ["docs"] }

# 本期租户对象元数据（按租户分键写公共库）
sharedev_store.sync { targets: ["metadata"] }

# 自检：软链一致性 + 对象计数 + 反向不变量
sharedev_store.doctor { profile: "<活跃租户>" }
\`\`\`

> 🔴 **不要** 执行 \`rsync -av --delete <enterpriseRoot>/<spec-dir>/skills/ <workspaceRoot>/<spec-dir>/skills/\`：目标是指向公共库的软链，rsync 会把它换成实体拷贝，破坏单源并让 \`/sd sync\` 后续刷新失效。
> 🔴 **不要** 用 \`sharedev spec update\` 覆盖已软链的技能目录；版本更新以 \`sharedev_store.sync {targets:["kit"]}\` 为准。
> 🔴 \`dev-metadata download\`/\`docs download\` 的落点在插件模型下由 store 统一管理，不要手工指定到工程目录覆盖软链。
> 📌 本技能自身也在更新范围内：每次调用都从公共库重新派生（见文首适配头），因此始终跟随上游最新版。

`

/**
 * Transform a store skill's SKILL.md text into the plugin-adapted form.
 * Pure: same input → same output. Throws when the declared conflict cannot be located, so a
 * silent drift in the upstream skill surfaces as an error rather than a broken adaptation.
 *
 * Two rewrite modes, chosen by what the entry declares:
 * - `heading`: replace a whole section (heading … next `***`/`## `) with REPLACEMENT_SECTION.
 * - `lines`:   replace exact executable lines in place (used where the hazard is one command
 *              inside the skill's own runbook rather than a standalone section).
 *
 * @param {string} raw the store SKILL.md text
 * @param {object} [entry] the ADAPTED_SKILLS entry (defaults to sharedev-auto)
 * @returns {string} the adapted SKILL.md text
 */
export function adaptSkillMd(raw, entry = ADAPTED_SKILLS[0]) {
  const text = String(raw || '')
  // 1) Insert the plugin header right after the frontmatter + H1 title line, or at the very
  //    top of the body if the layout differs. Keep frontmatter intact for the skill parser.
  const fmMatch = /^(---\r?\n[\s\S]*?\r?\n---\r?\n)/.exec(text)
  const frontmatter = fmMatch ? fmMatch[1] : ''
  let body = fmMatch ? text.slice(frontmatter.length) : text
  // Place the header after the first H1 heading if present, else at the top of the body.
  const h1 = /^(#[^\n]*\r?\n)/.exec(body)
  if (h1) {
    body = h1[1] + '\n' + adaptHeaderFor(entry.name) + body.slice(h1[1].length)
  } else {
    body = adaptHeaderFor(entry.name) + body
  }
  // 2) Apply the declared rewrite.
  if (entry.heading) {
    const CONFLICT_HEADING = entry.heading
    const start = body.indexOf(CONFLICT_HEADING)
    if (start === -1) {
      throw new Error(`${entry.name} 适配失败：找不到冲突段落「${CONFLICT_HEADING}」（上游 SKILL.md 结构可能已变，需更新转换规则）`)
    }
    const rest = body.slice(start + CONFLICT_HEADING.length)
    const endRel = (() => {
      const sep = rest.search(/\r?\n\s*\*\*\*\s*\r?\n/)
      const h2 = rest.search(/\r?\n##\s/)
      const candidates = [sep, h2].filter((n) => n !== -1)
      return candidates.length ? Math.min(...candidates) : rest.length
    })()
    const sectionEnd = start + CONFLICT_HEADING.length + endRel
    const before = body.slice(0, start)
    const after = body.slice(sectionEnd)
    return normalizeAskTools(`${frontmatter}${before}${REPLACEMENT_SECTION}${after}`)
  }
  // lines mode: every declared line MUST be found, otherwise the adaptation is stale.
  const lines = entry.lines || []
  if (!lines.length) throw new Error(`${entry.name} 适配规则为空：需声明 heading 或 lines`)
  let out = body
  const missing = []
  for (const { match, replace } of lines) {
    if (!out.includes(match)) { missing.push(match); continue }
    out = out.split(match).join(replace)
  }
  if (missing.length) {
    throw new Error(`${entry.name} 适配失败：找不到待替换命令行 ${missing.map((m) => `「${m.slice(0, 60)}…」`).join('、')}（上游 SKILL.md 可能已改，需更新转换规则）`)
  }
  return normalizeAskTools(`${frontmatter}${out}`)
}

/** Recursively copy a directory (no symlink following), overwriting the target. */
function copyDir(src, dst) {  mkdirSync(dst, { recursive: true })
  for (const entry of readdirSync(src)) {
    const from = path.join(src, entry)
    const to = path.join(dst, entry)
    const st = statSync(from)
    if (st.isDirectory()) copyDir(from, to)
    else if (st.isFile()) copyFileSync(from, to)
    // Symlinks inside the skill are not expected; skip defensively rather than follow.
  }
}

/**
 * Derive the plugin's adapted copy of ONE skill from the store's current version.
 *
 * @param {{storeSkillDir: string, assetRoot: string, entry?: object}} options
 *   storeSkillDir: `<store>/kit/<specDir>/skills/<name>`
 *   assetRoot:     the plugin `assets/` root
 *   entry:         the ADAPTED_SKILLS entry (inferred from the dir name when omitted)
 * @returns {{ok: boolean, source?: string, target?: string, error?: string, skipped?: string}}
 */
export function refreshAdaptedSkill({ storeSkillDir, assetRoot, entry }) {
  const name = entry?.name || path.basename(storeSkillDir)
  const rule = entry || ADAPTED_SKILLS.find((s) => s.name === name)
  const srcMd = path.join(storeSkillDir, 'SKILL.md')
  if (!existsSync(srcMd)) {
    return { ok: false, skipped: `公共库内没有 ${name}（kit 未同步？先 sharedev_store.sync {targets:["kit"]}）`, source: storeSkillDir }
  }
  if (!rule) {
    return { ok: false, skipped: `${name} 没有适配规则（不是插件适配目标）`, source: storeSkillDir }
  }
  let adapted
  try {
    adapted = adaptSkillMd(readFileSync(srcMd, 'utf8'), rule)
  } catch (error) {
    return { ok: false, error: String(error?.message || error), source: srcMd }
  }
  const targetDir = adaptedAssetDir(assetRoot, name)
  try {
    // Copy references + scripts verbatim so the served tree is complete, then overwrite the
    // SKILL.md with the adapted text.
    for (const sub of ['references', 'scripts']) {
      const from = path.join(storeSkillDir, sub)
      if (existsSync(from) && statSync(from).isDirectory()) {
        copyDir(from, path.join(targetDir, sub))
      }
    }
    mkdirSync(targetDir, { recursive: true })
    writeFileSync(path.join(targetDir, 'SKILL.md'), adapted, 'utf8')
  } catch (error) {
    return { ok: false, error: String(error?.message || error), source: srcMd }
  }
  return { ok: true, source: srcMd, target: targetDir }
}

/**
 * Derive EVERY adapted skill from the store. A missing store copy is a skip (kit not synced
 * yet), not a failure — the previous asset stays served. Returns one result per skill.
 *
 * @param {{kitSkillsDir: string, assetRoot: string}} options
 * @returns {{ok: boolean, results: Array<{name: string} & object>, failed: string[]}}
 */
export function refreshAllAdaptedSkills({ kitSkillsDir, assetRoot }) {
  const results = []
  for (const entry of ADAPTED_SKILLS) {
    let one
    try {
      one = refreshAdaptedSkill({ storeSkillDir: path.join(kitSkillsDir, entry.name), assetRoot, entry })
    } catch (error) {
      one = { ok: false, error: String(error?.message || error) }
    }
    results.push({ name: entry.name, ...one })
  }
  const failed = results.filter((r) => !r.ok && !r.skipped).map((r) => r.name)
  return { ok: failed.length === 0, results, failed }
}

/**
 * True when a symlink's target resolves into a plugin bundle cache (an installed version).
 * An aggregate link pointing there is a stale pin: when Codex installs a newer plugin
 * version, the old cache directory disappears but the link text keeps naming it.
 */
function pointsIntoPluginCache(link) {
  let raw
  try { raw = readlinkSync(link) } catch { return false }
  return /[\\/]\.codex[\\/]plugins[\\/]cache[\\/]/.test(raw)
}

/**
 * Repair aggregate entries pinned to an old plugin cache version. Codex installs each
 * version into its own cache directory, while the shared store aggregate survives across
 * upgrades — so a one-time `buildAdaptedSkillsAggregate` leaves the five owned skills
 * pointing at whichever version happened to run the first sync (e.g. 1.3.3), even after
 * 1.3.7 is active. Repoint every such entry to this bundle's own `assetRoot/<name>`,
 * normalize its markdown for the host, and re-derive adapted skills from the current kit.
 *
 * @param {{aggregateDir: string, kitSkillsDir: string, assetRoot: string}} o
 * @returns {{ok: boolean, repointed: string[], refreshed: string[], error?: string}}
 */
export function repairStalePluginSkillLinks({ aggregateDir, kitSkillsDir, assetRoot }) {
  const repointed = []
  const failed = []
  if (!assetRoot || !existsSync(aggregateDir)) return { ok: true, repointed, refreshed: [] }
  let names = []
  try { names = readdirSync(aggregateDir) } catch (error) {
    return { ok: false, repointed, refreshed: [], error: String(error?.message || error) }
  }
  for (const name of names) {
    const link = path.join(aggregateDir, name)
    let target
    try { target = path.join(assetRoot, name); if (!existsSync(target)) continue } catch { continue }
    let stale = false
    try {
      if (!lstatSync(link).isSymbolicLink()) continue
      stale = pointsIntoPluginCache(link) && path.resolve(readlinkSync(link)) !== path.resolve(target)
    } catch { continue }
    if (!stale) continue
    try {
      unlinkSync(link)
      const made = createDirLink(target, link)
      if (!made.ok) throw new Error(made.error)
      normalizeSkillTree(target)
      repointed.push(name)
    } catch (error) {
      failed.push(`${name}: ${String(error?.message || error)}`)
    }
  }
  const refresh = refreshAllAdaptedSkills({ kitSkillsDir, assetRoot })
  const refreshed = refresh.results.filter((r) => r.ok).map((r) => r.name)
  for (const name of refreshed) {
    const link = path.join(aggregateDir, name)
    const target = path.join(assetRoot, name)
    try {
      if (lstatSync(link).isSymbolicLink() && path.resolve(readlinkSync(link)) === path.resolve(target)) continue
    } catch { /* absent */ }
    try {
      if (lstatSync(link).isSymbolicLink()) unlinkSync(link)
      else if (existsSync(link)) rmSync(link, { recursive: true, force: true })
      const made = createDirLink(target, link)
      if (!made.ok) throw new Error(made.error)
      normalizeSkillTree(target)
      if (!repointed.includes(name)) repointed.push(name)
    } catch (error) {
      failed.push(`${name}: ${String(error?.message || error)}`)
    }
  }
  // Validate the aggregate can actually be entered (dangling links make existsSync false).
  let valid = true
  try { realpathSync(aggregateDir) } catch { valid = false }
  if (failed.length || !valid) {
    return { ok: false, repointed, refreshed, error: `${failed.join('; ') || '聚合目录仍不可达'}` }
  }
  return { ok: true, repointed, refreshed }
}

/**
 * Build (or refresh) the AGGREGATED skills directory that the project links to. The dir is
 * a real directory whose entries are per-skill symlinks: plugin-OWNED skills point into the
 * bundle's `assets/<name>` (the adapted copy), everything else points into the store kit.
 * `.dsh/skills` then stays a SINGLE symlink to this aggregate — the whole-dir-link model is
 * preserved, but the served `sharedev-auto` is the adapted one, never the store's native.
 *
 * Only entries inside the aggregate dir are (re)written; the kit is never modified.
 *
 * @param {{aggregateDir: string, kitSkillsDir: string, assetRoot: string, ownedSkills: string[]}} o
 * @returns {{ok: boolean, reconciled: string[], error?: string}}
 */
export function buildAdaptedSkillsAggregate({ aggregateDir, kitSkillsDir, assetRoot, ownedSkills }) {
  const owned = new Set(ownedSkills || [])
  const reconciled = []
  const failed = []
  try {
    mkdirSync(aggregateDir, { recursive: true })
    const kitNames = existsSync(kitSkillsDir)
      ? readdirSync(kitSkillsDir).filter((n) => { try { return statSync(path.join(kitSkillsDir, n)).isDirectory() } catch { return false } })
      : []
    const names = [...new Set([...kitNames, ...owned])]
    for (const name of names) {
      const link = path.join(aggregateDir, name)
      let want
      if (owned.has(name)) {
        want = path.join(assetRoot, name)
        if (!existsSync(want)) want = path.join(kitSkillsDir, name) // fallback until adapted asset exists
      } else {
        want = path.join(kitSkillsDir, name)
      }
      if (!existsSync(want)) continue
      let isLink = false
      try { isLink = lstatSync(link).isSymbolicLink() } catch { /* absent */ }
      if (isLink && safeReadlink(link) === want) continue
      try {
        if (isLink) unlinkSync(link)
        else if (existsSync(link)) rmSync(link, { recursive: true, force: true })
        // These aggregate links ARE the single-source mechanism. On Windows a privileged
        // symlink fails with EPERM unless Developer Mode is on, so the junction-first helper
        // picks the kind — and a failure must fail the build instead of leaving an aggregate
        // whose entries silently point nowhere.
        const made = createDirLink(want, link)
        if (made.ok) reconciled.push(`${name} -> ${want} (${made.kind})`)
        else {
          failed.push(name)
          reconciled.push(`! ${name}: ${made.error}${made.hint ? ` — ${made.hint}` : ''}`)
        }
      } catch (error) {
        failed.push(name)
        reconciled.push(`! ${name}: ${String(error?.message || error)}`)
      }
    }
    if (failed.length) return { ok: false, reconciled, error: `链接创建失败（${failed.length} 个）: ${failed.slice(0, 5).join(', ')}` }
    return { ok: true, reconciled }
  } catch (error) {
    return { ok: false, reconciled, error: String(error?.message || error) }
  }
}

function safeReadlink(p) {
  try { return readlinkSync(p) } catch { return null }
}

/**
 * Point `linkPath` (e.g. `.dsh/skills`) at `targetDir` as a directory symlink. Idempotent.
 * If `linkPath` is already such a symlink → no-op. If it is a different symlink → repoint
 * (its target — the kit or an old aggregate — is never touched). If it is a real directory,
 * it is NOT destroyed (could hold local data); it is reported and left as-is, so a hand-made
 * copy is never silently removed.
 *
 * @returns {{ok: boolean, state: 'already'|'linked'|'real-dir-kept'|'error', error?: string}}
 */
export function pointSymlinkTo(linkPath, targetDir) {
  try {
    let isLink = false
    try { isLink = lstatSync(linkPath).isSymbolicLink() } catch { /* absent */ }
    if (isLink) {
      if (safeReadlink(linkPath) === targetDir) return { ok: true, state: 'already' }
      unlinkSync(linkPath)
    } else {
      try {
        if (lstatSync(linkPath).isDirectory()) return { ok: false, state: 'real-dir-kept', error: `${linkPath} 是真实目录，保留未替换（可能是本地数据）` }
        unlinkSync(linkPath) // a file at that path: replace with the link
      } catch { /* absent */ }
    }
    mkdirSync(path.dirname(linkPath), { recursive: true })
    const made = createDirLink(targetDir, linkPath)
    if (!made.ok) return { ok: false, state: 'error', error: `${made.error}${made.hint ? ` — ${made.hint}` : ''}` }
    return { ok: true, state: 'linked', kind: made.kind }
  } catch (error) {
    return { ok: false, state: 'error', error: String(error?.message || error) }
  }
}

/**
 * Reconcile ONE `<spec-dir>/skills` entry to the aggregated dir, but ONLY when it is safe
 * (has no local customizations that a shared aggregate would drop):
 *   - absent            → link it to the aggregate
 *   - a symlink         → repoint at the aggregate (its old target, kit/old aggregate, is
 *                         never modified)
 *   - a REAL directory   → inspect: if every entry is a kit skill of the same name (no
 *                         extra local skills), it is a clean copy and is safe to replace with
 *                         the aggregate link; if it holds ANY name not in the kit or the
 *                         owned set, it is a local customization → KEEP it untouched and report.
 *
 * @returns {{ok: boolean, state: 'linked'|'already'|'local-custom-kept'|'error', extra?: string[], error?: string}}
 */
export function reconcileOneSkillsDir(skillsDir, aggregateDir, kitSkillsDir, ownedSkills) {
  const owned = new Set(ownedSkills || [])
  let isLink = false
  try { isLink = lstatSync(skillsDir).isSymbolicLink() } catch { /* absent */ }
  if (isLink) {
    const p = pointSymlinkTo(skillsDir, aggregateDir)
    return { ok: p.ok, state: p.state === 'already' ? 'already' : (p.ok ? 'linked' : 'error'), error: p.error }
  }
  let isDir = false
  try { isDir = lstatSync(skillsDir).isDirectory() } catch { /* absent */ }
  if (!isDir) {
    // absent (or a stray file): just link it to the aggregate.
    const p = pointSymlinkTo(skillsDir, aggregateDir)
    return { ok: p.ok, state: p.ok ? 'linked' : 'error', error: p.error }
  }
  // Real directory: decide whether it is a clean kit copy or holds local customizations.
  let names = []
  try { names = readdirSync(skillsDir) } catch (e) { return { ok: false, state: 'error', error: String(e?.message || e) } }
  const kitNames = new Set(existsSync(kitSkillsDir) ? readdirSync(kitSkillsDir) : [])
  const extra = names.filter((n) => !kitNames.has(n) && !owned.has(n))
  if (extra.length) {
    return { ok: true, state: 'local-custom-kept', extra }
  }
  // Clean copy: replace with the aggregate link (the dir itself is not deleted by
  // pointSymlinkTo — it refuses real dirs — so replace explicitly, since we verified clean).
  try {
    rmSync(skillsDir, { recursive: true, force: true })
  } catch (e) {
    return { ok: false, state: 'error', error: String(e?.message || e) }
  }
  const p = pointSymlinkTo(skillsDir, aggregateDir)
  return { ok: p.ok, state: p.ok ? 'linked' : 'error', error: p.error }
}
