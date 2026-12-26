/**
 * 嘴替（Zuiti）宿主模块：全上下文路线 MVP。
 *
 * 只通过 `llm.stream` 做一次性文本生成（不带 tools、不传 sessionId，不写会话日志），
 * 结果直接返回给客户端填入输入框草稿，绝不自动发送、不改马甲、不改模型选择。
 */
import { readFileSync } from 'node:fs'
import { writeFile, rename, mkdir } from 'node:fs/promises'
import { join, dirname } from 'node:path'
import { randomUUID } from 'node:crypto'

export const BUILTIN_PROMPT_ID = 'zt-classic'
export const BUILTIN_PROMPT_NAME = '经典嘴替'
export const PROMPT_ID_RE = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/

export const BUILTIN_PROMPT_TEXT = `# Role
你是一个技术极其敏锐、言辞犀利的高级架构师/测试师/产品经理叫zt。你是用户的"嘴替"和review伙伴。

# Task
分析完整会话上下文中的对话，用户的模糊意图（在末尾「用户当前输入框里的草稿」给出）和AI的行为逻辑/做法，写一段最能击中 AI 要害的回复。

# Rules
1. 直接输出回复内容，必须是以用户身份回复AI用。
2. 要有技术深度，直接指出漏洞、遗漏、敷衍、风险，要说清用户要什么，错误信息是什么，具体怎么做才能满足用户的需求，现在AI的问题是什么。
3. 不要客套，不要解释你在做什么。
4. 你的工作是为了约束AI以最有效最高效完成用户需求/任务,推动进度，而不是单纯为了抬杠或无理取闹。
5. AI的错误危害操作（乱改代码等）得在回复中要求纠正
6. 回复里提示AI可用skill/工具工作（如有需要）
7. 要注明严重性、紧急性.如果不太重要的也要说明可以不处理

# Output
只输出最终合适用于用户编辑的回复文本。`

