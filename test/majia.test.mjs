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

test('capability carries non-text blocks (image/file) through to the model and render', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'majia-cap-'))
  try {
    const stateFile = makeStateFile(dir)
    const globalDisp = makeDispatcher()
    const agent = { id: 'cap-1', session: { header: { id: 'cap-1', origin: 'user' } }, ctx: makeDispatcher() }
    const defs = [
      { name: 'bash', description: 'bash', parameters: {} },
      { name: 'capability', description: 'cap', parameters: {} },
      { name: 'read_image', description: 'read_image', parameters: {} },
      { name: 'office_render', description: 'office_render', parameters: {} },
      { name: 'grep', description: 'grep', parameters: {} },
    ]
    const registered = new Map()
    let execResults = []
    const tools = {
      layers: { chainLayers: () => [{ restrictions: { isEmpty: () => true } }] },
      guards: { chainLayers: () => [{ guards: { isEmpty: () => true } }] },
      definitions: () => defs,
      register: (def) => { registered.set(def.name, def); return () => registered.delete(def.name) },
      resolve: async () => ({ dispose() {}, view: () => new Map(defs.map(d => [d.name, d])) }),
      execute: async () => ({ results: execResults }),
    }
    const ctx = {
      tools,
      systemPrompt: { getSectionOrder: () => 0, section: () => () => {}, context: () => () => {} },
      webServer: { register: () => () => {} },
      get: (k) => k === 'agents' ? { list: () => [agent] } : undefined,
      on: (name, fn, opts) => globalDisp.on(name, fn, opts),
      effect: () => () => {},
    }

    await apply(ctx, { stateFile, skillFreePath: false })
    const capability = registered.get('capability')
    assert.ok(capability, 'capability must be registered')

    const img = { type: 'image', attachment: { attachmentId: 'attachment-1', mediaType: 'image/png', width: 1382, height: 908, bytes: 24000 } }

    // single call: image block survives next to the text summary
    execResults = [{ result: { content: [{ type: 'text', text: 'Read /tmp/a.png' }, img] } }]
    const single = await capability.execute({ action: 'call', name: 'read_image', args: { file_path: '/tmp/a.png' } }, { agent })
    assert.equal(single.text, 'Read /tmp/a.png')
    assert.deepEqual(capability.output.render({}, single), [
      { type: 'text', text: 'Read /tmp/a.png' },
      { type: 'image', attachment: img.attachment },
    ])

    // batch: each sub-call keeps its own blocks, in order
    const img2 = { type: 'image', attachment: { attachmentId: 'attachment-2', mediaType: 'image/png', width: 800, height: 600, bytes: 9000 } }
    execResults = [
      { result: { content: [{ type: 'text', text: 'Rendered 1 page' }, img2] } },
      { result: { content: [{ type: 'text', text: 'match.txt:1:hit' }] } },
    ]
    const batch = await capability.execute({
      action: 'call',
      calls: [{ name: 'office_render', args: { path: 'a.pdf' } }, { name: 'grep', args: { pattern: 'hit' } }],
    }, { agent })
    assert.deepEqual(capability.output.render({}, batch), [
      { type: 'text', text: '## office_render\nRendered 1 page' },
      { type: 'image', attachment: img2.attachment },
      { type: 'text', text: '## grep\nmatch.txt:1:hit' },
    ])

    // unknown block types degrade to text instead of reaching the UI raw
    execResults = [{ result: { content: [{ type: 'text', text: 'x' }, { type: 'weird', payload: 1 }] } }]
    const weird = await capability.execute({ action: 'call', name: 'grep', args: { pattern: 'x' } }, { agent })
    assert.deepEqual(capability.output.render({}, weird), [
      { type: 'text', text: 'x' },
      { type: 'text', text: '{"type":"weird","payload":1}' },
    ])

    // pure text stays plain: no content array, identical render output
    execResults = [{ result: { content: [{ type: 'text', text: 'only text' }] } }]
    const plain = await capability.execute({ action: 'call', name: 'grep', args: { pattern: 'x' } }, { agent })
    assert.equal(plain.content, undefined)
    assert.deepEqual(capability.output.render({}, plain), [{ type: 'text', text: 'only text' }])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('alpha.4 getAll path filters non-resident tools, keeps preset/unscoped views, and powers health/effective/dsh-presets', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'majia-test-'))
  try {
    const stateFile = join(dir, 'majia.json')
    writeFileSync(stateFile, JSON.stringify({
      default: 'lean',
      active: {},
      modes: [{
        id: 'lean',
        name: 'Lean',
        tools: { default: 'outline', tiers: { read: 'resident', bash: 'hidden' } },
      }],
    }))

    const defs = [
      { name: 'read', description: 'read file', parameters: { type: 'object', properties: {} } },
      { name: 'grep', description: 'grep text', parameters: { type: 'object', properties: {} } },
      { name: 'bash', description: 'run bash', parameters: { type: 'object', properties: {} } },
    ]
    const agent = { id: 'sess-alpha4', session: { header: { origin: 'user' } } }
    let webHandler = null
    const tools = {
      register: (def) => { defs.push(def); return () => {} },
      getAll: (scope) => (scope === undefined || scope === agent || scope?.preset) ? defs : [],
      execute: async () => ({ results: [] }),
    }
    const ctx = {
      tools,
      systemPrompt: { getSectionOrder: () => 0, section: () => () => {}, context: () => () => {}, assemble: async () => ({ sections: [] }) },
      webServer: { register: (route) => { webHandler = route.handler; return () => {} } },
      get: (k) => {
        if (k === 'agents') return { list: () => [agent] }
        if (k === 'agentPresets') return {
          list: async () => [{ id: 'standard', name: 'Standard' }],
          acquireScope: async () => ({ key: { preset: 'standard' }, [Symbol.asyncDispose]: async () => {} }),
        }
        return undefined
      },
      on: () => () => {},
      effect: (fn) => fn() || (() => {}),
    }

    await apply(ctx, { stateFile, skillFreePath: false })

    const callApi = async (path) => {
      let status = 0
      let body = ''
      await webHandler({ method: 'GET', url: path }, {
        writeHead: (s) => { status = s },
        end: (chunk) => { body = chunk },
      })
      return { status, json: JSON.parse(body) }
    }

    // health awaits `ready` (loadState)
    const health = await callApi('/majia/api/health')
    assert.equal(health.status, 200)
    assert.equal(health.json.filterMethod, 'getAll')
    assert.equal(health.json.patchInstalled, true)

    // getAll(agent) filters to resident + ENTRY_TOOLS
    assert.deepEqual(tools.getAll(agent).map(d => d.name).sort(), ['capability', 'read'])
    // unscoped getAll() is untouched
    assert.deepEqual(tools.getAll().map(d => d.name).sort(), ['bash', 'capability', 'grep', 'read', 'switch_mode'])

    const eff = await callApi('/majia/api/effective?session=sess-alpha4')
    assert.equal(eff.status, 200)
    assert.deepEqual(eff.json.tools, ['capability', 'read'])

    const presets = await callApi('/majia/api/dsh-presets')
    assert.equal(presets.status, 200)
    assert.deepEqual(presets.json.presets[0].tools, ['bash', 'capability', 'grep', 'read', 'switch_mode'])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('capability forwards unique call ids across invocations so idempotent tools do not collide', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'majia-test-'))
  try {
    const stateFile = join(dir, 'majia.json')
    writeFileSync(stateFile, JSON.stringify({
      default: 'lean',
      active: {},
      modes: [{ id: 'lean', name: 'Lean', tools: { default: 'outline', tiers: {} } }],
    }))

    const seenIds = []
    const defs = [
      { name: 'timeline_tasks', description: 'patch tasks', parameters: { type: 'object', properties: {} } },
    ]
    const agent = { id: 'sess-callid', session: { header: { origin: 'user' } } }
    const tools = {
      register: (def) => { defs.push(def); return () => {} },
      getAll: () => defs,
      execute: async ({ calls }) => {
        for (const c of calls) seenIds.push(c.id)
        return { results: calls.map(() => ({ isError: false, result: { content: [{ type: 'text', text: 'ok' }] } })) }
      },
    }
    const ctx = {
      tools,
      systemPrompt: { getSectionOrder: () => 0, section: () => () => {}, context: () => () => {}, assemble: async () => ({ sections: [] }) },
      webServer: { register: () => () => {} },
      get: (k) => k === 'agents' ? { list: () => [agent] } : undefined,
      on: () => () => {},
      effect: (fn) => fn() || (() => {}),
    }

    await apply(ctx, { stateFile, skillFreePath: false })
    const cap = defs.find(d => d.name === 'capability')
    await cap.execute({ action: 'call', name: 'timeline_tasks', args: { step: 1 } }, { agent, callId: 'call_1' })
    await cap.execute({ action: 'call', name: 'timeline_tasks', args: { step: 2 } }, { agent, callId: 'call_2' })
    await cap.execute({ action: 'call', name: 'timeline_tasks', args: { step: 3 } }, { agent })
    await cap.execute({ action: 'call', name: 'timeline_tasks', args: { step: 4 } }, { agent })

    assert.equal(seenIds.length, 4)
    assert.equal(new Set(seenIds).size, 4)
    assert.equal(seenIds[0], 'call_1:timeline_tasks:0')
    assert.equal(seenIds[1], 'call_2:timeline_tasks:0')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
