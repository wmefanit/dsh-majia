import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { apply, __test } from '../index.js'

const BUILTIN_KINDS = [
  'agent-instructions',
  'model-selection',
  'time-context',
  'plan-mode',
  'plan-review',
  'goal',
  'repeat-tool-reminder',
  'action-cards',
  'session-reference',
]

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
    async emit(name, payload) {
      for (const fn of hooks.get(name) ?? []) await fn(payload)
    },
  }
}

function makeFakeTools() {
  return {
    layers: { peek: () => undefined },
    guards: { chainLayers: () => [] },
    definitions() { return [] },
    register() { return () => {} },
    async resolve() { return { dispose() {}, view: () => new Map() } },
  }
}

async function setupHarness(state, opts = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'majia-dyn-msg-'))
  const stateFile = join(dir, 'majia.json')
  writeFileSync(stateFile, JSON.stringify(state))

  const globalDisp = makeDispatcher()
  const agents = (opts.agentIds ?? ['a1']).map(id => ({
    id,
    session: { header: { id, origin: 'user' } },
    ctx: makeDispatcher(),
  }))
  const agentMap = new Map(agents.map(a => [a.id, a]))
  let webHandler = null

  const ctx = {
    tools: makeFakeTools(),
    systemPrompt: { getSectionOrder: () => 0, section: () => () => {}, context: () => () => {} },
    webServer: { register: (h) => { webHandler = h; return () => {} } },
    logger: { warn: () => {} },
    get: (k) => k === 'agents' ? { list: () => agents } : undefined,
    on: (name, fn, o) => globalDisp.on(name, fn, o),
    effect: (fn) => { const stop = fn(); return typeof stop === 'function' ? stop : () => {} },
  }

  await apply(ctx, { stateFile, skillFreePath: false, ...(opts.config ?? {}) })
  for (const agent of agents) {
    await globalDisp.emit('agent/created', { agent })
  }

  const runPreStep = async (agentId, decision, step) => {
    const agent = agentMap.get(agentId)
    const payload = step === undefined ? { agent } : { agent, step }
    return agent.ctx.waterfall('agent/pre-step', payload, async () => decision)
  }

  return {
    dir,
    stateFile,
    agents,
    agentMap,
    webHandler,
    runPreStep,
    cleanup: () => rmSync(dir, { recursive: true, force: true }),
  }
}

const msg = (kind, text, extra = {}) => ({
  role: 'user',
  source: { kind, ...extra },
  content: [{ type: 'text', text }],
})

test('1. pre-step passthrough when agent has no majia assigned', async () => {
  const h = await setupHarness({
    default: '',
    active: { a1: '' },
    modes: [{
      id: 'm1',
      messages: {
        overrides: { goal: { mode: 'replace', text: 'SHOULD_NOT_APPLY' } },
        custom: [{ id: 'c1', text: 'custom' }],
      },
    }],
  })
  try {
    const orig = { kind: 'enter', messages: [msg('goal', 'orig goal')] }
    const out = await h.runPreStep('a1', orig)
    assert.deepEqual(out, orig)
  } finally {
    h.cleanup()
  }
})

test('2. pre-step passthrough when decision.kind is reject', async () => {
  const h = await setupHarness({
    default: 'm1',
    active: { a1: 'm1' },
    modes: [{
      id: 'm1',
      messages: {
        overrides: { goal: { mode: 'replace', text: 'X' } },
        custom: [{ id: 'c1', text: 'custom' }],
      },
    }],
  })
  try {
    const orig = { kind: 'reject', messages: [msg('goal', 'orig goal')] }
    const out = await h.runPreStep('a1', orig)
    assert.deepEqual(out, orig)
  } finally {
    h.cleanup()
  }
})

test('3. pre-step passthrough when decision.messages is not an array', async () => {
  const h = await setupHarness({
    default: 'm1',
    active: { a1: 'm1' },
    modes: [{
      id: 'm1',
      messages: { custom: [{ id: 'c1', text: 'custom' }] },
    }],
  })
  try {
    const origNull = { kind: 'enter', messages: null }
    const origUndef = { kind: 'enter' }
    assert.deepEqual(await h.runPreStep('a1', origNull), origNull)
    assert.deepEqual(await h.runPreStep('a1', origUndef), origUndef)
  } finally {
    h.cleanup()
  }
})

