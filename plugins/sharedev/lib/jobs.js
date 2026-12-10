/**
 * Background execution: long CLI work runs as a harness job so the model can keep
 * working, read the stream with the native `job_output` tool, and stop it with
 * `job_kill`.
 *
 * Two contracts matter here and are the reason this wrapper exists:
 *  - `ctx.jobs.start` fails with `JOB_CONTROLLER_UNAVAILABLE` unless the agent's
 *    composition loads a job controller, and
 *  - a job is readable only by the session that owns it, so the owner must be the
 *    calling agent's session or `job_output` reports it as foreign.
 *
 * @module dsh-sharedev/jobs
 */

/** Producer kind namespace used for every job this plugin starts. */
export const JOB_KIND = 'sharedev'

/**
 * Start one job.
 * @param {object} ctx - plugin context (needs `jobs`)
 * @param {object} exec - tool execution, for owner and toolCall identity
 * @param {{label: string, run: (handle: object, signal: AbortSignal) => Promise<{result?: string, detail?: string, failed?: boolean}>}} spec
 * @returns {{jobId: string, state: string} | {error: string}}
 */
export function startJob(ctx, exec, spec) {
  if (!ctx.jobs) return { error: 'ctx.jobs 不可用：该组合未挂载 jobs 服务' }
  const controller = new AbortController()
  let handle = null
  let settle
  const done = new Promise((resolve) => { settle = resolve })
  try {
    const jobId = ctx.jobs.start({
      kind: JOB_KIND,
      label: spec.label.slice(0, 200),
      owner: exec?.agent?.session?.id ?? exec?.agent?.id,
      toolCall: exec?.callId ? { callId: exec.callId, rootCallId: exec.rootCallId ?? exec.callId } : undefined,
      outputLimitBytes: 32768,
      run(job) {
        handle = job
        void (async () => {
          try {
            const outcome = await spec.run(job, controller.signal)
            settle({ status: outcome?.failed ? 'failed' : 'completed', detail: outcome?.detail, result: outcome?.result })
          } catch (error) {
            job.append(`\n任务异常: ${String(error?.message || error)}\n`)
            settle({ status: 'failed', detail: String(error?.message || error).slice(0, 200) })
          }
        })()
        return {
          cancel(reason) {
            controller.abort(reason || 'sharedev job cancelled')
            handle?.updateProgress('取消中…')
          },
          done,
        }
      },
    })
    return { jobId, state: 'running' }
  } catch (error) {
    const code = error?.code
    if (code === 'JOB_CONTROLLER_UNAVAILABLE') {
      return { error: '后台作业不可用：当前 agent 组合未加载 job 控制器，请改用 waitMs 同步等待' }
    }
    settle({ status: 'failed', detail: String(error?.message || error) })
    return { error: String(error?.message || error) }
  }
}

/**
 * Wait for a job to settle, then read its final result.
 * @returns {Promise<object>}
 */
export async function awaitJob(ctx, jobId, timeoutMs, exec) {
  const owner = exec?.agent?.session?.id ?? exec?.agent?.id
  const view = await ctx.jobs.wait(jobId, timeoutMs, owner, undefined)
  const read = ctx.jobs.read(jobId, owner)
  const text = (read?.chunks || []).map((c) => c.text).join('')
  return {
    jobId,
    state: view?.status ?? 'unknown',
    progress: view?.progress,
    detail: view?.detail,
    result: read?.result,
    tail: text.length > 6000 ? `…\n${text.slice(-6000)}` : text,
  }
}

/** Append a bounded narration line to a running job (progress + stdout channel). */
export function progress(handle, line) {
  try {
    handle?.updateProgress(line.slice(0, 160))
    handle?.append(`${line}\n`, { channel: 'log' })
  } catch { /* job already settled */ }
}
