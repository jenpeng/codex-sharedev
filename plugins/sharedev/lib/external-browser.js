/**
 * Open an authorization URL in an EXTERNAL browser, in a PRIVATE window, using an
 * ISOLATED throwaway profile so the window can be closed precisely afterwards.
 *
 * Why this exists: the right-Sidebar Browser is an Electron <webview> whose storage
 * partition is shared per workspace-CWD and whose cookies are never cleared. On a gateway
 * that already holds one tenant's login (observed: fktest10425), a device-flow page opened
 * there silently re-authorizes that same tenant — a second tenant on the same domain can
 * never be reached from the sidebar. An external browser's incognito window is a fresh
 * session, so the human can sign in as the target tenant.
 *
 * Why a dedicated `--user-data-dir`: a plain `--incognito` launch forwards to the user's
 * already-running Chrome, whose pid belongs to that shared instance — closing it would
 * close the user's own windows. A fresh profile dir spawns an ISOLATED Chrome whose pid
 * we own, so `closeIncognito()` can kill exactly this authorization window and remove the
 * throwaway profile, leaving the user's normal browser untouched.
 *
 * @module dsh-sharedev/external-browser
 */

import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

/**
 * Chromium-family browsers and where each one lives per platform, with the argv shape that
 * opens a URL in a private window. Windows install locations are fixed paths under known
 * environment roots (`%ProgramFiles%`, `%ProgramFiles(x86)%`, `%LOCALAPPDATA%`), so no
 * registry read is needed; env keys are matched case-insensitively because a spawned
 * environment's casing is not guaranteed.
 */