test('4. drop takes precedence over overrides and does not resurrect dropped messages', async () => {
  const h = await setupHarness({
    default: 'm1',
    active: { a1: 'm1' },
    modes: [{
      id: 'm1',
      messages: {
        drop: ['model-selection'],
        overrides: {
          'model-selection': { mode: 'replace', text: 'should stay dropped' },
          goal: { mode: 'replace', text: 'updated goal' },
        },
      },
    }],
  })
  try {
    const out = await h.runPreStep('a1', {
      kind: 'enter',
      messages: [msg('model-selection', 'old model'), msg('goal', 'old goal')],
    })
    assert.equal(out.messages.length, 1)
    assert.equal(out.messages[0].source.kind, 'goal')
    assert.equal(out.messages[0].content[0].text, 'updated goal')
  } finally {
    h.cleanup()
  }
})

test('5. override replace replaces text and allows empty string', async () => {
  const h = await setupHarness({
    default: 'm1',
    active: { a1: 'm1' },
    modes: [{
      id: 'm1',
      messages: {
        overrides: {
          goal: { mode: 'replace', text: 'NEW_GOAL' },
          'plan-mode': { mode: 'replace', text: '' },
        },
      },
    }],
  })
  try {
    const out = await h.runPreStep('a1', {
      kind: 'enter',
      messages: [msg('goal', 'OLD_GOAL'), msg('plan-mode', 'OLD_PLAN')],
    })
    assert.equal(out.messages[0].content[0].text, 'NEW_GOAL')
    assert.equal(out.messages[1].content[0].text, '')
  } finally {
    h.cleanup()
  }
})

test('6. override prepend and append work and empty text leaves message unchanged', async () => {
  const h = await setupHarness({
    default: 'm1',
    active: { a1: 'm1' },
    modes: [{
      id: 'm1',
      messages: {
        overrides: {
          goal: { mode: 'prepend', text: 'HEAD' },
          'plan-mode': { mode: 'append', text: 'TAIL' },
          'plan-review': { mode: 'prepend', text: '' },
          'action-cards': { mode: 'append', text: '' },
        },
      },
    }],
  })
  try {
    const out = await h.runPreStep('a1', {
      kind: 'enter',
      messages: [
        msg('goal', 'BODY'),
        msg('plan-mode', 'BODY'),
        msg('plan-review', 'KEEP_ME'),
        msg('action-cards', 'KEEP_ME_TOO'),
      ],
    })
    assert.equal(out.messages[0].content[0].text, 'HEAD\nBODY')
    assert.equal(out.messages[1].content[0].text, 'BODY\nTAIL')
    assert.equal(out.messages[2].content[0].text, 'KEEP_ME')
    assert.equal(out.messages[3].content[0].text, 'KEEP_ME_TOO')
  } finally {
    h.cleanup()
  }
})

test('7. override merges multiple text blocks with newline and preserves non-text block order', async () => {
  const h = await setupHarness({
    default: 'm1',
    active: { a1: 'm1' },
    modes: [{
      id: 'm1',
      messages: {
        overrides: {
          'agent-instructions': { mode: 'prepend', text: 'TOP' },
        },
      },
    }],
  })
  try {
    const img1 = { type: 'image', attachment: { attachmentId: 'img-1' } }
    const img2 = { type: 'image', attachment: { attachmentId: 'img-2' } }
    const out = await h.runPreStep('a1', {
      kind: 'enter',
      messages: [{
        role: 'user',
        source: { kind: 'agent-instructions' },
        content: [
          img1,
          { type: 'text', text: 'line1' },
          img2,
          { type: 'text', text: 'line2' },
        ],
      }],
    })
    assert.deepEqual(out.messages[0].content, [
      img1,
      { type: 'text', text: 'TOP\nline1\nline2' },
      img2,
    ])
  } finally {
    h.cleanup()
  }
})

test('8. override leaves message unchanged when content has no text blocks', async () => {
  const h = await setupHarness({
    default: 'm1',
    active: { a1: 'm1' },
    modes: [{
      id: 'm1',
      messages: {
        overrides: {
          'action-cards': { mode: 'replace', text: 'SHOULD_NOT_INSERT' },
        },
      },
    }],
  })
  try {
    const img = { type: 'image', attachment: { attachmentId: 'only-img' } }
    const out = await h.runPreStep('a1', {
      kind: 'enter',
      messages: [{ role: 'user', source: { kind: 'action-cards' }, content: [img] }],
    })
    assert.deepEqual(out.messages[0].content, [img])
  } finally {
    h.cleanup()
  }
})

