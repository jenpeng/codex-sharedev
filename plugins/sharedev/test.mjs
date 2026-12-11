/**
 * Drives ./server.mjs over real stdio the way Codex would: spawn, initialize, tools/list,
 * tools/call. No mocks — if the handshake or a tool crashes on import, this is where it shows.
 *
 * Run: node test.mjs
 */
import { spawn } from 'node:child_process'
import path from 'node:path'
import { readFile } from 'node:fs/promises'
import { rm } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const WORKSPACE = process.env.SHAREDEV_WORKSPACE_ROOT || path.join(path.dirname(HERE))
const child = spawn(process.execPath, [path.join(HERE, 'server.mjs')], {
  cwd: HERE,
  env: { ...process.env, SHAREDEV_WORKSPACE_ROOT: WORKSPACE },
  stdio: ['pipe', 'pipe', 'pipe'],
})

let stderr = ''
let notifyCardPath = ''
child.stderr.on('data', (b) => { stderr += b.toString() })

const pending = new Map()
let buf = ''
child.stdout.on('data', (chunk) => {
  buf += chunk.toString()
  let i
  while ((i = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, i).trim()
    buf = buf.slice(i + 1)
    if (!line) continue
    let msg
    try { msg = JSON.parse(line) } catch { continue }
    const settle = pending.get(msg.id)
    if (settle) { pending.delete(msg.id); settle(msg) }
  }
})

let seq = 0
const rpc = (method, params, timeoutMs = 120000) => new Promise((resolve, reject) => {
  const id = ++seq
  pending.set(id, resolve)
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n')
  setTimeout(() => { if (pending.delete(id)) reject(new Error(`${method} 超时`)) }, timeoutMs)
})

let failures = 0
const check = (name, ok, detail) => {
  console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? ` — ${String(detail).slice(0, 160)}` : ''}`)
  if (!ok) failures += 1
}

try {
  const init = await rpc('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'probe', version: '0' } })
  check('initialize 返回 serverInfo', init.result?.serverInfo?.name === 'sharedev', JSON.stringify(init.result?.serverInfo))
  check('声明 tools 能力', Boolean(init.result?.capabilities?.tools))

  const list = await rpc('tools/list')
  const names = (list.result?.tools || []).map((t) => t.name)
  check('tools/list 有 12 个工具', names.length === 12, names.join(','))
  check('每个工具都有 inputSchema', (list.result.tools || []).every((t) => t.inputSchema?.type === 'object'))

  const status = await rpc('tools/call', { name: 'sharedev_status', arguments: {} }, 180000)
  const text = status.result?.content?.[0]?.text || ''
  const parsed = JSON.parse(text)
  check('sharedev_status 返回 CLI 版本', Boolean(parsed.cli?.installed), parsed.cli && JSON.stringify(parsed.cli))
  check('sharedev_status 报告是否落后 npm', 'needsUpdate' in (parsed.cli || {}), JSON.stringify(parsed.cli?.needsUpdate))
  check('sharedev_status 有 store 概览', Boolean(parsed.store), `skills=${parsed.store?.skills?.count}`)
  check('sharedev_status 检测插件版本', Boolean(parsed.plugin?.currentVersion), JSON.stringify(parsed.plugin))

  const profiles = await rpc('tools/call', { name: 'sharedev_profiles', arguments: {} })
  const pl = JSON.parse(profiles.result.content[0].text)
  check('sharedev_profiles 可调用', Array.isArray(pl.profiles), `${pl.profiles?.length} 个 / active=${pl.active}`)

  const addBlocked = await rpc('tools/call', { name: 'sharedev_profile_add', arguments: { ea: 'x', domain: 'https://www.fxiaoke.com', certificate: 'blocked' } })
  const addBlockedResult = JSON.parse(addBlocked.result.content[0].text)
  check('profile_add 拒绝 certificate', addBlockedResult.ok === false && addBlockedResult.code === 'certificate_not_allowed', addBlockedResult.error)

  const gated = await rpc('tools/call', { name: 'sharedev_run', arguments: { args: ['pwc', 'deploy', 'x'] } })
  const gj = JSON.parse(gated.result.content[0].text)
  check('写操作被闸住（未带 confirm）', gj.ok === false && gj.gated === true, gj.error)

  const notify = await rpc('tools/call', {
    name: 'NotifyUser',
    arguments: {
      title: '初始化确认',
      message: '请选择目标工程',
      options: ['新建 fktest9965', '复用既有工程', '取消'],
      questions: [{ id: 'target', question: '初始化目标是哪一个？' }],
    },
  })
  const notifyResult = JSON.parse(notify.result.content[0].text)
  check('NotifyUser 返回等待模式', notifyResult.ok === true && notifyResult.waitMode === 'user-reply', JSON.stringify(notifyResult))
  check('NotifyUser 返回当前工作区', notifyResult.workspaceRoot === WORKSPACE, notifyResult.workspaceRoot)
  check('NotifyUser 返回卡片与回复模板', Boolean(notifyResult.cardPath && notifyResult.notifyUser?.payload?.replyTemplate), JSON.stringify(notifyResult.cardPath))
  notifyCardPath = notifyResult.cardPath
  const notifyCard = JSON.parse(await readFile(notifyCardPath, 'utf8'))
  check('NotifyUser 卡片已写入工作区', notifyCard.type === 'NotifyUser' && notifyCard.waitMode === 'user-reply', notifyResult.cardPath)

  const unknown = await rpc('tools/call', { name: 'nope', arguments: {} })
  check('未知工具被拒', unknown.error?.code === -32602, JSON.stringify(unknown.error))

  const bad = await rpc('bogus/method')
  check('未知方法返回 method not found', bad.error?.code === -32601, JSON.stringify(bad.error))
} catch (error) {
  failures += 1
  console.log(`  FAIL 运行异常 — ${error.message}`)
  if (stderr) console.log(`  stderr: ${stderr.slice(0, 600)}`)
} finally {
  rm(notifyCardPath, { force: true })
  child.stdin.end()
  child.kill()
}
const exitCode = await new Promise((resolve) => {
  const timeout = setTimeout(() => { child.kill('SIGKILL'); resolve(failures ? 1 : 0) }, 1000)
  child.once('exit', () => { clearTimeout(timeout); resolve(failures ? 1 : 0) })
})
console.log(`\n${failures ? `❌ ${failures} 项失败` : '✅ 全部通过'}`)
process.exit(exitCode)