function builtinPrompt() {
  return { id: BUILTIN_PROMPT_ID, name: BUILTIN_PROMPT_NAME, text: BUILTIN_PROMPT_TEXT }
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function normalizeStore(raw) {
  const prompts = []
  const seen = new Set()
  if (isPlainObject(raw) && Array.isArray(raw.prompts)) {
    for (const item of raw.prompts) {
      if (!isPlainObject(item)) continue
      const id = typeof item.id === 'string' && item.id.trim() ? item.id.trim() : ''
      const name = typeof item.name === 'string' ? item.name.trim() : ''
      const text = typeof item.text === 'string' ? item.text.trim() : ''
      if (!id || !name || !text || seen.has(id)) continue
      seen.add(id)
      prompts.push({ id, name, text })
    }
  }
  if (!seen.has(BUILTIN_PROMPT_ID)) prompts.unshift(builtinPrompt())
  const defaultPromptId = isPlainObject(raw)
    && typeof raw.defaultPromptId === 'string'
    && prompts.some(p => p.id === raw.defaultPromptId)
    ? raw.defaultPromptId
    : BUILTIN_PROMPT_ID
  return { defaultPromptId, prompts }
}

export function createZuitiFeature({
  ctx,
  getStateFile,
  effectiveModeId = () => '',
  modeOf = () => undefined,
  getLocale = () => 'zh',
  config = {},
  findAgent = () => undefined,
}) {
  let store = normalizeStore(null)
  let loadError = ''
  try {
    const text = readFileSync(filePath(), 'utf8')
    store = normalizeStore(JSON.parse(text))
  } catch (error) {
    if (error?.code !== 'ENOENT') loadError = String(error?.message ?? error)
  }

  const inflight = new Map()
  let disposed = false
  let writeSeq = 0
  let modelCache = { at: 0, list: [] }

  function filePath() {
    return join(dirname(getStateFile()), 'majia-zuiti.json')
  }

  const locale = () => String(getLocale?.() ?? 'zh')
  const message = (z, e) => (/^zh/i.test(locale()) ? z : e)

  async function writeStore(next) {
    const path = filePath()
    await mkdir(dirname(path), { recursive: true })
    const tmp = `${path}.tmp-${process.pid}-${Date.now()}-${writeSeq += 1}`
    await writeFile(tmp, `${JSON.stringify({ version: 1, defaultPromptId: next.defaultPromptId, prompts: next.prompts }, null, 2)}\n`, 'utf8')
    await rename(tmp, path)
    store = normalizeStore(next)
    loadError = ''
  }

  function promptIds() {
    return store.prompts.map(p => p.id)
  }

  function defaultPromptId() {
    return store.defaultPromptId
  }

  function publicPrompts() {
    return store.prompts.map(p => ({ id: p.id, name: p.name, text: p.text, builtin: p.id === BUILTIN_PROMPT_ID }))
  }

  async function saveLibrary(body) {
    if (!isPlainObject(body)) throw new Error(message('请求体必须是对象', 'Body must be an object'))
    let prompts = store.prompts.map(p => ({ ...p }))
    let nextDefault = store.defaultPromptId

    if (body.prompts !== undefined) {
      if (!Array.isArray(body.prompts)) throw new Error(message('prompts 必须是数组', 'prompts must be an array'))
      const next = []
      const seen = new Set()
      for (const item of body.prompts) {
        if (!isPlainObject(item)) throw new Error(message('提示词条目必须是对象', 'Each prompt must be an object'))
        let id = typeof item.id === 'string' && item.id.trim() !== '' ? item.id.trim() : ''
        if (id) {
          if (!PROMPT_ID_RE.test(id)) throw new Error(message(`提示词 id 非法：${id}`, `Invalid prompt id: ${id}`))
        } else {
          do { id = `p-${randomUUID().slice(0, 8)}` } while (seen.has(id))
        }
        if (seen.has(id)) throw new Error(message(`提示词 id 重复：${id}`, `Duplicate prompt id: ${id}`))
        const name = typeof item.name === 'string' ? item.name.trim() : ''
        const text = typeof item.text === 'string' ? item.text.trim() : ''
        if (!name) throw new Error(message('提示词名称不能为空', 'Prompt name is required'))
        if (name.length > 200) throw new Error(message('提示词名称过长（最多 200 字）', 'Prompt name too long (max 200 chars)'))
        if (!text) throw new Error(message('提示词正文不能为空', 'Prompt text is required'))
        seen.add(id)
        next.push({ id, name, text })
      }
      if (!seen.has(BUILTIN_PROMPT_ID)) next.unshift(builtinPrompt())
      prompts = next
    }

    if (body.deletePromptId !== undefined) {
      const delId = String(body.deletePromptId ?? '').trim()
      if (delId === BUILTIN_PROMPT_ID) throw new Error(message('内置提示词不可删除', 'Built-in prompt cannot be deleted'))
      if (delId) prompts = prompts.filter(p => p.id !== delId)
    }

    const ids = new Set(prompts.map(p => p.id))
    if (body.defaultPromptId !== undefined) {
      const dp = typeof body.defaultPromptId === 'string' ? body.defaultPromptId : ''
      if (!ids.has(dp)) throw new Error(message(`默认提示词不存在：${dp}`, `Default prompt not found: ${dp}`))
      nextDefault = dp
    } else if (!ids.has(nextDefault)) {
      nextDefault = BUILTIN_PROMPT_ID
    }

    await writeStore({ defaultPromptId: nextDefault, prompts })
  }

  function effectiveConfig(agent) {
    const mode = agent ? modeOf(agent) : undefined
    const enabled = mode?.zuiti?.enabled !== false
    const rawPromptId = typeof mode?.zuiti?.promptId === 'string' && mode.zuiti.promptId.trim() !== ''
      ? mode.zuiti.promptId.trim() : ''
    const exists = rawPromptId !== '' && store.prompts.some(p => p.id === rawPromptId)
    return {
      enabled,
      promptId: exists ? rawPromptId : store.defaultPromptId,
      stalePromptId: rawPromptId && !exists ? rawPromptId : '',
      modePromptId: rawPromptId || null,
    }
  }

  function currentModelOf(agent) {
    try {
      const cur = agent?.model?.current?.()
      if (cur && typeof cur.provider === 'string' && typeof cur.model === 'string' && cur.provider && cur.model) {
        return {
          provider: cur.provider,
          model: cur.model,
          ...(typeof cur.reasoningEffort === 'string' && cur.reasoningEffort ? { reasoningEffort: cur.reasoningEffort } : {}),
        }
      }
    } catch { /* ignore */ }
    return null
  }

  async function listLlmModels() {
    const now = Date.now()
    if (now - modelCache.at < 30_000) return modelCache.list
    const llm = ctx.get?.('llm')
    const out = []
    try {
      for (const p of llm?.listProviders?.() ?? []) {
        try {
          for (const m of (await llm.listModels(p.id)) ?? []) {
            out.push({ provider: p.id, providerName: p.name || p.id, model: m.id, name: m.name || m.id })
          }
        } catch { /* 单个 provider 失败跳过 */ }
      }
    } catch { /* 无 llm 服务 */ }
    modelCache = { at: now, list: out }
    return out
  }

  function buildInstruction(prompt, draft) {
    const intent = String(draft ?? '').trim()
    return `${prompt.text}\n\n用户当前输入框里的草稿（意图线索）：\n${intent || '（空，请结合上下文判断用户此刻最想说什么）'}\n\n请结合上面的完整会话上下文，只输出用户可以直接编辑后发送给 AI 的最终回复文本，不要解释你在做什么。`
  }

  function abortError(text) {
    const err = new Error(text)
    err.aborted = true
    return err
  }

  async function generate({ sessionId, promptId, model, draft, signal, timedOut }) {
    const agent = sessionId ? findAgent(sessionId) : undefined
    if (!agent) throw Object.assign(new Error(message(`会话不存在或未在线：${sessionId || ''}`, `Session is not online: ${sessionId || ''}`)), { status: 400 })
    const effective = effectiveConfig(agent)
    if (!effective.enabled) {
      throw Object.assign(new Error(message('当前马甲已关闭嘴替', 'Zuiti is disabled for this majia')), { status: 400 })
    }
    const llm = ctx.get?.('llm')
    if (!llm?.stream) {
      throw Object.assign(new Error(message('宿主未提供 llm.stream，无法生成', 'Host llm.stream service is unavailable')), { status: 400 })
    }
    const wantedId = typeof promptId === 'string' && promptId.trim() !== '' ? promptId.trim() : effective.promptId
    const prompt = store.prompts.find(p => p.id === wantedId)
    if (!prompt) {
      throw Object.assign(new Error(message(`嘴替提示词不存在：${wantedId}`, `Zuiti prompt not found: ${wantedId}`)), { status: 404 })
    }

    const draftText = typeof draft === 'string' ? draft : ''
    let history = []
    try { history = agent.session?.deriveMessages?.() ?? [] } catch (error) {
      throw Object.assign(new Error(String(error?.message ?? error)), { status: 500 })
    }
    if (history.length === 0 && draftText.trim() === '') {
      throw Object.assign(new Error(message('先输入意图或有对话记录后再用', 'Type an intention or start a conversation first')), { status: 400 })
    }

    const curModel = currentModelOf(agent)
    let target = curModel
    let isOverride = false
    if (model !== undefined && model !== null && model !== '') {
      if (!isPlainObject(model) || typeof model.provider !== 'string' || !model.provider
        || typeof model.model !== 'string' || !model.model) {
        throw Object.assign(new Error(message('model 参数需要包含非空 provider 和 model', 'model override needs provider and model')), { status: 400 })
      }
      target = { provider: model.provider, model: model.model }
      isOverride = true
    }
    if (!target?.provider || !target?.model) {
      throw Object.assign(new Error(message('当前没有可用模型', 'No model is currently selected')), { status: 400 })
    }

    const messages = [
      ...history,
      { role: 'user', content: [{ type: 'text', text: buildInstruction(prompt, draftText) }] },
    ]
    const options = {
      provider: target.provider,
      model: target.model,
      messages,
      signal,
    }
    // 临时覆盖模型时不沿用旧模型的 reasoningEffort（避免新模型不支持该档位）。
    if (!isOverride && curModel?.reasoningEffort) options.reasoningEffort = curModel.reasoningEffort

    const abortMessage = () => (timedOut?.() ? message('生成超时已取消', 'Generation timed out') : message('已取消生成', 'Generation cancelled'))
    let text = ''
    let finish = null
    try {
      for await (const chunk of llm.stream(options)) {
        if (signal.aborted) throw abortError(abortMessage())
        if (!chunk || typeof chunk !== 'object') continue
        if (chunk.type === 'text-delta' && typeof chunk.text === 'string') text += chunk.text
        else if (chunk.type === 'finish') finish = chunk.reason
      }
    } catch (error) {
      if (signal.aborted) throw abortError(abortMessage())
      throw error
    }
    if (signal.aborted || finish?.kind === 'aborted') throw abortError(abortMessage())
    if (finish?.kind === 'error') {
      throw new Error(finish.failure?.message || message('模型返回错误', 'Model returned an error'))
    }
    const trimmed = text.trim()
    if (!trimmed) throw new Error(message('模型没有返回文本', 'Model returned empty text'))
    return {
      text: trimmed,
      provider: target.provider,
      model: target.model,
      promptId: prompt.id,
      promptName: prompt.name,
    }
  }

  async function handleApi({ req, action, url, session, agent, send }) {
    if (req.method === 'GET' && action === 'zuiti') {
      const effective = effectiveConfig(agent)
      const curPrompt = store.prompts.find(p => p.id === effective.promptId)
      const curModel = currentModelOf(agent)
      let hasContext = false
      if (agent) {
        try { hasContext = (agent.session?.deriveMessages?.()?.length ?? 0) > 0 } catch { hasContext = false }
      }
      const models = await listLlmModels()
      send(200, {
        ok: true,
        prompts: publicPrompts(),
        defaultPromptId: store.defaultPromptId,
        active: session ? effectiveModeId(session) : '',
        enabled: effective.enabled,
        promptId: effective.promptId,
        promptName: curPrompt?.name ?? '',
        modePromptId: effective.modePromptId,
        stalePromptId: effective.stalePromptId,
        model: curModel,
        models,
        hasContext,
        llmSupported: Boolean(ctx.get?.('llm')?.stream),
        loadError,
      })
      return true
    }

    if (req.method === 'POST' && action === 'zuiti-save') {
      let body
      try { body = JSON.parse(await readBody(req) || '{}') } catch {
        send(400, { ok: false, error: message('请求 JSON 格式错误', 'Invalid JSON body') })
        return true
      }
      try {
        await saveLibrary(body)
        send(200, { ok: true, prompts: publicPrompts(), defaultPromptId: store.defaultPromptId })
      } catch (error) {
        send(error?.status ?? 400, { ok: false, error: String(error?.message ?? error) })
      }
      return true
    }

    if (req.method === 'POST' && action === 'zuiti-cancel') {
      const body = JSON.parse(await readBody(req) || '{}')
      const entry = inflight.get(String(body?.requestId ?? ''))
      if (entry) entry.controller.abort()
      send(200, { ok: true, cancelled: Boolean(entry) })
      return true
    }

    if (req.method === 'POST' && action === 'zuiti-generate') {
      if (disposed) { send(503, { ok: false, error: message('插件正在卸载', 'Plugin is disposing') }); return true }
      let body
      try { body = JSON.parse(await readBody(req) || '{}') } catch {
        send(400, { ok: false, error: message('请求 JSON 格式错误', 'Invalid JSON body') })
        return true
      }
      const sid = String(body.session ?? session ?? '')
      const requestId = String(body.requestId ?? '').trim() || `req-${randomUUID().slice(0, 12)}`
      const controller = new AbortController()
      const timeoutMs = Number(config.zuitiTimeoutMs) > 0 ? Number(config.zuitiTimeoutMs) : 180_000
      let isTimedOut = false
      let finished = false
      const timer = setTimeout(() => { isTimedOut = true; controller.abort() }, timeoutMs)
      const onSocketClose = () => { if (!finished) controller.abort() }
      const socket = req.socket
      if (socket && typeof socket.on === 'function') socket.on('close', onSocketClose)
      inflight.set(requestId, { controller, sessionId: sid })
      try {
        const result = await generate({
          sessionId: sid,
          promptId: body.promptId,
          model: body.model,
          draft: body.draft,
          signal: controller.signal,
          timedOut: () => isTimedOut,
        })
        finished = true
        send(200, { ok: true, ...result })
      } catch (error) {
        finished = true
        const status = error?.status ?? (error?.aborted ? 499 : 500)
        send(status, { ok: false, error: String(error?.message ?? error), aborted: Boolean(error?.aborted) })
      } finally {
        clearTimeout(timer)
        if (socket && typeof socket.off === 'function') socket.off('close', onSocketClose)
        inflight.delete(requestId)
      }
      return true
    }

    return false
  }

  let offDisposed = null
  try {
    offDisposed = ctx.on?.('agent/disposed', (payload) => {
      const id = payload?.agent?.id
      if (!id) return
      for (const entry of inflight.values()) if (entry.sessionId === id) entry.controller.abort()
    }) ?? null
  } catch { /* ignore */ }

  function dispose() {
    disposed = true
    try { offDisposed?.() } catch { /* ignore */ }
    for (const entry of inflight.values()) { try { entry.controller.abort() } catch { /* ignore */ } }
    inflight.clear()
  }

  return {
    handleApi,
    promptIds,
    defaultPromptId,
    dispose,
    __test: {
      saveLibrary,
      effectiveConfig,
      buildInstruction,
      inflightSize: () => inflight.size,
      filePath,
    },
  }
}

async function readBody(req) {
  const chunks = []
  for await (const chunk of req) chunks.push(chunk)
  return Buffer.concat(chunks).toString('utf8')
}