test('9. custom injection appends enabled non-empty items with majia-custom source after drop and override', async () => {
  const h = await setupHarness({
    default: 'm1',
    active: { a1: 'm1' },
    modes: [{
      id: 'm1',
      messages: {
        drop: ['model-selection'],
        overrides: { goal: { mode: 'replace', text: 'G' } },
        custom: [
          { id: 'c1', text: 'hello default enabled' },
          { id: 'c2', text: 'hello explicit enabled', enabled: true, timing: 'every' },
        ],
      },
    }],
  })
  try {
    const out = await h.runPreStep('a1', {
      kind: 'enter',
      messages: [msg('model-selection', 'drop me'), msg('goal', 'old')],
    }, 1)
    assert.equal(out.messages.length, 3)
    assert.equal(out.messages[0].source.kind, 'goal')
    assert.equal(out.messages[0].content[0].text, 'G')
    assert.deepEqual(out.messages[1], {
      role: 'user',
      source: { kind: 'majia-custom', note: 'c1' },
      content: [{ type: 'text', text: 'hello default enabled' }],
    })
    assert.deepEqual(out.messages[2], {
      role: 'user',
      source: { kind: 'majia-custom', note: 'c2' },
      content: [{ type: 'text', text: 'hello explicit enabled' }],
    })
  } finally {
    h.cleanup()
  }
})

test('10. custom injection skips disabled and empty-text entries', async () => {
  const h = await setupHarness({
    default: 'm1',
    active: { a1: 'm1' },
    modes: [{
      id: 'm1',
      messages: {
        custom: [
          { id: 'off', text: 'disabled', enabled: false },
          { id: 'empty', text: '', enabled: true },
          { id: 'ok', text: 'active' },
        ],
      },
    }],
  })
  try {
    const out = await h.runPreStep('a1', { kind: 'enter', messages: [] }, 1)
    assert.deepEqual(out.messages.map(m => m.source.note), ['ok'])
  } finally {
    h.cleanup()
  }
})

test('11. custom timing every (default and explicit) injects on step 1, step 2, and omitted step', async () => {
  const h = await setupHarness({
    default: 'm1',
    active: { a1: 'm1' },
    modes: [{
      id: 'm1',
      messages: {
        custom: [
          { id: 'dflt', text: 'default every' },
          { id: 'expl', text: 'explicit every', timing: 'every' },
        ],
      },
    }],
  })
  try {
    const r1 = await h.runPreStep('a1', { kind: 'enter', messages: [] }, 1)
    const r2 = await h.runPreStep('a1', { kind: 'enter', messages: [] }, 2)
    const rU = await h.runPreStep('a1', { kind: 'enter', messages: [] })
    assert.deepEqual(r1.messages.map(m => m.source.note), ['dflt', 'expl'])
    assert.deepEqual(r2.messages.map(m => m.source.note), ['dflt', 'expl'])
    assert.deepEqual(rU.messages.map(m => m.source.note), ['dflt', 'expl'])
  } finally {
    h.cleanup()
  }
})

test('12. custom timing first injects only on step 1 or omitted step, skips step >= 2', async () => {
  const h = await setupHarness({
    default: 'm1',
    active: { a1: 'm1' },
    modes: [{
      id: 'm1',
      messages: {
        custom: [
          { id: 'once', text: 'only first', timing: 'first' },
        ],
      },
    }],
  })
  try {
    const r1 = await h.runPreStep('a1', { kind: 'enter', messages: [] }, 1)
    const rU = await h.runPreStep('a1', { kind: 'enter', messages: [] })
    const r2 = await h.runPreStep('a1', { kind: 'enter', messages: [] }, 2)
    const r5 = await h.runPreStep('a1', { kind: 'enter', messages: [] }, 5)
    assert.deepEqual(r1.messages.map(m => m.source.note), ['once'])
    assert.deepEqual(rU.messages.map(m => m.source.note), ['once'])
    assert.equal(r2.messages.length, 0)
    assert.equal(r5.messages.length, 0)
  } finally {
    h.cleanup()
  }
})

test('13. custom injection deduplicates when decision.messages already has same source.note', async () => {
  const h = await setupHarness({
    default: 'm1',
    active: { a1: 'm1' },
    modes: [{
      id: 'm1',
      messages: {
        custom: [
          { id: 'c1', text: 'first' },
          { id: 'c2', text: 'second' },
        ],
      },
    }],
  })
  try {
    const existing = {
      role: 'user',
      source: { kind: 'majia-custom', note: 'c1' },
      content: [{ type: 'text', text: 'already present' }],
    }
    const out = await h.runPreStep('a1', { kind: 'enter', messages: [existing] }, 1)
    assert.equal(out.messages.length, 2)
    assert.equal(out.messages[0].content[0].text, 'already present')
    assert.equal(out.messages[1].source.note, 'c2')
  } finally {
    h.cleanup()
  }
})

