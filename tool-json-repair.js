/**
 * tool call arguments JSON 解析失败时的纠偏重试（全局生效，不依赖马甲）。
 *
 * 背景：模型返回的 tool call arguments 不是合法 JSON 时，宿主（dsh-agent-loop）
 * 只记一条 assistant/attempt 就重发原请求，模型看不到任何错误信息；若路由把
 * INVALID_TOOL_ARGUMENTS 配进 retryableCodes，还会盲重试多轮。
 *
 * 做法：
 * - 在 agent/request-error 最外层拦截 INVALID_TOOL_ARGUMENTS（排在 dsh-llm-retry 前）；
 * - 从 failure.message 提取工具名、JSON 解析错误与出错点前后片段，写入 runtime-context；
 *   重试时 refreshContext 会重算该段落并生成新快照，模型因此看到纠偏提示；
 * - 默认最多纠偏重试 2 次、短延迟；达上限直接返回 undefined 结束本轮，不交给盲重试；
 * - 收到该 agent 的 assistant/message、进入下一步 pre-step、达上限或 agent 销毁时清空，
 *   下次 assemble 生成「runtime context: none」快照覆盖，不残留到后续对话。
 */

export const FAILURE_CODE = 'INVALID_TOOL_ARGUMENTS'
export const CONTEXT_NAME = 'majia:tool-json-repair'
export const CONTEXT_ORDER = 1000
export const DEFAULT_MAX_RETRIES = 2
export const DEFAULT_DELAY_MS = 100

const SNIPPET_BEFORE = 120
const SNIPPET_AFTER = 160
const RECEIVED_FALLBACK_CHARS = 1200

/**
 * 解析宿主 INVALID_TOOL_ARGUMENTS 的 failure.message。
 * 形如：Tool call "capability": Expected ',' or '}' ... at position 1039 (line 3 column 5)
 *
 * Received arguments:
 * {"action": ...}
 * @returns {{ toolName?: string, reason: string, position?: number, received?: string } | null}
 */
export function parseInvalidToolArguments(message) {
  if (typeof message !== 'string' || message.length === 0) return null
  const head = /Tool call "([^"\n]+)":\s*([^\n]*)/.exec(message)
  const marker = '\n\nReceived arguments:\n'
  const at = message.indexOf(marker)
  const received = at >= 0 ? message.slice(at + marker.length) : undefined
  if (!head && received === undefined) return null
  const reason = (head ? head[2] : message.split('\n', 1)[0]).trim()
  const posMatch = /at position (\d+)/.exec(reason)
  return {
    toolName: head ? head[1] : undefined,
    reason,
    position: posMatch ? Number(posMatch[1]) : undefined,
    received,
  }
}

/**
 * 出错点前后的截断片段；有 position 时用 ⟦ ⟧ 标出报错点。
 */
export function errorSnippet(received, position) {
  const text = String(received ?? '')
  if (!text) return ''
  const pos = Number.isInteger(position) && position >= 0 && position <= text.length ? position : undefined
  if (pos === undefined) {
    const clipped = text.slice(0, RECEIVED_FALLBACK_CHARS)
    return clipped + (text.length > clipped.length ? '…' : '')
  }
  const start = Math.max(0, pos - SNIPPET_BEFORE)
  const end = Math.min(text.length, pos + SNIPPET_AFTER)
  return `${start > 0 ? '…' : ''}${text.slice(start, pos)}⟦${text.slice(pos, end)}⟧${end < text.length ? '…' : ''}`
}

/**
 * 给模型看的纠偏提示（进 runtime-context，不写系统提示段）。
 */
export function buildCorrectionText(info, attempt, maxRetries) {
  const tool = info?.toolName ? JSON.stringify(info.toolName) : '(unknown)'
  const reason = info?.reason || 'arguments are not a valid JSON object'
  const snippet = errorSnippet(info?.received, info?.position)
  const lines = [
    `A previous tool call was rejected before execution because its arguments were not a valid JSON object (repair attempt ${attempt}/${maxRetries}).`,
    '',
    `Tool: ${tool}`,
    `JSON error: ${reason}`,
  ]
  if (snippet) {
    lines.push('Arguments around the error (⟦ starts at the reported error position, ⟧ ends the shown snippet):', snippet)
  }
  lines.push(
    '',
    'Re-issue the same tool call with corrected arguments: one valid JSON object. Escape double quotes inside strings as \\" and newlines as \\n; keep the intended content unchanged.',
  )
  return lines.join('\n')
}

/**
 * 挂载纠偏重试。返回 { dispose }。
 * @param {any} ctx 插件上下文（需要 on；可选 systemPrompt.context）
 * @param {any} config 插件配置，读取 config.toolJsonRepair = { enabled?, maxRetries?, delayMs? }
 */
