/**
 * Detect whether a newer codex-sharedev release exists on the GitHub marketplace.
 * Detection never updates or restarts the running plugin; it only reports the command.
 */

export const DEFAULT_PLUGIN_UPDATE_URL =
  'https://raw.githubusercontent.com/jenpeng/codex-sharedev/main/plugins/sharedev/plugin.json'

export const PLUGIN_UPDATE_COMMAND = 'codex plugin marketplace upgrade sharedev && codex plugin add sharedev@sharedev'

/** Compare dotted numeric versions; prerelease suffixes rank below the matching release. */
export function compareVersions(left, right) {
  const split = (value) => String(value || '').trim().replace(/^v/i, '').split(/[.+-]/)
  const a = split(left)
  const b = split(right)
  const length = Math.max(a.length, b.length)
  for (let i = 0; i < length; i += 1) {
    const av = a[i] ?? '0'
    const bv = b[i] ?? '0'
    const an = /^\d+$/.test(av) ? Number(av) : NaN
    const bn = /^\d+$/.test(bv) ? Number(bv) : NaN
    if (Number.isFinite(an) && Number.isFinite(bn)) {
      if (an !== bn) return an < bn ? -1 : 1
      continue
    }
    if (Number.isFinite(an) !== Number.isFinite(bn)) return Number.isFinite(an) ? 1 : -1
    if (av !== bv) return av < bv ? -1 : 1
  }
  return 0
}

/**
 * Create a cached checker. Calls within `ttlMs` reuse the previous result; concurrent calls
 * share one in-flight request, so tool latency is not paid on every invocation.
 */
export function createPluginUpdateChecker(options = {}) {
  const currentVersion = String(options.currentVersion || '0.0.0')
  const url = options.url || process.env.SHAREDEV_PLUGIN_UPDATE_URL || DEFAULT_PLUGIN_UPDATE_URL
  const ttlMs = options.ttlMs ?? 5 * 60 * 1000
  const timeoutMs = options.timeoutMs ?? 3500
  const fetchImpl = options.fetchImpl || globalThis.fetch
  const now = options.now || (() => Date.now())
  let cached = null
  let cachedAt = 0
  let inflight = null

  async function fetchLatest() {
    if (typeof fetchImpl !== 'function') return { ok: false, error: '宿主未提供 fetch' }
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    try {
      const response = await fetchImpl(`${url}?t=${Date.now()}`, {
        signal: controller.signal,
        headers: { accept: 'application/json', 'user-agent': `codex-sharedev/${currentVersion}` },
      })
      if (!response.ok) return { ok: false, error: `GitHub 返回 HTTP ${response.status}` }
      const manifest = await response.json()
      const latestVersion = String(manifest?.version || '')
      if (!latestVersion) return { ok: false, error: '远端 plugin.json 缺少 version' }
      return {
        ok: true,
        currentVersion,
        latestVersion,
        updateAvailable: compareVersions(currentVersion, latestVersion) < 0,
        source: url,
        updateCommand: PLUGIN_UPDATE_COMMAND,
      }
    } catch (error) {
      return { ok: false, error: String(error?.message || error), currentVersion, source: url, updateCommand: PLUGIN_UPDATE_COMMAND }
    } finally {
      clearTimeout(timer)
    }
  }

  return async function checkPluginUpdate() {
    const at = now()
    if (cached && at - cachedAt < ttlMs) return cached
    if (inflight) return inflight
    inflight = fetchLatest().then((result) => {
      cached = result
      cachedAt = now()
      return result
    }).finally(() => {
      inflight = null
    })
    return inflight
  }
}