test('14. drop list does not affect majia-custom injection', async () => {
  const h = await setupHarness({
    default: 'm1',
    active: { a1: 'm1' },
    modes: [{
      id: 'm1',
      messages: {
        drop: ['majia-custom', 'model-selection'],
        custom: [{ id: 'c1', text: 'still injected' }],
      },
    }],
  })
  try {
    const out = await h.runPreStep('a1', {
      kind: 'enter',
      messages: [msg('model-selection', 'bye')],
    }, 1)
    assert.equal(out.messages.length, 1)
    assert.equal(out.messages[0].source.kind, 'majia-custom')
    assert.equal(out.messages[0].source.note, 'c1')
  } finally {
    h.cleanup()
  }
})

test('15. multi-majia isolation and runtime mode switch takes effect on next pre-step', async () => {
  const h = await setupHarness({
    default: 'm1',
    active: { a1: 'm1', a2: 'm2' },
    modes: [
      {
        id: 'm1',
        messages: {
          overrides: { goal: { mode: 'replace', text: 'M1_GOAL' } },
          custom: [{ id: 'm1-c', text: 'from m1' }],
        },
      },
      {
        id: 'm2',
        messages: {
          overrides: { goal: { mode: 'append', text: 'M2_TAIL' } },
          custom: [{ id: 'm2-c', text: 'from m2' }],
        },
      },
    ],
  }, { agentIds: ['a1', 'a2'] })
  try {
    const o1 = await h.runPreStep('a1', { kind: 'enter', messages: [msg('goal', 'G')] }, 1)
    const o2 = await h.runPreStep('a2', { kind: 'enter', messages: [msg('goal', 'G')] }, 1)
    assert.equal(o1.messages[0].content[0].text, 'M1_GOAL')
    assert.deepEqual(o1.messages.slice(1).map(m => m.source.note), ['m1-c'])
    assert.equal(o2.messages[0].content[0].text, 'G\nM2_TAIL')
    assert.deepEqual(o2.messages.slice(1).map(m => m.source.note), ['m2-c'])

    if (typeof h.webHandler === 'function') {
      const req = {
        method: 'POST',
        url: '/api/switch',
        headers: { 'content-type': 'application/json' },
        async *[Symbol.asyncIterator]() {
          yield Buffer.from(JSON.stringify({ sessionId: 'a1', mode: 'm2' }))
        },
      }
      let status = 0
      await h.webHandler(req, { writeHead: (s) => { status = s }, end: () => {} })
      if (status === 200) {
        const after = await h.runPreStep('a1', { kind: 'enter', messages: [msg('goal', 'G')] }, 1)
        assert.equal(after.messages[0].content[0].text, 'G\nM2_TAIL')
        assert.deepEqual(after.messages.slice(1).map(m => m.source.note), ['m2-c'])
      }
    }
  } finally {
    h.cleanup()
  }
})

test('16. legacy stateFile without messages or with only drop stays compatible', async () => {
  const h = await setupHarness({
    default: 'legacy-empty',
    active: { a1: 'legacy-empty', a2: 'legacy-drop' },
    modes: [
      { id: 'legacy-empty' },
      { id: 'legacy-drop', messages: { drop: ['time-context'] } },
    ],
  }, { agentIds: ['a1', 'a2'] })
  try {
    const r1 = await h.runPreStep('a1', { kind: 'enter', messages: [msg('time-context', 't')] })
    const r2 = await h.runPreStep('a2', { kind: 'enter', messages: [msg('time-context', 't'), msg('goal', 'g')] })
    assert.deepEqual(r1.messages.map(m => m.source.kind), ['time-context'])
    assert.deepEqual(r2.messages.map(m => m.source.kind), ['goal'])
  } finally {
    h.cleanup()
  }
})

test('17. validateModes accepts legacy formats and valid overrides/custom configs', () => {
  const { validateModes } = __test
  assert.doesNotThrow(() => validateModes([{ id: 'no-msg' }]))
  assert.doesNotThrow(() => validateModes([{ id: 'drop-only', messages: { drop: ['goal'] } }]))
  assert.doesNotThrow(() => validateModes([{
    id: 'full',
    messages: {
      drop: ['model-selection'],
      overrides: {
        goal: { mode: 'replace', text: '' },
        'plan-mode': { mode: 'prepend', text: 'head' },
        'time-context': { mode: 'append', text: 'tail' },
      },
      custom: [
        { id: 'c1', text: 'minimal' },
        { id: 'c2', text: '', enabled: false, timing: 'first' },
        { id: 'c3', text: 'every', enabled: true, timing: 'every' },
      ],
    },
  }]))
})

