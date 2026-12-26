import test from 'node:test'
import assert from 'node:assert/strict'
import {
  CONTEXT_NAME,
  buildCorrectionText,
  createToolJsonRepair,
  errorSnippet,
  parseInvalidToolArguments,
} from '../tool-json-repair.js'

const BAD_ARGS = '{"action": "call", "name": "x", "args": {"body": "abc`def" ghi"}}'
let jsonErr = ''
try { JSON.parse(BAD_ARGS) } catch (error) { jsonErr = error.message }
const FAILURE = {
  code: 'INVALID_TOOL_ARGUMENTS',
  message: `Tool call "capability": ${jsonErr}\n\nReceived arguments:\n${BAD_ARGS}`,
}

function makeDispatcher() {
  const hooks = new Map()
  return {
    on(name, fn, opts) {
      const list = hooks.get(name) ?? []
      if (opts?.prepend) list.unshift(fn)
      else list.push(fn)
      hooks.set(name, list)
      return () => {
        const cur = hooks.get(name) ?? []
        const i = cur.indexOf(fn)
        if (i >= 0) cur.splice(i, 1)
      }
    },
    async waterfall(name, ...args) {
      const base = args.pop()
      const list = [...(hooks.get(name) ?? [])]
      const step = (i) => i < list.length ? list[i](...args, () => step(i + 1)) : base()
      return step(0)
    },
    async emit(name, ...args) {
      for (const fn of [...(hooks.get(name) ?? [])]) await fn(...args)
    },
    count(name) { return (hooks.get(name) ?? []).length },
  }
}

function makeCtx() {
  const disp = makeDispatcher()
  const contexts = []
  const ctx = {
    on: (name, fn, opts) => disp.on(name, fn, opts),
    systemPrompt: {
      context(entry) {
        contexts.push(entry)
        return () => {
          const i = contexts.indexOf(entry)
          if (i >= 0) contexts.splice(i, 1)
        }
      },
    },
  }
  const providerText = (agent) => {
    const entry = contexts.find(c => c.name === CONTEXT_NAME)
    return entry ? entry.text({ agent }) : ''
  }
  return { ctx, disp, contexts, providerText }
}

function makeAgent(id = 'agent-1') {
  return { id, ctx: makeDispatcher() }
}

function payloadOf(agent, failure = FAILURE, signal = new AbortController().signal) {
  return { agent, turn: 1, step: 1, provider: 'mock', failure, signal }
}

test('parseInvalidToolArguments extracts tool, reason, position and received arguments', () => {
  const info = parseInvalidToolArguments(FAILURE.message)
  assert.equal(info.toolName, 'capability')
  assert.equal(info.reason, jsonErr)
  assert.equal(info.position, Number(/at position (\d+)/.exec(jsonErr)[1]))
  assert.equal(info.received, BAD_ARGS)
  assert.equal(parseInvalidToolArguments(''), null)
  assert.equal(parseInvalidToolArguments('plain error without tool call'), null)
  assert.equal(parseInvalidToolArguments(undefined), null)
})

test('errorSnippet marks the error position and truncates long input', () => {
  const snippet = errorSnippet(BAD_ARGS, 59)
  assert.match(snippet, /⟦/)
  assert.match(snippet, /⟧/)
  assert.ok(snippet.includes('ghi'))
  const long = 'x'.repeat(5000) + 'BAD' + 'y'.repeat(5000)
  const clipped = errorSnippet(long, 5000)
  assert.ok(clipped.startsWith('…'))
  assert.ok(clipped.endsWith('…'))
  assert.ok(clipped.length < 400)
  assert.ok(errorSnippet('', 0) === '')
})

test('buildCorrectionText includes tool, JSON error, snippet and attempt count', () => {
  const info = parseInvalidToolArguments(FAILURE.message)
  const text = buildCorrectionText(info, 1, 2)
  assert.match(text, /Tool: "capability"/)
  assert.match(text, /repair attempt 1\/2/)
  assert.match(text, /JSON error:/)
  assert.match(text, /⟦/)
  assert.match(text, /valid JSON object/)
})

test('first INVALID_TOOL_ARGUMENTS is repaired with runtime-context text and a retry action', async () => {
  const { ctx, disp, providerText } = makeCtx()
  const repair = createToolJsonRepair(ctx, { toolJsonRepair: { delayMs: 0 } })
  const agent = makeAgent()
  await disp.emit('agent/created', { agent })
  let nextCalled = 0
  const action = await disp.waterfall('agent/request-error', payloadOf(agent), async () => {
    nextCalled += 1
    return undefined
  })
  assert.deepEqual(action, { kind: 'retry' })
  assert.equal(nextCalled, 0)
  const text = providerText(agent)
  assert.match(text, /capability/)
  assert.match(text, /repair attempt 1\/2/)
  assert.match(text, /⟦/)
  assert.equal(providerText(makeAgent('other')), '')
  repair.dispose()
})

test('repair stops after maxRetries without delegating to the blind retry layer', async () => {
  const { ctx, disp, providerText } = makeCtx()
  const repair = createToolJsonRepair(ctx, { toolJsonRepair: { delayMs: 0 } })
  const agent = makeAgent()
  await disp.emit('agent/created', { agent })
  let nextCalled = 0
  const base = async () => { nextCalled += 1; return undefined }
  const first = await disp.waterfall('agent/request-error', payloadOf(agent), base)
  const second = await disp.waterfall('agent/request-error', payloadOf(agent), base)
  assert.deepEqual(first, { kind: 'retry' })
  assert.deepEqual(second, { kind: 'retry' })
  assert.match(providerText(agent), /repair attempt 2\/2/)
  const third = await disp.waterfall('agent/request-error', payloadOf(agent), base)
  assert.equal(third, undefined)
  assert.equal(nextCalled, 0)
  assert.equal(providerText(agent), '')
  repair.dispose()
})