export function createToolJsonRepair(ctx, config = {}) {
  const raw = config?.toolJsonRepair
  const options = raw && typeof raw === 'object' ? raw : {}
  const enabled = options.enabled !== false
  const maxRetries = Number.isInteger(options.maxRetries) && options.maxRetries >= 0
    ? options.maxRetries
    : DEFAULT_MAX_RETRIES
  const delayMs = Number.isFinite(options.delayMs) && options.delayMs >= 0
    ? options.delayMs
    : DEFAULT_DELAY_MS

  const states = new Map() // agent -> { turn, step, attempts, text }
  const agentOffs = new Map() // agent -> disposer[]
  const rootOffs = []
  let contextOff
  let disposed = false

  const clearAgent = (agent) => {
    if (agent) states.delete(agent)
  }
  const dropAgent = (agent) => {
    states.delete(agent)
    const offs = agentOffs.get(agent)
    if (!offs) return
    agentOffs.delete(agent)
    for (const off of offs) { try { off() } catch { /* ignore */ } }
  }

  if (enabled) {
    const systemPrompt = ctx?.systemPrompt ?? ctx?.get?.('systemPrompt')
    if (systemPrompt && typeof systemPrompt.context === 'function') {
      contextOff = systemPrompt.context({
        name: CONTEXT_NAME,
        order: CONTEXT_ORDER,
        interpolate: false,
        text: (context) => {
          const agent = context?.agent
          if (!agent) return ''
          return states.get(agent)?.text ?? ''
        },
      })
    }

    const register = (name, fn, opts) => {
      if (typeof ctx?.on !== 'function') return
      const off = ctx.on(name, fn, opts)
      if (typeof off === 'function') rootOffs.push(off)
    }

    // prepend: 排到最外层，确保 INVALID_TOOL_ARGUMENTS 先由本插件处理，不落到 dsh-llm-retry 的盲重试。
    register('agent/request-error', async (payload, next) => {
      if (disposed || !enabled) return next()
      const agent = payload?.agent
      const failure = payload?.failure
      if (failure?.code !== FAILURE_CODE) {
        clearAgent(agent)
        return next()
      }
      if (!agent) return next()
      const info = parseInvalidToolArguments(failure.message)
      if (!info) {
        clearAgent(agent)
        return next()
      }
      const turn = payload?.turn
      const step = payload?.step
      let state = states.get(agent)
      if (!state || state.turn !== turn || state.step !== step) state = { turn, step, attempts: 0, text: '' }
      if (state.attempts >= maxRetries) {
        // 达上限：直接终止本轮（返回 undefined 而不是 next()），避免再叠加宿主盲重试。
        states.delete(agent)
        return undefined
      }
      state.attempts += 1
      state.text = buildCorrectionText(info, state.attempts, maxRetries)
      states.set(agent, state)
      const signal = payload?.signal
      if (signal?.aborted) {
        states.delete(agent)
        return undefined
      }
      if (delayMs > 0) {
        await wait(delayMs, signal)
        if (signal?.aborted) {
          states.delete(agent)
          return undefined
        }
      }
      return { kind: 'retry' }
    }, { prepend: true })

    // 新一步开始：清掉上一步的纠偏提示。
    register('agent/pre-step', async (payload, next) => {
      clearAgent(payload?.agent)
      return next()
    })

    // 重试成功（assistant/message 落日志）即清空；不依赖下一步是否到来。
    register('agent/created', ({ agent } = {}) => {
      if (!agent || typeof agent.ctx?.on !== 'function') return
      const off = agent.ctx.on('session/event', (_session, event) => {
        if (event?.type === 'assistant/message') states.delete(agent)
      })
      if (typeof off === 'function') agentOffs.set(agent, [off])
    })

    register('agent/disposed', ({ agent } = {}) => dropAgent(agent))
  }

  function dispose() {
    if (disposed) return
    disposed = true
    states.clear()
    for (const agent of [...agentOffs.keys()]) dropAgent(agent)
    if (typeof contextOff === 'function') {
      try { contextOff() } catch { /* ignore */ }
      contextOff = undefined
    }
    for (const off of rootOffs.splice(0)) { try { off() } catch { /* ignore */ } }
  }

  return { dispose }
}

function wait(ms, signal) {
  return new Promise((resolve) => {
    let timer
    const done = () => {
      clearTimeout(timer)
      signal?.removeEventListener?.('abort', done)
      resolve()
    }
    timer = setTimeout(done, ms)
    signal?.addEventListener?.('abort', done, { once: true })
  })
}