test('18. validateModes rejects invalid overrides shapes, modes, and non-string text', () => {
  const { validateModes } = __test
  assert.throws(() => validateModes([{ id: 'm', messages: { overrides: [] } }]))
  assert.throws(() => validateModes([{ id: 'm', messages: { overrides: 'bad' } }]))
  assert.throws(() => validateModes([{ id: 'm', messages: { overrides: null } }]))
  assert.throws(() => validateModes([{ id: 'm', messages: { overrides: { goal: { mode: 'insert', text: 'x' } } } }]))
  assert.throws(() => validateModes([{ id: 'm', messages: { overrides: { goal: { mode: 'replace', text: 123 } } } }]))
  assert.throws(() => validateModes([{ id: 'm', messages: { overrides: { goal: null } } }]))
})

test('19. validateModes rejects invalid custom array, entries, ids, text, enabled, and timing', () => {
  const { validateModes } = __test
  assert.throws(() => validateModes([{ id: 'm', messages: { custom: {} } }]))
  assert.throws(() => validateModes([{ id: 'm', messages: { custom: 'bad' } }]))
  assert.throws(() => validateModes([{ id: 'm', messages: { custom: [null] } }]))
  assert.throws(() => validateModes([{ id: 'm', messages: { custom: ['str'] } }]))
  assert.throws(() => validateModes([{ id: 'm', messages: { custom: [{ text: 'no id' }] } }]))
  assert.throws(() => validateModes([{ id: 'm', messages: { custom: [{ id: '', text: 'empty id' }] } }]))
  assert.throws(() => validateModes([{ id: 'm', messages: { custom: [{ id: 'dup', text: '1' }, { id: 'dup', text: '2' }] } }]))
  assert.throws(() => validateModes([{ id: 'm', messages: { custom: [{ id: 'c1', text: 42 }] } }]))
  assert.throws(() => validateModes([{ id: 'm', messages: { custom: [{ id: 'c1', text: 'x', enabled: 'true' }] } }]))
  assert.throws(() => validateModes([{ id: 'm', messages: { custom: [{ id: 'c1', text: 'x', timing: 'once' }] } }]))
})

test('20. auditMode flags unknown messageKinds in staleMessageOverrides and pruneMode preserves custom', () => {
  const { auditMode, pruneMode } = __test
  const overrides = {}
  for (const k of BUILTIN_KINDS) overrides[k] = { mode: 'append', text: 'ok' }
  overrides['ext-custom-kind'] = { mode: 'replace', text: 'from inv' }
  overrides['ghost-kind'] = { mode: 'replace', text: 'stale' }

  const mode = {
    id: 'm1',
    messages: {
      overrides,
      custom: [{ id: 'keep-me', text: 'never pruned', enabled: true, timing: 'every' }],
    },
  }
  const inv = {
    scoped: true,
    tools: [],
    sections: [],
    skills: [],
    messageKinds: ['ext-custom-kind'],
    models: [],
  }

  const audit = auditMode(mode, inv)
  assert.deepEqual(audit.staleMessageOverrides, ['ghost-kind'])
  assert.equal(audit.total, 1)

  pruneMode(mode, audit)
  assert.equal(mode.messages.overrides['ghost-kind'], undefined)
  assert.ok(mode.messages.overrides['ext-custom-kind'])
  for (const k of BUILTIN_KINDS) {
    assert.ok(mode.messages.overrides[k], `built-in kind ${k} must be kept`)
  }
  assert.deepEqual(mode.messages.custom, [{ id: 'keep-me', text: 'never pruned', enabled: true, timing: 'every' }])
  assert.equal(auditMode(mode, inv).total, 0)
})

test('21. auditMode with scoped=false skips staleMessageOverrides check', () => {
  const { auditMode } = __test
  const mode = {
    id: 'm1',
    messages: {
      overrides: { 'ghost-kind': { mode: 'replace', text: 'stale' } },
      custom: [{ id: 'c1', text: 'keep' }],
    },
  }
  const audit = auditMode(mode, { scoped: false, tools: [], sections: [], skills: [], messageKinds: [], models: [] })
  assert.equal(audit.total, 0)
})
