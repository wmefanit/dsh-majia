import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { apply } from '../index.js'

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
    async waterfall(name, payload, base) {
      const list = [...(hooks.get(name) ?? [])]
      const step = (i) => i < list.length ? list[i](payload, () => step(i + 1)) : base()
      return step(0)
    },
    async emit(name, payload) {
      for (const fn of hooks.get(name) ?? []) await fn(payload)
    },
  }
}

function makeStateFile(dir) {
  const file = join(dir, 'majia.json')
  writeFileSync(file, JSON.stringify({
    default: 'omni-ptc',
    active: {
      'parent-ro': 'readonly-review',
      'parent-off': '',
      'sub-override': 'lean-dev',
    },
    modes: [
      {
        id: 'omni-ptc',
        tools: { default: 'hidden', only: ['bash', 'capability'] },
        messages: { drop: ['model-selection'] },
        skills: { catalog: 'off', allow: [] },
      },
      {
        id: 'readonly-review',
        tools: { default: 'hidden', only: ['read', 'capability'] },
        messages: { drop: [] },
        skills: { catalog: 'all', allow: [] },
      },
      {
        id: 'lean-dev',
        tools: { default: 'resident', only: [] },
        messages: { drop: [] },
        skills: { catalog: 'all', allow: [] },
      },
    ],
  }))
  return file
}

function makeFakeTools(agents) {
  const emptyLayer = () => ({ restrictions: { isEmpty: () => true } })
  const emptyGuard = () => ({ guards: { isEmpty: () => true } })
  const allDefs = [
    { name: 'bash', description: 'bash', parameters: {} },
    { name: 'read', description: 'read', parameters: {} },
    { name: 'edit', description: 'edit', parameters: {} },
    { name: 'capability', description: 'cap', parameters: {} },
  ]
  return {
    _toolLayers: new Map(),
    _guardLayers: new Map(),
    layers: {
      chainLayers(agent) { return this._parent._toolLayers.has(agent.id) ? this._parent._toolLayers.get(agent.id) : [emptyLayer()] },
    },
    guards: {
      chainLayers(agent) { return this._parent._guardLayers.get(agent.id) ?? [emptyGuard()] },
    },
    init() { this.layers._parent = this; this.guards._parent = this; return this },
    definitions() { return allDefs },
    register() { return () => {} },
    async resolve({ agent }) {
      const map = new Map(allDefs.map(d => [d.name, d]))
      return { dispose() {}, view: () => new Map(map) }
    },
  }.init()
}