test('maxRetries is configurable', async () => {
  const { ctx, disp, providerText } = makeCtx()
  const repair = createToolJsonRepair(ctx, { toolJsonRepair: { maxRetries: 1, delayMs: 0 } })
  const agent = makeAgent()
  const base = async () => undefined
  assert.deepEqual(await disp.waterfall('agent/request-error', payloadOf(agent), base), { kind: 'retry' })
  assert.equal(await disp.waterfall('agent/request-error', payloadOf(agent), base), undefined)
  assert.equal(providerText(agent), '')
  repair.dispose()
})

test('assistant/message clears the correction context immediately', async () => {
  const { ctx, disp, providerText } = makeCtx()
  const repair = createToolJsonRepair(ctx, { toolJsonRepair: { delayMs: 0 } })
  const agent = makeAgent()
  await disp.emit('agent/created', { agent })
  await disp.waterfall('agent/request-error', payloadOf(agent), async () => undefined)
  assert.notEqual(providerText(agent), '')
  await agent.ctx.emit('session/event', { id: 's1' }, { type: 'assistant/message' })
  assert.equal(providerText(agent), '')
  repair.dispose()
})

test('pre-step clears the correction context for the next step', async () => {
  const { ctx, disp, providerText } = makeCtx()
  const repair = createToolJsonRepair(ctx, { toolJsonRepair: { delayMs: 0 } })
  const agent = makeAgent()
  await disp.waterfall('agent/request-error', payloadOf(agent), async () => undefined)
  assert.notEqual(providerText(agent), '')
  const decision = await disp.waterfall('agent/pre-step', { agent }, async () => ({ kind: 'enter', messages: [] }))
  assert.deepEqual(decision, { kind: 'enter', messages: [] })
  assert.equal(providerText(agent), '')
  repair.dispose()
})

test('other failures clear stale repair state and delegate to next', async () => {
  const { ctx, disp, providerText } = makeCtx()
  const repair = createToolJsonRepair(ctx, { toolJsonRepair: { delayMs: 0 } })
  const agent = makeAgent()
  await disp.waterfall('agent/request-error', payloadOf(agent), async () => undefined)
  assert.notEqual(providerText(agent), '')
  let nextCalled = 0
  const result = await disp.waterfall('agent/request-error', payloadOf(agent, { code: 'SERVER', message: 'boom' }), async () => {
    nextCalled += 1
    return 'NEXT'
  })
  assert.equal(result, 'NEXT')
  assert.equal(nextCalled, 1)
  assert.equal(providerText(agent), '')
  repair.dispose()
})

test('malformed failure message falls back to next', async () => {
  const { ctx, disp } = makeCtx()
  const repair = createToolJsonRepair(ctx, { toolJsonRepair: { delayMs: 0 } })
  const agent = makeAgent()
  let nextCalled = 0
  const result = await disp.waterfall(
    'agent/request-error',
    payloadOf(agent, { code: 'INVALID_TOOL_ARGUMENTS', message: 'not the expected shape' }),
    async () => { nextCalled += 1; return 'NEXT' },
  )
  assert.equal(result, 'NEXT')
  assert.equal(nextCalled, 1)
  repair.dispose()
})

test('aborted signal stops the repair without retrying or keeping context', async () => {
  const { ctx, disp, providerText } = makeCtx()
  const repair = createToolJsonRepair(ctx, { toolJsonRepair: { delayMs: 0 } })
  const agent = makeAgent()
  const controller = new AbortController()
  controller.abort()
  let nextCalled = 0
  const action = await disp.waterfall('agent/request-error', payloadOf(agent, FAILURE, controller.signal), async () => {
    nextCalled += 1
    return undefined
  })
  assert.equal(action, undefined)
  assert.equal(nextCalled, 0)
  assert.equal(providerText(agent), '')
  repair.dispose()
})

test('enabled:false registers nothing and delegates every failure', async () => {
  const { ctx, disp, contexts } = makeCtx()
  const repair = createToolJsonRepair(ctx, { toolJsonRepair: { enabled: false } })
  assert.equal(contexts.length, 0)
  let nextCalled = 0
  const result = await disp.waterfall('agent/request-error', payloadOf(makeAgent()), async () => {
    nextCalled += 1
    return 'NEXT'
  })
  assert.equal(result, 'NEXT')
  assert.equal(nextCalled, 1)
  repair.dispose()
})

test('dispose removes listeners and the context provider', async () => {
  const { ctx, disp, contexts } = makeCtx()
  const repair = createToolJsonRepair(ctx, { toolJsonRepair: { delayMs: 0 } })
  const agent = makeAgent()
  await disp.emit('agent/created', { agent })
  assert.equal(contexts.length, 1)
  assert.equal(disp.count('agent/request-error'), 1)
  repair.dispose()
  assert.equal(contexts.length, 0)
  assert.equal(disp.count('agent/request-error'), 0)
  let nextCalled = 0
  const result = await disp.waterfall('agent/request-error', payloadOf(agent), async () => {
    nextCalled += 1
    return 'NEXT'
  })
  assert.equal(result, 'NEXT')
  assert.equal(nextCalled, 1)
})
