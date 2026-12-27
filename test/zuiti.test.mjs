import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { EventEmitter } from 'node:events'
import { createZuitiFeature, BUILTIN_PROMPT_ID, BUILTIN_PROMPT_TEXT } from '../zuiti.js'
import { __test } from '../index.js'

function makeReq(method, body, socket) {
  const text = body === undefined ? '' : JSON.stringify(body)
  const stream = Readable.from(text ? [Buffer.from(text)] : [])
  stream.method = method
  if (socket) stream.socket = socket
  return stream
}

function callApi(feature, method, action, { body, session = '', agent, socket } = {}) {
  return new Promise(async (resolve, reject) => {
    let status = 0
    let payload = null
    const handled = await feature.handleApi({
      req: makeReq(method, body, socket),
      action,
      url: new URL(`http://localhost/majia/api/${action}?session=${encodeURIComponent(session)}`),
      session,
      agent,
      send(s, p) { status = s; payload = p },
    }).catch(reject)
    resolve({ handled, status, payload })
  })
}

function makeAgent({ id = 'sess-1', history = [], model = { provider: 'p', model: 'm', reasoningEffort: 'high' }, writes } = {}) {
  const currentModel = model === null ? null : model
  return {
    id,
    session: {
      header: { cwd: '/tmp' },
      deriveMessages: () => history,
      append: (...args) => { writes?.push(args); throw new Error('zuiti must not append to the session') },
    },
    model: {
      current: () => currentModel,
      select: () => { throw new Error('zuiti must not change the model selection') },
    },
  }
}

function makeLlm(script) {
  const captured = []
  const llm = {
    listProviders: () => [{ id: 'p', name: 'Provider P' }, { id: 'p2', name: 'Provider P2' }],
    listModels: async (pid) => (pid === 'p' ? [{ id: 'm', name: 'Model M' }] : [{ id: 'm2', name: 'Model M2' }]),
    stream(options) {
      captured.push(options)
      return script(options)
    },
  }
  return { llm, captured }
}

async function* textStream(text, finish = { kind: 'stop' }) {
  yield { type: 'block-start', index: 0, blockType: 'text' }
  yield { type: 'text-delta', index: 0, text }
  yield { type: 'block-end', index: 0, block: { type: 'text', text } }
  yield { type: 'finish', reason: finish }
}

const HISTORY = [
  { id: 'sys', role: 'system', content: [{ type: 'text', text: 'SYSTEM HEADER' }], source: { kind: 'system-prompt' } },
  { id: 'u1', role: 'user', content: [{ type: 'text', text: '帮我改代码' }], source: { kind: 'user' } },
  { id: 'a1', role: 'assistant', content: [{ type: 'text', text: '改好了' }], source: { kind: 'model' } },
]

