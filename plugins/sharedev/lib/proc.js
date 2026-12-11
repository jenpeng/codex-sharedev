/**
 * Child-process plumbing.
 *
 * The harness runs as an Electron app, so a spawned child inherits the app's own `PATH`
 * and not the user's interactive shell PATH: a globally installed CLI such as `sharedev`,
 * or an nvm/Homebrew-managed node, is usually invisible to it. Resolution therefore
 * (a) searches a PATH extended with common node install roots and (b) falls back to
 * running the package's ESM entry through the harness's own node, which needs no PATH
 * entry at all.
 *
 * @module dsh-sharedev/proc
 */

import { spawn, spawnSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import path from 'node:path'

/**
 * Windows bin roots: npm's global shim dir (`%APPDATA%\npm`) and the Node install dir
 * (`%ProgramFiles%\nodejs`, also reachable beside the running executable). The POSIX layout
 * below does not exist on Windows, so without this the CLI and kit files could only ever be
 * found through the inherited PATH.
 */
export function winBinDirs(env = process.env, execPath = process.execPath) {
  const out = []
  for (const key of ['APPDATA', 'LocalAppData']) {
    if (env[key]) out.push(path.join(env[key], 'npm'))
  }
  for (const key of ['ProgramFiles', 'ProgramFiles(x86)']) {
    if (env[key]) out.push(path.join(env[key], 'nodejs'))
  }
  const beside = path.dirname(execPath)
  if (beside && !out.includes(beside)) out.push(beside)
  return out
}

/** Directories searched for a global bin, most preferred first (derived, may be empty). */
function extraBinDirs() {
  if (process.platform === 'win32') return winBinDirs()
  const roots = [process.env.NVM_DIR, path.join(homedir(), '.nvm'), '/usr/local', '/opt/homebrew']
    .filter(Boolean)
  const found = []
  for (const root of roots) {
    const versions = path.join(root, 'versions', 'node')
    if (existsSync(versions)) {
      let names = []
      try {
        names = readdirSync(versions).sort().reverse()
      } catch {
        names = []
      }
      found.push(...names.map((name) => path.join(versions, name, 'bin')))
    }
  }
  found.push('/usr/local/bin', '/opt/homebrew/bin')
  return found
}

/** Absolute `PATH` used for every child: the inherited value plus node roots. */
export function extendedPath() {
  const home = homedir()
  // Appending the POSIX system dirs on Windows only adds dead PATH entries that bury the
  // real ones; keep them where they actually resolve.
  const systemDirs = process.platform === 'win32' ? [] : ['/usr/bin', '/bin', '/usr/sbin', '/sbin']
  const userDirs = process.platform === 'win32' ? [] : [path.join(home, '.local', 'bin')]
  return [...extraBinDirs(), ...systemDirs, ...userDirs, process.env.PATH || '']
    .filter(Boolean)
    .join(path.delimiter)
}

/** First usable absolute node executable, preferring the harness's own runtime. */
export function findNodeExecutable() {
  const candidates = [
    process.env.DSH_NODE_EXECUTABLE,
    path.join(path.dirname(process.execPath), process.platform === 'win32' ? 'node.exe' : 'node'),
    ...(process.platform === 'win32' ? [] : ['/usr/local/bin/node', '/opt/homebrew/bin/node']),
  ]
  for (const dir of extendedPath().split(path.delimiter)) {
    if (dir) candidates.push(path.join(dir, process.platform === 'win32' ? 'node.exe' : 'node'))
  }
  return candidates.find((candidate) => candidate && existsSync(candidate))
}

/**
 * Locate one file inside a globally installed npm package.
 * @param {string} inside - e.g. `@share-crm/sharedev-cli/bin/cli.mjs`
 * @returns {string | undefined}
 */
export function findGlobalFile(inside) {
  const roots = []
  for (const bin of extraBinDirs()) {
    roots.push(path.join(path.dirname(bin), 'lib', 'node_modules'), path.join(bin, '..', 'lib', 'node_modules'))
    // Windows global npm puts packages in a `node_modules` SIBLING of the shim dir
    // (`%APPDATA%\npm\node_modules`); there is no `lib` level there at all.
    roots.push(path.join(bin, 'node_modules'))
  }
  if (process.platform !== 'win32') roots.push(path.join(path.dirname(process.execPath), '..', 'lib', 'node_modules'))
  roots.push(path.join(path.dirname(process.execPath), 'node_modules'))
  for (const root of roots) {
    const candidate = path.join(root, inside)
    if (existsSync(candidate)) return candidate
  }
  return undefined
}

/** @param {string} pathValue @returns {NodeJS.ProcessEnv} */
export function childEnv(pathValue) {
  return { ...process.env, PATH: pathValue || extendedPath(), FORCE_COLOR: '0', NO_COLOR: '1', TERM: 'dumb' }
}

/**
 * Under the harness, `DSH_NODE_EXECUTABLE` (and a node found beside the executable) is the
 * Electron binary itself. Spawning it without the run-as-node flag would launch another
 * copy of the app instead of running the script, so every such child is given the flag.
 * @param {string} executable @param {NodeJS.ProcessEnv} env
 */
export function withNodeFlag(executable, env) {
  const electron = process.execPath
  const harnessNode = process.env.DSH_NODE_EXECUTABLE
  if (executable === electron || executable === harnessNode) return { ...env, ELECTRON_RUN_AS_NODE: '1' }
  return env
}

/** Whether a script's shebang needs a node that may be absent from the child PATH. */
function shebangNeedsNode(file) {
  try {
    return /^#!.*\b(node|env\s+node)\b/.test(readFileSync(file, 'utf8').slice(0, 80))
  } catch {
    return false
  }
}

/**
 * Build an argv that can actually launch `bin` (or `entry` through node).
 * @param {string} bin - command name or absolute script path
 * @param {string[]} args
 * @param {{entry?: string}} [hints] - ESM entry to prefer when the bin is unreachable
 * @returns {{argv: string[]} | {error: string}}
 */
export function buildArgv(bin, args, hints = {}) {
  const isWindows = process.platform === 'win32'
  const absolute = bin.includes('/') || bin.includes('\\') ? bin : undefined
  const target = absolute || onPath(bin)
  if (target) {
    if (isWindows && /\.cmd$/i.test(target)) {
      // Node ≥20 refuses to spawn `.cmd`/`.bat` without a shell (CVE-2024-27980 batch
      // argument injection), and `shell: true` would re-quote every argument. npm's global
      // `sharedev.cmd` is only a shim for `node <pkg>/bin/cli.mjs`, so launching that entry
      // through node directly is both safe and exactly equivalent.
      const entry = hints.entry ?? cliEntryForShim(target)
      if (entry && existsSync(entry)) {
        const node = findNodeExecutable()
        if (node) return { argv: [node, entry, ...args] }
      }
    }
    if (shebangNeedsNode(target)) {
      const node = findNodeExecutable()
      if (node) return { argv: [node, target, ...args] }
    }
    return { argv: [target, ...args] }
  }
  if (hints.entry && existsSync(hints.entry)) {
    const node = findNodeExecutable() || 'node'
    return { argv: [node, hints.entry, ...args] }
  }
  return { error: `找不到可执行的 ${bin}` }
}

function onPath(command) {
  for (const dir of extendedPath().split(path.delimiter)) {
    if (!dir) continue
    const candidate = path.join(dir, process.platform === 'win32' ? `${command}.cmd` : command)
    if (existsSync(candidate)) return candidate
  }
  return undefined
}

/** Explicit override for the ESM entry a global npm `.cmd` shim wraps. */
function cliEntryForShim(shimPath) {
  return process.env.SHAREDEV_CLI_ENTRY || undefined
}

/** Quick reachability probe used before falling back to an ESM entry. */
export function probe(command, args = ['-v'], cwd = process.cwd(), timeoutMs = 8000) {
  const argv = buildArgv(command, args)
  if (argv.error) return { ok: false, error: argv.error }
  try {
    const result = spawnSync(argv.argv[0], argv.argv.slice(1), {
      cwd,
      env: withNodeFlag(argv.argv[0], childEnv()),
      timeout: timeoutMs,
      encoding: 'utf8',
    })
    if (result.error) return { ok: false, error: String(result.error.message || result.error) }
    return { ok: result.status === 0, status: result.status, out: stripAnsi(`${result.stdout || ''}${result.stderr || ''}`) }
  } catch (error) {
    return { ok: false, error: String(error?.message || error) }
  }
}

/**
 * Run one command to completion, streaming merged output into `onChunk`.
 * @param {{argv: string[]}} plan
 * @param {{cwd: string, envPath?: string, timeoutMs?: number, maxOutputBytes?: number,
 *   onChunk?: (text: string) => void, signal?: AbortSignal}} options
 * @returns {Promise<{code: number|null, out: string, timedOut: boolean, killed: boolean, spawnError?: string}>}
 */
export function run(plan, options) {
  const { argv } = plan
  const timeoutMs = options.timeoutMs ?? 120000
  const maxOutputBytes = options.maxOutputBytes ?? 262144
  return new Promise((resolve) => {
    let out = ''
    let bytes = 0
    let clipped = false
    let timedOut = false
    let killed = false
    let settled = false
    let child
    try {
      child = spawn(argv[0], argv.slice(1), {
        cwd: options.cwd,
        env: withNodeFlag(argv[0], childEnv(options.envPath)),
        stdio: ['ignore', 'pipe', 'pipe'],
      })
    } catch (error) {
      resolve({ code: 127, out: '', timedOut: false, killed: false, spawnError: String(error?.message || error) })
      return
    }
    const onData = (buffer) => {
      const text = stripAnsi(buffer.toString('utf8'))
      out += text
      bytes += buffer.length
      if (bytes > maxOutputBytes && !clipped) {
        clipped = true
        killed = true
        child.kill('SIGKILL')
      }
      options.onChunk?.(text)
    }
    child.stdout.on('data', onData)
    child.stderr.on('data', onData)
    const timer = timeoutMs > 0 ? setTimeout(() => {
      timedOut = true
      killed = true
      terminate(child)
    }, timeoutMs) : null
    const onAbort = () => {
      killed = true
      terminate(child)
    }
    if (options.signal?.aborted) onAbort()
    options.signal?.addEventListener('abort', onAbort, { once: true })
    child.once('error', (error) => finish(127, String(error?.message || error)))
    child.once('close', (code) => finish(code))
    function finish(code, spawnError) {
      if (settled) return
      settled = true
      if (timer) clearTimeout(timer)
      options.signal?.removeEventListener('abort', onAbort)
      const note = clipped ? '\n…输出超过上限，进程已终止\n' : timedOut ? '\n…超时，进程已终止\n' : ''
      resolve({ code: spawnError ? 127 : code, out: out + note, timedOut, killed, spawnError })
    }
  })
}

function terminate(child) {
  try {
    child.kill('SIGTERM')
  } catch { /* gone */ }
  setTimeout(() => {
    try {
      child.kill('SIGKILL')
    } catch { /* gone */ }
  }, 3000).unref()
}

/** Strip ANSI escapes and normalize carriage returns so captured text is stable. */
export function stripAnsi(text) {
  return String(text || '').replace(/\x1b\[[0-9;]*[A-Za-z]/g, '').replace(/\x1b\][^\x07]*\x07/g, '').replace(/\x1b\[K/g, '').replace(/\r/g, '')
}

/**
 * Run plans in sequence with bounded concurrency.
 * @param {Array<{argv: string[], label?: string}>} plans
 * @param {{cwd: string, concurrency?: number, timeoutMs?: number, maxOutputBytes?: number,
 *   onItem?: (index: number, result: object) => void, signal?: AbortSignal}} options
 * @returns {Promise<Array<object>>} results in input order
 */
export async function runPool(plans, options) {
  const results = new Array(plans.length)
  let next = 0
  const width = Math.max(1, Math.min(options.concurrency ?? 1, plans.length || 1))
  const workers = Array.from({ length: width }, async () => {
    for (;;) {
      const index = next++
      if (index >= plans.length) return
      if (options.signal?.aborted) {
        results[index] = { code: null, out: '', killed: true, aborted: true, label: plans[index].label }
        continue
      }
      const plan = plans[index]
      const result = await run(plan, {
        cwd: options.cwd,
        timeoutMs: options.timeoutMs,
        maxOutputBytes: options.maxOutputBytes ?? 65536,
        signal: options.signal,
      })
      result.label = plan.label
      results[index] = result
      options.onItem?.(index, result)
    }
  })
  await Promise.all(workers)
  return results
}