const BROWSERS = [
  {
    name: 'Google Chrome',
    macApp: 'Google Chrome',
    incognito: ['--incognito'],
    win: [['ProgramFiles', 'Google', 'Chrome', 'Application', 'chrome.exe'],
      ['ProgramFiles(x86)', 'Google', 'Chrome', 'Application', 'chrome.exe'],
      ['LOCALAPPDATA', 'Google', 'Chrome', 'Application', 'chrome.exe']],
    linux: ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/opt/google/chrome/chrome'],
  },
  {
    name: 'Microsoft Edge',
    macApp: 'Microsoft Edge',
    incognito: ['--inprivate'],
    win: [['ProgramFiles(x86)', 'Microsoft', 'Edge', 'Application', 'msedge.exe'],
      ['ProgramFiles', 'Microsoft', 'Edge', 'Application', 'msedge.exe']],
    linux: ['/usr/bin/microsoft-edge', '/usr/bin/microsoft-edge-stable', '/opt/microsoft/msedge/msedge'],
  },
  {
    name: 'Brave Browser',
    macApp: 'Brave Browser',
    incognito: ['--incognito'],
    win: [['ProgramFiles', 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe'],
      ['LOCALAPPDATA', 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe']],
    linux: ['/usr/bin/brave-browser', '/opt/brave.com/brave/brave-browser'],
  },
  {
    name: 'Chromium',
    macApp: 'Chromium',
    incognito: ['--incognito'],
    win: [['LOCALAPPDATA', 'Chromium', 'Application', 'chrome.exe'],
      ['ProgramFiles', 'Chromium', 'Application', 'chrome.exe']],
    linux: ['/usr/bin/chromium', '/usr/bin/chromium-browser'],
  },
]

const MAC_APPS = '/Applications'

/** `env[key]` with case-insensitive key lookup, joined with `parts`. */
function fromEnv(env, key, parts) {
  const names = Object.keys(env || {})
  const wanted = key.toLowerCase()
  const found = names.find((name) => name.toLowerCase() === wanted)
  const root = found ? env[found] : undefined
  return root ? path.join(root, ...parts) : undefined
}

/**
 * The first installed Chromium-family browser, or null.
 *
 * `platform` / `env` / `exists` are injectable so a Windows or Linux machine's lookup can be
 * exercised from any host instead of only existing in source.
 *
 * @param {{platform?: string, env?: Record<string,string|undefined>, exists?: (p:string)=>boolean}} [options]
 * @returns {{name:string, incognito:string[], exe:string} | null}
 */
export function detectBrowser(options = {}) {
  const platform = options.platform ?? process.platform
  const env = options.env ?? process.env
  const exists = options.exists ?? existsSync
  for (const entry of BROWSERS) {
    let exe
    if (platform === 'darwin') {
      exe = path.join(MAC_APPS, `${entry.macApp}.app`, 'Contents', 'MacOS', entry.macApp)
    } else if (platform === 'win32') {
      exe = entry.win.map(([key, ...parts]) => fromEnv(env, key, parts)).find((c) => c && exists(c))
      if (!exe) continue
    } else {
      exe = entry.linux.find((candidate) => exists(candidate))
    }
    if (exe && exists(exe)) return { name: entry.name, incognito: entry.incognito, exe }
  }
  return null
}

/** Live handles from openIncognito, keyed by an opaque id, so closeIncognito can find them. */
const liveWindows = new Map()
let seq = 0

/**
 * Launch `url` in a private window of the detected Chromium browser, using an isolated
 * throwaway profile. Returns a handle with `id` so `closeIncognito(id)` can shut it down.
 * Falls back to the system default opener when no Chromium browser exists (not private,
 * not closable by us — reported honestly).
 *
 * @returns {Promise<{ok:boolean, private:boolean, browser?:string, id?:string, pid?:number, error?:string}>}
 */
export function openIncognito(url, options = {}) {
  const target = String(url || '')
  if (!/^https:\/\//i.test(target)) {
    return Promise.resolve({ ok: false, private: false, error: '拒绝打开非 https 链接' })
  }
  const detect = options.detect ?? detectBrowser
  const launch = options.spawn ?? spawn
  const browser = detect(options)
  if (browser) {
    let userDataDir
    try {
      userDataDir = mkdtempSync(path.join(tmpdir(), 'sd-auth-browser-'))
    } catch (error) {
      return Promise.resolve({ ok: false, private: false, error: `创建临时 profile 失败: ${String(error?.message || error)}` })
    }
    try {
      const child = launch(browser.exe, [
        ...browser.incognito,
        `--user-data-dir=${userDataDir}`,
        '--no-first-run',
        '--no-default-browser-check',
        '--new-window',
        target,
      ], { detached: true, stdio: 'ignore' })
      child.unref()
      const id = `ext-${++seq}`
      liveWindows.set(id, { pid: child.pid, userDataDir, at: Date.now() })
      return Promise.resolve({ ok: true, private: true, browser: browser.name, id, pid: child.pid })
    } catch (error) {
      try { rmSync(userDataDir, { recursive: true, force: true }) } catch { /* ignore */ }
      return Promise.resolve({ ok: false, private: false, error: String(error?.message || error) })
    }
  }
  // No Chromium browser: open with the OS default (NOT private, NOT closable by us).
  return new Promise((resolve) => {
    let argv
    if (process.platform === 'darwin') argv = ['open', [target]]
    else if (process.platform === 'win32') argv = ['cmd', ['/c', 'start', '', target]]
    else argv = ['xdg-open', [target]]
    try {
      const child = launch(argv[0], argv[1], { detached: true, stdio: 'ignore' })
      child.unref()
      resolve({ ok: true, private: false, browser: 'system-default',
        error: '未检测到 Chromium 系浏览器，已用系统默认浏览器打开（非无痕、需你手动关闭）' })
    } catch (error) {
      resolve({ ok: false, private: false, error: String(error?.message || error) })
    }
  })
}

/**
 * Close a private window opened by openIncognito(id) and delete its throwaway profile.
 * Safe to call twice / for an unknown id. Never touches the user's normal browser (the
 * isolated --user-data-dir guarantees the killed pid is our own instance).
 *
 * @returns {{ok:boolean, closed?:boolean, error?:string}}
 */
export function closeIncognito(id, options = {}) {
  const kill = options.kill ?? process.kill
  const entry = liveWindows.get(id)
  if (!entry) return { ok: true, closed: false }
  liveWindows.delete(id)
  let closed = false
  if (Number.isFinite(entry.pid)) {
    try {
      // The spawned Chrome is an isolated instance (own --user-data-dir), so its pid is ours
      // to kill. TERM the process group so renderer/helper children go with it.
      kill(-entry.pid, 'SIGTERM')
      closed = true
    } catch {
      try { kill(entry.pid, 'SIGTERM'); closed = true } catch { /* already gone */ }
    }
  }
  // Give Chrome a beat to release the profile dir, then remove it (best effort).
  setTimeout(() => { try { rmSync(entry.userDataDir, { recursive: true, force: true }) } catch { /* ignore */ } }, 1500)
  try { rmSync(entry.userDataDir, { recursive: true, force: true }) } catch { /* ignore */ }
  return { ok: true, closed }
}

/** True when there is at least one tracked private window still open. */
export function hasLiveWindow(id) {
  return id ? liveWindows.has(id) : liveWindows.size > 0
}