test('default library has builtin zt-classic and GET zuiti reports model/context/prompts', async () => {
  const root = await mkdtemp(join(tmpdir(), 'majia-zuiti-'))
  try {
    const stateFile = join(root, 'home', 'majia.json')
    const { llm } = makeLlm(() => textStream('unused'))
    const agent = makeAgent({ history: HISTORY })
    const feature = createZuitiFeature({
      ctx: { get: (name) => (name === 'llm' ? llm : undefined) },
      getStateFile: () => stateFile,
      effectiveModeId: () => 'm1',
      modeOf: () => ({ id: 'm1' }),
      getLocale: () => 'zh',
      findAgent: (id) => (id === 'sess-1' ? agent : undefined),
    })
    const res = await callApi(feature, 'GET', 'zuiti', { session: 'sess-1', agent })
    assert.equal(res.status, 200)
    assert.equal(res.payload.prompts.length, 1)
    assert.equal(res.payload.prompts[0].id, BUILTIN_PROMPT_ID)
    assert.equal(res.payload.prompts[0].builtin, true)
    assert.equal(res.payload.prompts[0].text, BUILTIN_PROMPT_TEXT)
    assert.equal(res.payload.defaultPromptId, BUILTIN_PROMPT_ID)
    assert.equal(res.payload.enabled, true)
    assert.equal(res.payload.promptId, BUILTIN_PROMPT_ID)
    assert.equal(res.payload.promptName, '经典嘴替')
    assert.deepEqual(res.payload.model, { provider: 'p', model: 'm', reasoningEffort: 'high' })
    assert.equal(res.payload.hasContext, true)
    assert.equal(res.payload.llmSupported, true)
    assert.equal(res.payload.models.length, 2)
    assert.equal(existsSync(join(root, 'home', 'majia-zuiti.json')), false, 'no file written until saved')
    feature.dispose()
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('zuiti-save: create/rename/copy/delete/default, builtin protection, validation and persistence', async () => {
  const root = await mkdtemp(join(tmpdir(), 'majia-zuiti-save-'))
  try {
    const stateFile = join(root, 'home', 'majia.json')
    const mk = () => createZuitiFeature({
      ctx: { get: () => undefined },
      getStateFile: () => stateFile,
      getLocale: () => 'zh',
    })
    const feature = mk()
    const path = join(root, 'home', 'majia-zuiti.json')

    // 新建（客户端给 id 与不给 id 都支持）
    const s1 = await callApi(feature, 'POST', 'zuiti-save', { body: { prompts: [
      { id: BUILTIN_PROMPT_ID, name: '经典嘴替', text: BUILTIN_PROMPT_TEXT },
      { id: 'p-custom', name: '犀利评审', text: '像严格的评审一样回答。' },
      { name: '新提示词', text: '简短回答。' },
    ] } })
    assert.equal(s1.status, 200)
    assert.equal(s1.payload.prompts.length, 3)
    assert.equal(s1.payload.prompts[0].id, BUILTIN_PROMPT_ID)
    assert.equal(s1.payload.prompts[0].builtin, true)
    assert.equal(s1.payload.prompts[1].id, 'p-custom')
    assert.match(s1.payload.prompts[2].id, /^p-[a-z0-9]+$/)
    assert.equal(existsSync(path), true)
    const disk = JSON.parse(await readFile(path, 'utf8'))
    assert.equal(disk.version, 1)
    assert.equal(disk.defaultPromptId, BUILTIN_PROMPT_ID)
    assert.equal(disk.prompts.length, 3)

    // 改名 + 设为默认
    const s2 = await callApi(feature, 'POST', 'zuiti-save', { body: {
      prompts: s1.payload.prompts.map(p => p.id === 'p-custom' ? { ...p, name: '更犀利的评审' } : p),
      defaultPromptId: 'p-custom',
    } })
    assert.equal(s2.status, 200)
    assert.equal(s2.payload.defaultPromptId, 'p-custom')
    assert.equal(s2.payload.prompts.find(p => p.id === 'p-custom').name, '更犀利的评审')

    // 只改默认（部分更新）
    const s3 = await callApi(feature, 'POST', 'zuiti-save', { body: { defaultPromptId: BUILTIN_PROMPT_ID } })
    assert.equal(s3.payload.defaultPromptId, BUILTIN_PROMPT_ID)
    assert.equal(s3.payload.prompts.length, 3)

    // 删除默认提示词 → 默认回退内置
    await callApi(feature, 'POST', 'zuiti-save', { body: { defaultPromptId: 'p-custom' } })
    const s4 = await callApi(feature, 'POST', 'zuiti-save', { body: { deletePromptId: 'p-custom' } })
    assert.equal(s4.status, 200)
    assert.equal(s4.payload.defaultPromptId, BUILTIN_PROMPT_ID)
    assert.equal(s4.payload.prompts.some(p => p.id === 'p-custom'), false)

    // 内置不可删；删除不存在的不报错
    const delBuiltin = await callApi(feature, 'POST', 'zuiti-save', { body: { deletePromptId: BUILTIN_PROMPT_ID } })
    assert.equal(delBuiltin.status, 400)
    assert.match(delBuiltin.payload.error, /内置/)
    const delMissing = await callApi(feature, 'POST', 'zuiti-save', { body: { deletePromptId: 'p-nope' } })
    assert.equal(delMissing.status, 200)

    // 校验失败用例
    const badEmptyName = await callApi(feature, 'POST', 'zuiti-save', { body: { prompts: [{ id: 'p-a', name: '  ', text: 'x' }] } })
    assert.equal(badEmptyName.status, 400)
    const badEmptyText = await callApi(feature, 'POST', 'zuiti-save', { body: { prompts: [{ id: 'p-a', name: 'a', text: '  ' }] } })
    assert.equal(badEmptyText.status, 400)
    const badId = await callApi(feature, 'POST', 'zuiti-save', { body: { prompts: [{ id: 'bad id!', name: 'a', text: 'x' }] } })
    assert.equal(badId.status, 400)
    const dupId = await callApi(feature, 'POST', 'zuiti-save', { body: { prompts: [{ id: 'p-a', name: 'a', text: 'x' }, { id: 'p-a', name: 'b', text: 'y' }] } })
    assert.equal(dupId.status, 400)
    const badDefault = await callApi(feature, 'POST', 'zuiti-save', { body: { defaultPromptId: 'p-nope' } })
    assert.equal(badDefault.status, 400)
    const badBody = await callApi(feature, 'POST', 'zuiti-save', { body: { prompts: 'nope' } })
    assert.equal(badBody.status, 400)

    // 新实例从磁盘读回；内置被省掉时自动补回
    const s5 = await callApi(feature, 'POST', 'zuiti-save', { body: { prompts: [{ id: 'p-only', name: 'Only', text: '只有这一个' }] } })
    assert.equal(s5.status, 200)
    assert.equal(s5.payload.prompts[0].id, BUILTIN_PROMPT_ID, 'builtin re-added when omitted')
    const reloaded = mk()
    assert.deepEqual(reloaded.promptIds(), [BUILTIN_PROMPT_ID, 'p-only'])
    assert.equal(reloaded.defaultPromptId(), BUILTIN_PROMPT_ID)
    feature.dispose()
    reloaded.dispose()
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('corrupt store file falls back to builtin, reports loadError, and a save repairs it', async () => {
  const root = await mkdtemp(join(tmpdir(), 'majia-zuiti-corrupt-'))
  try {
    const stateFile = join(root, 'home', 'majia.json')
    await mkdir(join(root, 'home'), { recursive: true })
    await writeFile(join(root, 'home', 'majia-zuiti.json'), '{not json', 'utf8')
    const feature = createZuitiFeature({
      ctx: { get: () => undefined },
      getStateFile: () => stateFile,
      getLocale: () => 'zh',
    })
    const res = await callApi(feature, 'GET', 'zuiti', {})
    assert.equal(res.status, 200)
    assert.equal(res.payload.prompts.length, 1)
    assert.equal(res.payload.prompts[0].id, BUILTIN_PROMPT_ID)
    assert.ok(res.payload.loadError.length > 0)
    const save = await callApi(feature, 'POST', 'zuiti-save', { body: { prompts: [{ id: 'p-a', name: 'A', text: 'text' }] } })
    assert.equal(save.status, 200)
    const after = await callApi(feature, 'GET', 'zuiti', {})
    assert.equal(after.payload.loadError, '')
    assert.equal(after.payload.prompts.length, 2)
    feature.dispose()
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('zuiti-generate: full-context stream, no tools/sessionId, no session writes, prompt and draft injected', async () => {
  const root = await mkdtemp(join(tmpdir(), 'majia-zuiti-gen-'))
  try {
    const stateFile = join(root, 'home', 'majia.json')
    const writes = []
    const agent = makeAgent({ history: HISTORY, writes })
    const { llm, captured } = makeLlm(() => textStream('  ZT 回复文本 \n'))
    let mode = { id: 'm1' }
    const feature = createZuitiFeature({
      ctx: { get: (name) => (name === 'llm' ? llm : undefined) },
      getStateFile: () => stateFile,
      effectiveModeId: () => mode.id,
      modeOf: () => mode,
      getLocale: () => 'zh',
      findAgent: (id) => (id === 'sess-1' ? agent : undefined),
    })

    const res = await callApi(feature, 'POST', 'zuiti-generate', {
      body: { session: 'sess-1', promptId: BUILTIN_PROMPT_ID, draft: '重点看并发问题' },
    })
    assert.equal(res.status, 200)
    assert.equal(res.payload.ok, true)
    assert.equal(res.payload.text, 'ZT 回复文本')
    assert.equal(res.payload.provider, 'p')
    assert.equal(res.payload.model, 'm')
    assert.equal(res.payload.promptId, BUILTIN_PROMPT_ID)
    assert.equal(captured.length, 1)
    const opts = captured[0]
    assert.equal(opts.provider, 'p')
    assert.equal(opts.model, 'm')
    assert.equal(opts.reasoningEffort, 'high')
    assert.equal(opts.tools, undefined)
    assert.equal(opts.sessionId, undefined)
    assert.equal(opts.purpose, undefined)
    assert.equal(opts.messages.length, HISTORY.length + 1)
    assert.deepEqual(opts.messages.slice(0, HISTORY.length), HISTORY)
    const last = opts.messages[HISTORY.length]
    assert.equal(last.role, 'user')
    assert.equal(last.id, undefined)
    assert.equal(last.source, undefined)
    assert.ok(last.content[0].text.includes(BUILTIN_PROMPT_TEXT.split('\n')[0]))
    assert.ok(last.content[0].text.includes('重点看并发问题'))
    assert.equal(writes.length, 0, 'session must not be appended')

    // 选不同提示词组：指令里换成对应正文
    const save = await callApi(feature, 'POST', 'zuiti-save', { body: { prompts: [
      { id: 'p-terse', name: '一句话嘴替', text: '只用一句话怼回去。' },
    ] } })
    assert.equal(save.status, 200)
    const res2 = await callApi(feature, 'POST', 'zuiti-generate', {
      body: { session: 'sess-1', promptId: 'p-terse', draft: '' },
    })
    assert.equal(res2.status, 200)
    assert.equal(res2.payload.promptId, 'p-terse')
    assert.equal(res2.payload.promptName, '一句话嘴替')
    assert.ok(captured[1].messages.at(-1).content[0].text.includes('只用一句话怼回去。'))

    // 临时模型覆盖：不继承 reasoningEffort、不改 agent.model
    const res3 = await callApi(feature, 'POST', 'zuiti-generate', {
      body: { session: 'sess-1', model: { provider: 'p2', model: 'm2' }, draft: '换个模型' },
    })
    assert.equal(res3.status, 200)
    assert.equal(res3.payload.provider, 'p2')
    assert.equal(res3.payload.model, 'm2')
    assert.equal(captured[2].provider, 'p2')
    assert.equal(captured[2].model, 'm2')
    assert.equal(captured[2].reasoningEffort, undefined)

    // 马甲关闭嘴替 → 拒绝
    mode = { id: 'm1', zuiti: { enabled: false } }
    const disabled = await callApi(feature, 'POST', 'zuiti-generate', { body: { session: 'sess-1', draft: 'x' } })
    assert.equal(disabled.status, 400)
    assert.match(disabled.payload.error, /关闭嘴替/)
    mode = { id: 'm1', zuiti: { enabled: true, promptId: 'p-missing' } }
    // 失效 promptId 回退全局默认
    const staleRes = await callApi(feature, 'POST', 'zuiti-generate', { body: { session: 'sess-1', draft: 'x' } })
    assert.equal(staleRes.status, 200)
    assert.equal(staleRes.payload.promptId, BUILTIN_PROMPT_ID)
    feature.dispose()
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('zuiti-generate validation: session, prompt, draft/context, model, llm', async () => {
  const root = await mkdtemp(join(tmpdir(), 'majia-zuiti-validate-'))
  try {
    const stateFile = join(root, 'home', 'majia.json')
    const emptyAgent = makeAgent({ history: [], id: 'sess-empty' })
    const fullAgent = makeAgent({ history: HISTORY, id: 'sess-full' })
    const noModelAgent = makeAgent({ history: HISTORY, model: null, id: 'sess-nomodel' })
    const agents = new Map([['sess-empty', emptyAgent], ['sess-full', fullAgent], ['sess-nomodel', noModelAgent]])
    const { llm, captured } = makeLlm(() => textStream('ok'))
    const feature = createZuitiFeature({
      ctx: { get: (name) => (name === 'llm' ? llm : undefined) },
      getStateFile: () => stateFile,
      getLocale: () => 'zh',
      findAgent: (id) => agents.get(id),
    })

    const noSession = await callApi(feature, 'POST', 'zuiti-generate', { body: { session: 'sess-x', draft: 'x' } })
    assert.equal(noSession.status, 400)
    assert.match(noSession.payload.error, /不在线|不存在/)

    const empty = await callApi(feature, 'POST', 'zuiti-generate', { body: { session: 'sess-empty', draft: '   ' } })
    assert.equal(empty.status, 400)
    assert.match(empty.payload.error, /先输入意图/)

    // 空会话但有草稿：允许，messages 只有嘴替指令
    const draftOnly = await callApi(feature, 'POST', 'zuiti-generate', { body: { session: 'sess-empty', draft: '我想说…' } })
    assert.equal(draftOnly.status, 200)
    assert.equal(captured[0].messages.length, 1)

    const badPrompt = await callApi(feature, 'POST', 'zuiti-generate', { body: { session: 'sess-full', promptId: 'p-nope', draft: 'x' } })
    assert.equal(badPrompt.status, 404)

    const badModel = await callApi(feature, 'POST', 'zuiti-generate', { body: { session: 'sess-full', model: { provider: 'p' }, draft: 'x' } })
    assert.equal(badModel.status, 400)

    const noModel = await callApi(feature, 'POST', 'zuiti-generate', { body: { session: 'sess-nomodel', draft: 'x' } })
    assert.equal(noModel.status, 400)

    const okOverride = await callApi(feature, 'POST', 'zuiti-generate', {
      body: { session: 'sess-nomodel', model: { provider: 'p2', model: 'm2' }, draft: 'x' },
    })
    assert.equal(okOverride.status, 200)

    // 无 llm 服务
    const featureNoLlm = createZuitiFeature({
      ctx: { get: () => undefined },
      getStateFile: () => stateFile,
      getLocale: () => 'zh',
      findAgent: (id) => agents.get(id),
    })
    const noLlm = await callApi(featureNoLlm, 'POST', 'zuiti-generate', { body: { session: 'sess-full', draft: 'x' } })
    assert.equal(noLlm.status, 400)
    assert.match(noLlm.payload.error, /llm/)
    const getNoLlm = await callApi(featureNoLlm, 'GET', 'zuiti', { session: 'sess-full', agent: fullAgent })
    assert.equal(getNoLlm.payload.llmSupported, false)
    featureNoLlm.dispose()
    feature.dispose()
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('zuiti-generate stream failures: error finish, empty text, abort and timeout', async () => {
  const root = await mkdtemp(join(tmpdir(), 'majia-zuiti-fail-'))
  try {
    const stateFile = join(root, 'home', 'majia.json')
    const agent = makeAgent({ history: HISTORY })
    let script = () => (async function* () {
      yield { type: 'text-delta', index: 0, text: 'partial' }
      yield { type: 'finish', reason: { kind: 'error', failure: { code: 'UPSTREAM', message: '上游炸了' } } }
    })()
    const { llm } = makeLlm((options) => script(options))
    const feature = createZuitiFeature({
      ctx: { get: (name) => (name === 'llm' ? llm : undefined) },
      getStateFile: () => stateFile,
      getLocale: () => 'zh',
      findAgent: (id) => (id === 'sess-1' ? agent : undefined),
      config: { zuitiTimeoutMs: 60 },
    })

    const err = await callApi(feature, 'POST', 'zuiti-generate', { body: { session: 'sess-1', draft: 'x' } })
    assert.equal(err.status, 500)
    assert.match(err.payload.error, /上游炸了/)

    script = () => (async function* () {
      yield { type: 'finish', reason: { kind: 'stop' } }
    })()
    const empty = await callApi(feature, 'POST', 'zuiti-generate', { body: { session: 'sess-1', draft: 'x' } })
    assert.equal(empty.status, 500)
    assert.match(empty.payload.error, /没有返回文本/)

    script = () => (async function* () {
      yield { type: 'text-delta', index: 0, text: 'cut' }
      yield { type: 'finish', reason: { kind: 'aborted', failure: { code: 'ABORTED', message: 'aborted' } } }
    })()
    const aborted = await callApi(feature, 'POST', 'zuiti-generate', { body: { session: 'sess-1', draft: 'x' } })
    assert.equal(aborted.status, 499)
    assert.equal(aborted.payload.aborted, true)

    // 超时：流一直挂起直到 signal abort
    script = (options) => (async function* () {
      await new Promise((_, reject) => {
        options.signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true })
      })
      yield { type: 'finish', reason: { kind: 'stop' } }
    })()
    const timedOut = await callApi(feature, 'POST', 'zuiti-generate', { body: { session: 'sess-1', draft: 'x' } })
    assert.equal(timedOut.status, 499)
    assert.match(timedOut.payload.error, /超时/)
    assert.equal(feature.__test.inflightSize(), 0)
    feature.dispose()
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('cancellation: zuiti-cancel, socket close, agent/disposed and dispose abort in-flight generation', async () => {
  const root = await mkdtemp(join(tmpdir(), 'majia-zuiti-cancel-'))
  try {
    const stateFile = join(root, 'home', 'majia.json')
    const agent = makeAgent({ history: HISTORY })
    let release
    let script = (options) => (async function* () {
      await new Promise((resolve) => {
        release = resolve
        options.signal.addEventListener('abort', () => resolve(), { once: true })
      })
      yield { type: 'text-delta', index: 0, text: 'late' }
      yield { type: 'finish', reason: { kind: 'stop' } }
    })()
    const { llm } = makeLlm((options) => script(options))
    const feature = createZuitiFeature({
      ctx: { get: (name) => (name === 'llm' ? llm : undefined), on: () => () => {} },
      getStateFile: () => stateFile,
      getLocale: () => 'zh',
      findAgent: (id) => (id === 'sess-1' ? agent : undefined),
      config: { zuitiTimeoutMs: 5000 },
    })

    // zuiti-cancel 按 requestId 取消
    const pending = callApi(feature, 'POST', 'zuiti-generate', { body: { session: 'sess-1', draft: 'x', requestId: 'req-1' } })
    await new Promise(r => setTimeout(r, 10))
    assert.equal(feature.__test.inflightSize(), 1)
    const cancel = await callApi(feature, 'POST', 'zuiti-cancel', { body: { requestId: 'req-1' } })
    assert.equal(cancel.payload.cancelled, true)
    const res = await pending
    assert.equal(res.status, 499)
    assert.equal(res.payload.aborted, true)
    assert.equal(feature.__test.inflightSize(), 0)

    // socket close 取消（客户端 fetch abort 断连）
    const socket = new EventEmitter()
    const pending2 = callApi(feature, 'POST', 'zuiti-generate', { body: { session: 'sess-1', draft: 'x', requestId: 'req-2' }, socket })
    await new Promise(r => setTimeout(r, 10))
    socket.emit('close')
    const res2 = await pending2
    assert.equal(res2.status, 499)
    assert.equal(feature.__test.inflightSize(), 0)

    // dispose 取消
    const pending3 = callApi(feature, 'POST', 'zuiti-generate', { body: { session: 'sess-1', draft: 'x', requestId: 'req-3' } })
    await new Promise(r => setTimeout(r, 10))
    feature.dispose()
    const res3 = await pending3
    assert.equal(res3.status, 499)
    assert.equal(feature.__test.inflightSize(), 0)

    // agent/disposed 取消
    let disposedHandler = null
    const feature2 = createZuitiFeature({
      ctx: {
        get: (name) => (name === 'llm' ? llm : undefined),
        on: (event, handler) => { if (event === 'agent/disposed') disposedHandler = handler; return () => {} },
      },
      getStateFile: () => stateFile,
      getLocale: () => 'zh',
      findAgent: (id) => (id === 'sess-1' ? agent : undefined),
      config: { zuitiTimeoutMs: 5000 },
    })
    const pending4 = callApi(feature2, 'POST', 'zuiti-generate', { body: { session: 'sess-1', draft: 'x', requestId: 'req-4' } })
    await new Promise(r => setTimeout(r, 10))
    disposedHandler({ agent: { id: 'sess-1' } })
    const res4 = await pending4
    assert.equal(res4.status, 499)
    assert.equal(feature2.__test.inflightSize(), 0)
    feature2.dispose()
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('validateModes, auditMode and pruneMode handle mode.zuiti and stale prompt references', () => {
  __test.validateModes([{ id: 'legacy', name: 'Legacy' }])
  __test.validateModes([{ id: 'ok', zuiti: { enabled: true, promptId: 'zt-classic' } }])
  __test.validateModes([{ id: 'ok2', zuiti: { enabled: false } }])
  assert.throws(() => __test.validateModes([{ id: 'b1', zuiti: [] }]))
  assert.throws(() => __test.validateModes([{ id: 'b2', zuiti: { enabled: 'yes' } }]))
  assert.throws(() => __test.validateModes([{ id: 'b3', zuiti: { promptId: '' } }]))
  assert.throws(() => __test.validateModes([{ id: 'b4', zuiti: { promptId: 42 } }]))

  const inv = { scoped: true, tools: [], sections: [], skills: [], models: [], zuitiPromptIds: ['zt-classic', 'p-a'], zuitiDefaultPromptId: 'p-a' }
  const mode = { id: 'm', zuiti: { enabled: false, promptId: 'p-gone' } }
  const audit = __test.auditMode(mode, inv)
  assert.equal(audit.zuiti, 'p-gone')
  assert.equal(audit.total, 1)
  __test.pruneMode(mode, audit)
  assert.deepEqual(mode.zuiti, { enabled: false, promptId: 'p-a' }, 'falls back to global default and keeps enabled flag')
  assert.equal(__test.auditMode(mode, inv).total, 0)

  // 无 zuiti 配置 / 老 inv 无提示词清单：不计入 total
  assert.equal(__test.auditMode({ id: 'plain' }, inv).total, 0)
  assert.equal(__test.auditMode({ id: 'plain', zuiti: { promptId: 'whatever' } }, { scoped: true, tools: [], sections: [], skills: [], models: [] }).total, 0)
})

test('buildInstruction embeds prompt text and draft intent', () => {
  const root = join(tmpdir(), 'majia-zuiti-instr-unused')
  const feature = createZuitiFeature({
    ctx: { get: () => undefined },
    getStateFile: () => join(root, 'majia.json'),
    getLocale: () => 'zh',
  })
  const withDraft = feature.__test.buildInstruction({ text: 'PROMPT' }, '  看这里 ')
  assert.ok(withDraft.startsWith('PROMPT'))
  assert.ok(withDraft.includes('看这里'))
  const noDraft = feature.__test.buildInstruction({ text: 'PROMPT' }, '   ')
  assert.ok(noDraft.includes('（空'))
  feature.dispose()
})