test('subagent inherits parent majia, respects explicit override/off, and skips externally narrowed subagents', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'majia-test-'))
  try {
    const stateFile = makeStateFile(dir)
    const globalDisp = makeDispatcher()
    const agents = [
      { id: 'parent-ro', session: { header: { id: 'parent-ro', origin: 'user' } }, ctx: makeDispatcher() },
      { id: 'parent-off', session: { header: { id: 'parent-off', origin: 'user' } }, ctx: makeDispatcher() },
      { id: 'sub-inherit', session: { header: { id: 'sub-inherit', origin: 'subagent', parentSession: 'parent-ro' } }, ctx: makeDispatcher() },
      { id: 'sub-grandchild', session: { header: { id: 'sub-grandchild', origin: 'subagent', parentSession: 'sub-inherit' } }, ctx: makeDispatcher() },
      { id: 'sub-off', session: { header: { id: 'sub-off', origin: 'subagent', parentSession: 'parent-off' } }, ctx: makeDispatcher() },
      { id: 'sub-override', session: { header: { id: 'sub-override', origin: 'subagent', parentSession: 'parent-ro' } }, ctx: makeDispatcher() },
      { id: 'sub-orphan', session: { header: { id: 'sub-orphan', origin: 'subagent', parentSession: 'gone-parent' } }, ctx: makeDispatcher() },
      { id: 'sub-narrowed-restrict', session: { header: { id: 'sub-narrowed-restrict', origin: 'subagent', parentSession: 'parent-ro' } }, ctx: makeDispatcher() },
      { id: 'sub-narrowed-guard', session: { header: { id: 'sub-narrowed-guard', origin: 'subagent', parentSession: 'parent-ro' } }, ctx: makeDispatcher() },
      { id: 'normal-with-guard', session: { header: { id: 'normal-with-guard', origin: 'user' } }, ctx: makeDispatcher() },
    ]
    const tools = makeFakeTools(agents)
    tools._toolLayers.set('sub-narrowed-restrict', [{ restrictions: { isEmpty: () => false } }])
    tools._guardLayers.set('sub-narrowed-guard', [{ guards: { isEmpty: () => false } }])
    tools._guardLayers.set('normal-with-guard', [{ guards: { isEmpty: () => false } }])

    const warnings = []
    const ctx = {
      tools,
      systemPrompt: { getSectionOrder: () => 0, section: () => () => {}, context: () => () => {} },
      webServer: { register: () => () => {} },
      logger: { warn: (m) => warnings.push(m) },
      get: (k) => k === 'agents' ? { list: () => agents } : undefined,
      on: (name, fn, opts) => globalDisp.on(name, fn, opts),
      effect: () => () => {},
    }

    await apply(ctx, { stateFile, skillFreePath: false })
    await globalDisp.emit('agent/created', { agent: agents[0] })

    const resolvedNames = async (id) => {
      const agent = agents.find(a => a.id === id)
      const set = await ctx.tools.resolve({ agent })
      return [...set.view(agent).keys()].sort()
    }

    assert.deepEqual(await resolvedNames('sub-inherit'), ['capability', 'read'])
    assert.deepEqual(await resolvedNames('sub-grandchild'), ['capability', 'read'])
    assert.deepEqual(await resolvedNames('sub-off'), ['bash', 'capability', 'edit', 'read'])
    assert.deepEqual(await resolvedNames('sub-override'), ['bash', 'capability', 'edit', 'read'])
    assert.deepEqual(await resolvedNames('sub-orphan'), ['bash', 'capability'])
    assert.deepEqual(await resolvedNames('sub-narrowed-restrict'), ['bash', 'capability', 'edit', 'read'])
    // Built-in guards (e.g. dsh-subagent structured_output) do NOT disable majia filtering
    assert.deepEqual(await resolvedNames('sub-narrowed-guard'), ['capability', 'read'])
    assert.deepEqual(await resolvedNames('normal-with-guard'), ['bash', 'capability'])

    // Corrupt internal shape falls back conservatively and warns once
    tools._toolLayers.set('sub-narrowed-restrict', null)
    assert.deepEqual(await resolvedNames('sub-narrowed-restrict'), ['capability', 'read'])
    assert.equal(warnings.length, 1)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('agent-scoped pre-step filter drops model-selection and skill-catalog appended by agentCtx', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'majia-msg-'))
  try {
    const stateFile = makeStateFile(dir)
    const globalDisp = makeDispatcher()
    const agentCtx = makeDispatcher()
    const agent = { id: 's1', session: { header: { id: 's1', origin: 'user' } }, ctx: agentCtx }
    const tools = makeFakeTools([agent])
    const ctx = {
      tools,
      systemPrompt: { getSectionOrder: () => 0, section: () => () => {}, context: () => () => {} },
      webServer: { register: () => () => {} },
      get: (k) => k === 'agents' ? { list: () => [agent] } : undefined,
      on: (name, fn, opts) => globalDisp.on(name, fn, opts),
      effect: () => () => {},
    }

    await apply(ctx, { stateFile, skillFreePath: false })

    // Simulate dsh-agent's installModelSelection registering with prepend BEFORE agent/created
    agentCtx.on('agent/pre-step', async (_p, next) => {
      const d = await next()
      return {
        ...d,
        messages: [
          ...d.messages,
          { role: 'user', source: { kind: 'model-selection' }, content: [{ type: 'text', text: '[model changed]' }] },
          { role: 'user', source: { kind: 'skill-catalog' }, content: [{ type: 'text', text: '<available_skills>...</available_skills>' }] },
        ],
      }
    }, { prepend: true })

    await globalDisp.emit('agent/created', { agent })

    const decision = await agentCtx.waterfall('agent/pre-step', { agent }, async () => ({
      kind: 'enter',
      messages: [{ role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: 'hi' }] }],
    }))

    assert.deepEqual(decision.messages.map(m => m.source.kind), ['user'])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
