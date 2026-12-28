import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { apply, __test } from '../index.js'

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

function makeFakeTools() {
  const toolLayers = new Map()
  const guardLayers = new Map()
  const allDefs = [
    { name: 'bash', description: 'bash', parameters: {} },
    { name: 'read', description: 'read', parameters: {} },
    { name: 'edit', description: 'edit', parameters: {} },
    { name: 'capability', description: 'cap', parameters: {} },
  ]
  return {
    _toolLayers: toolLayers,
    _guardLayers: guardLayers,
    layers: { peek: agent => toolLayers.get(agent.id) },
    guards: { chainLayers: agent => guardLayers.get(agent.id) ?? [] },
    definitions() { return allDefs },
    register() { return () => {} },
    async resolve({ agent }) {
      const restrictions = toolLayers.get(agent.id)?.restrictions ?? []
      const admitted = allDefs.filter(({ name }) => restrictions.every(({ allow, deny }) =>
        (!allow || allow.has(name)) && !deny?.has(name)))
      const map = new Map(admitted.map(d => [d.name, d]))
      return { dispose() {}, view: () => new Map(map) }
    },
  }
}

test('subagent inherits parent majia, composes with deny lists, and preserves dedicated allowlists', async () => {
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
      { id: 'sub-allowlisted', session: { header: { id: 'sub-allowlisted', origin: 'subagent', parentSession: 'parent-ro' } }, ctx: makeDispatcher() },
      { id: 'sub-denied', session: { header: { id: 'sub-denied', origin: 'subagent', parentSession: 'parent-ro' } }, ctx: makeDispatcher() },
      { id: 'sub-narrowed-guard', session: { header: { id: 'sub-narrowed-guard', origin: 'subagent', parentSession: 'parent-ro' } }, ctx: makeDispatcher() },
      { id: 'normal-with-guard', session: { header: { id: 'normal-with-guard', origin: 'user' } }, ctx: makeDispatcher() },
    ]
    const tools = makeFakeTools()
    tools._toolLayers.set('sub-allowlisted', { restrictions: [{ allow: new Set(['capability', 'edit']) }] })
    tools._toolLayers.set('sub-denied', { restrictions: [{ deny: new Set(['read']) }] })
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
    assert.deepEqual(await resolvedNames('sub-allowlisted'), ['capability', 'edit'])
    assert.deepEqual(await resolvedNames('sub-denied'), ['capability'])
    // 内置执行守卫不跳过工具裁剪。
    assert.deepEqual(await resolvedNames('sub-narrowed-guard'), ['capability', 'read'])
    assert.deepEqual(await resolvedNames('normal-with-guard'), ['bash', 'capability'])

    // 内部结构变更时继续过滤，只警告一次。
    tools._toolLayers.set('sub-allowlisted', null)
    assert.deepEqual(await resolvedNames('sub-allowlisted'), ['capability', 'read'])
    assert.deepEqual(await resolvedNames('sub-allowlisted'), ['capability', 'read'])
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
    const tools = makeFakeTools()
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

test('plugin dispose detaches agent-scoped hooks so inactive ctx.tools is never touched on reload', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'majia-dispose-'))
  try {
    const stateFile = makeStateFile(dir)
    const globalDisp = makeDispatcher()
    const agentCtx = makeDispatcher()
    const agent = { id: 's-reload', session: { header: { id: 's-reload', origin: 'user' } }, ctx: agentCtx }
    const tools = makeFakeTools()
    let active = true
    const cleanups = []
    const ctx = {
      get tools() {
        if (!active) throw new Error('cannot get required service "tools" in inactive context')
        return tools
      },
      systemPrompt: { getSectionOrder: () => 0, section: () => () => {}, context: () => () => {} },
      webServer: { register: () => () => {} },
      get: (k) => k === 'agents' ? { list: () => [agent] } : undefined,
      on: (name, fn, opts) => globalDisp.on(name, fn, opts),
      effect: (fn) => {
        const stop = fn()
        if (typeof stop === 'function') cleanups.push(stop)
        return stop ?? (() => {})
      },
    }

    await apply(ctx, { stateFile, skillFreePath: false })
    await globalDisp.emit('agent/created', { agent })

    // Simulate Cordis hot-reload: deactivate fiber and run effect cleanups.
    active = false
    for (const stop of cleanups.reverse()) stop()

    const decision = await agentCtx.waterfall('agent/pre-step', { agent }, async () => ({
      kind: 'enter',
      messages: [{ role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: 'hi' }] }],
    }))
    assert.deepEqual(decision.messages.map(m => m.source.kind), ['user'])

    const assembly = await agentCtx.waterfall('system-prompt/assemble', {}, { scope: agent }, async () => ({
      sections: [{ name: 'keep', text: 'ok' }],
    }))
    assert.deepEqual(assembly.sections, [{ name: 'keep', text: 'ok' }])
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
    const subDenied = { id: 'sub-alpha4-denied', session: { header: { origin: 'subagent', parentSession: 'sess-alpha4' } } }
    const subAllowlisted = { id: 'sub-alpha4-allow', session: { header: { origin: 'subagent', parentSession: 'sess-alpha4' } } }
    const toolLayers = new Map([
      [subDenied.id, { restrictions: [{ deny: new Set(['read']) }] }],
      [subAllowlisted.id, { restrictions: [{ allow: new Set(['capability', 'grep']) }] }],
    ])
    const allAgents = [agent, subDenied, subAllowlisted]
    let webHandler = null
    const tools = {
      layers: { peek: scope => toolLayers.get(scope?.id) },
      register: (def) => { defs.push(def); return () => {} },
      getAll: (scope) => {
        if (scope === undefined || scope?.preset) return defs
        if (!allAgents.includes(scope)) return []
        const restrictions = toolLayers.get(scope.id)?.restrictions ?? []
        return defs.filter(({ name }) => restrictions.every(({ allow, deny }) => (!allow || allow.has(name)) && !deny?.has(name)))
      },
      execute: async () => ({ results: [] }),
    }
    const ctx = {
      tools,
      systemPrompt: { getSectionOrder: () => 0, section: () => () => {}, context: () => () => {}, assemble: async () => ({ sections: [] }) },
      webServer: { register: (route) => { webHandler = route.handler; return () => {} } },
      get: (k) => {
        if (k === 'agents') return { list: () => allAgents }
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
    // getAll(subagent): deny still composes with majia; own allowlist skips majia
    assert.deepEqual(tools.getAll(subDenied).map(d => d.name).sort(), ['capability'])
    assert.deepEqual(tools.getAll(subAllowlisted).map(d => d.name).sort(), ['capability', 'grep'])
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

function stripDescriptions(node) {
  if (Array.isArray(node)) return node.map(stripDescriptions)
  if (!node || typeof node !== 'object') return node
  const out = {}
  for (const [k, v] of Object.entries(node)) {
    if (k === 'description') continue
    out[k] = stripDescriptions(v)
  }
  return out
}

test('prompt override helpers handle replace/prepend/append, nested param paths, and strict validation', () => {
  const { applyTextOverride, flattenParamPaths, applyToolOverrides, validateModes } = __test

  // replace (including empty string), prepend, append
  assert.equal(applyTextOverride('orig', { mode: 'replace', text: 'new' }), 'new')
  assert.equal(applyTextOverride('orig', { mode: 'replace', text: '' }), '')
  assert.equal(applyTextOverride('orig', { mode: 'prepend', text: 'HEAD' }), 'HEAD\norig')
  assert.equal(applyTextOverride('orig', { mode: 'append', text: 'TAIL' }), 'orig\nTAIL')
  assert.equal(applyTextOverride('', { mode: 'prepend', text: 'HEAD' }), 'HEAD')
  assert.equal(applyTextOverride('orig', null), 'orig')

  // nested array/object parameter paths
  const schema = {
    type: 'object',
    properties: {
      action: { type: 'string', description: 'orig action' },
      calls: {
        type: 'array',
        description: 'orig calls',
        items: {
          type: 'object',
          properties: {
            name: { type: 'string', description: 'orig name' },
            args: { type: 'object', description: 'orig args' },
          },
          required: ['name'],
        },
      },
    },
    required: ['action'],
  }
  const paths = flattenParamPaths(schema).map(p => p.path)
  assert.deepEqual(paths, ['action', 'calls', 'calls.items.properties.name', 'calls.items.properties.args'])

  const overridden = applyToolOverrides('capability', 'raw desc', schema, {
    tools: {
      overrides: {
        capability: {
          mode: 'append',
          description: 'EXTRA',
          params: {
            action: { mode: 'replace', description: 'new action' },
            'calls.items.properties.args': { mode: 'prepend', description: 'ARG:' },
          },
        },
      },
    },
  })
  assert.equal(overridden.applied, true)
  assert.equal(overridden.description, 'raw desc\nEXTRA')
  assert.equal(overridden.parameters.properties.action.description, 'new action')
  assert.equal(overridden.parameters.properties.calls.items.properties.args.description, 'ARG:\norig args')
  // original schema untouched
  assert.equal(schema.properties.action.description, 'orig action')
  assert.equal(schema.properties.calls.items.properties.args.description, 'orig args')
  // stripping descriptions leaves identical structure
  assert.deepEqual(stripDescriptions(overridden.parameters), stripDescriptions(schema))

  // validateModes rejects invalid mode, forbidden schema fields, dangerous segments, non-string text, required drop/replace
  const requiredCtx = new Set(['org:identity'])
  assert.throws(() => validateModes([{ id: 'm1', sections: { overrides: { s1: { mode: 'bogus', text: 'x' } } } }], requiredCtx))
  assert.throws(() => validateModes([{ id: 'm1', tools: { overrides: { t1: { type: 'string' } } } }], requiredCtx))
  assert.throws(() => validateModes([{ id: 'm1', tools: { overrides: { t1: { params: { '__proto__.polluted': { mode: 'replace', text: 'x' } } } } } }], requiredCtx))
  assert.throws(() => validateModes([{ id: 'm1', tools: { overrides: { t1: { params: { 'constructor.prototype': { mode: 'replace', text: 'x' } } } } } }], requiredCtx))
  assert.throws(() => validateModes([{ id: 'm1', sections: { overrides: { s1: { mode: 'replace', text: 123 } } } }], requiredCtx))
  assert.throws(() => validateModes([{ id: 'm1', contexts: { drop: ['org:identity'] } }], requiredCtx))
  assert.throws(() => validateModes([{ id: 'm1', contexts: { overrides: { 'org:identity': { mode: 'replace', text: 'nope' } } } }], requiredCtx))
  // required context append is allowed
  assert.doesNotThrow(() => validateModes([{ id: 'm1', contexts: { overrides: { 'org:identity': { mode: 'append', text: 'ok' } } } }], requiredCtx))
})

test('assemble waterfall & patch apply section/context/tool overrides, preserve ToolDefinition identity, isolate sessions, and expose health/effective/tool-schema', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'majia-ov-'))
  try {
    const stateFile = join(dir, 'majia.json')
    writeFileSync(stateFile, JSON.stringify({
      default: 'full-ov',
      active: { 'sess-b': '' },
      modes: [{
        id: 'full-ov',
        name: 'Full Override',
        persona: 'fallback persona',
        tools: {
          default: 'outline',
          tiers: { bash: 'resident', grep: 'outline' },
          overrides: {
            bash: {
              mode: 'replace',
              description: 'CUSTOM BASH',
              params: { command: { mode: 'replace', description: 'CUSTOM CMD' } },
            },
            grep: {
              mode: 'replace',
              description: 'OVERRIDDEN GREP DESC '.repeat(5),
            },
            capability: {
              mode: 'append',
              description: 'CAP NOTE',
            },
          },
          outlineHints: {
            read: 'custom one-liner',
          },
        },
        sections: {
          drop: [],
          overrides: {
            'deployment:persona-prefix': { mode: 'replace', text: 'OVERRIDE PERSONA' },
            'sec:alpha': { mode: 'prepend', text: 'PRE' },
            'sec:beta': { mode: 'append', text: 'POST' },
            'sec:empty': { mode: 'replace', text: '' },
          },
        },
        contexts: {
          drop: ['org:identity'],
          overrides: {
            'org:identity': { mode: 'append', text: 'ORG EXTRA' },
            'ctx:note': { mode: 'replace', text: 'NEW NOTE' },
          },
        },
      }],
    }))

    const bashDef = {
      name: 'bash',
      description: 'orig bash',
      parameters: { type: 'object', properties: { command: { type: 'string', description: 'orig cmd' } } },
    }
    const grepDef = {
      name: 'grep',
      description: 'orig grep desc',
      parameters: { type: 'object', properties: { pattern: { type: 'string', description: 'orig pat' } } },
    }
    const readDef = {
      name: 'read',
      description: 'orig read desc',
      parameters: { type: 'object', properties: { path: { type: 'string', description: 'orig path' } } },
    }
    const defs = [bashDef, grepDef, readDef]

    const globalDisp = makeDispatcher()
    const agentA = { id: 'sess-a', session: { header: { id: 'sess-a', origin: 'user' } }, ctx: makeDispatcher() }
    const agentB = { id: 'sess-b', session: { header: { id: 'sess-b', origin: 'user' } }, ctx: makeDispatcher() }
    const agents = [agentA, agentB]
    let webHandler = null

    const sectionProviders = new Map()
    const contextProviders = new Map()

    const tools = {
      layers: { peek: () => undefined },
      register: (def) => { defs.push(def); return () => {} },
      getAll: () => defs,
      execute: async () => ({ results: [{ isError: false, result: { content: [{ type: 'text', text: 'ok' }] } }] }),
    }

    const systemPrompt = {
      getSectionOrder: () => 0,
      section: (spec) => { sectionProviders.set(spec.name, spec); return () => sectionProviders.delete(spec.name) },
      context: (spec) => { contextProviders.set(spec.name, spec); return () => contextProviders.delete(spec.name) },
      async assemble(context) {
        const baseAssembly = {
          sections: [
            { name: 'deployment:persona-prefix', text: 'DEFAULT PERSONA' },
            { name: 'sec:alpha', text: 'ALPHA' },
            { name: 'sec:beta', text: 'BETA' },
            { name: 'sec:empty', text: 'NOT EMPTY' },
          ],
          contexts: [
            { name: 'org:identity', text: 'ORG BASE', required: true },
            { name: 'ctx:note', text: 'OLD NOTE' },
          ],
          variables: {},
        }
        const transformed = context?.scope
          ? await globalDisp.waterfall('system-prompt/assemble', baseAssembly, context, async () => baseAssembly)
          : baseAssembly
        return {
          ...transformed,
          tools: defs.map(d => ({ name: d.name, description: d.description, parameters: structuredClone(d.parameters) })),
        }
      },
    }

    const ctx = {
      tools,
      systemPrompt,
      webServer: { register: (route) => { webHandler = route.handler; return () => {} } },
      get: (k) => k === 'agents' ? { list: () => agents } : undefined,
      on: (name, fn, opts) => globalDisp.on(name, fn, opts),
      effect: (fn) => fn() || (() => {}),
    }
    agentA.ctx.systemPrompt = systemPrompt
    agentB.ctx.systemPrompt = systemPrompt

    await apply(ctx, { stateFile, skillFreePath: false })
    await globalDisp.emit('agent/created', { agent: agentA })
    await globalDisp.emit('agent/created', { agent: agentB })

    const callApi = async (method, path, body) => {
      let status = 0
      let raw = ''
      const req = {
        method,
        url: path,
        async *[Symbol.asyncIterator]() { if (body !== undefined) yield Buffer.from(JSON.stringify(body)) },
      }
      await webHandler(req, {
        writeHead: (s) => { status = s },
        end: (chunk) => { raw = chunk },
      })
      return { status, json: JSON.parse(raw) }
    }

    // health reports assemblePatchInstalled: true
    const h1 = await callApi('GET', '/majia/api/health')
    assert.equal(h1.status, 200)
    assert.equal(h1.json.assemblePatchInstalled, true)
    const beforeApplied = h1.json.overridesApplied

    // assemble for agentA applies all overrides; agentB (mode '') stays untouched
    const [asmA, asmB, asmUnscoped] = await Promise.all([
      ctx.systemPrompt.assemble({ scope: agentA }),
      ctx.systemPrompt.assemble({ scope: agentB }),
      ctx.systemPrompt.assemble({}),
    ])

    const bashA = asmA.tools.find(t => t.name === 'bash')
    assert.equal(bashA.description, 'CUSTOM BASH')
    assert.equal(bashA.parameters.properties.command.description, 'CUSTOM CMD')
    assert.equal(asmA.tools.find(t => t.name === 'capability').description.endsWith('CAP NOTE'), true)
    // original ToolDefinition identity preserved
    assert.equal(bashDef.description, 'orig bash')
    assert.equal(bashDef.parameters.properties.command.description, 'orig cmd')
    assert.equal(tools.getAll(agentA).find(t => t.name === 'bash'), bashDef)

    // sections & required context rules
    const secA = Object.fromEntries(asmA.sections.map(s => [s.name, s.text]))
    assert.equal(secA['deployment:persona-prefix'], 'OVERRIDE PERSONA')
    assert.equal(secA['sec:alpha'], 'PRE\nALPHA')
    assert.equal(secA['sec:beta'], 'BETA\nPOST')
    assert.equal(secA['sec:empty'], '')
    const ctxA = Object.fromEntries(asmA.contexts.map(c => [c.name, c.text]))
    assert.equal(ctxA['org:identity'], 'ORG BASE\nORG EXTRA')
    assert.equal(ctxA['ctx:note'], 'NEW NOTE')

    // agentB (mode '') and unscoped stay untouched
    assert.equal(asmB.tools.find(t => t.name === 'bash').description, 'orig bash')
    assert.equal(asmUnscoped.tools.find(t => t.name === 'bash').description, 'orig bash')

    // overridesApplied incremented monotonically
    const h2 = await callApi('GET', '/majia/api/health')
    assert.ok(h2.json.overridesApplied > beforeApplied)

    // GET effective?session=sess-a&full=1 includes full text & toolSchemas
    const effA = await callApi('GET', '/majia/api/effective?session=sess-a&full=1')
    assert.equal(effA.status, 200)
    assert.equal(effA.json.toolSchemas.find(t => t.name === 'bash').description, 'CUSTOM BASH')
    assert.equal(effA.json.sections.find(s => s.name === 'sec:alpha').text, 'PRE\nALPHA')
    assert.equal(effA.json.contexts.find(c => c.name === 'org:identity').required, true)
    assert.equal(effA.json.contexts.find(c => c.name === 'org:identity').text, 'ORG BASE\nORG EXTRA')

    // GET tool-schema returns full description + flattened params; GET state omits raw parameters
    const ts = await callApi('GET', '/majia/api/tool-schema?name=bash&session=sess-a')
    assert.equal(ts.status, 200)
    assert.equal(ts.json.description, 'orig bash')
    assert.deepEqual(ts.json.params.map(p => p.path), ['command'])
    const st = await callApi('GET', '/majia/api/state?session=sess-a')
    assert.equal(st.status, 200)
    assert.equal(st.json.tools.find(t => t.name === 'bash').parameters, undefined)

    // capability describe matches overridden ToolSchema (on outline tool grep)
    const capDef = defs.find(d => d.name === 'capability')
    const descRes = await capDef.execute({ action: 'describe', names: ['grep'] }, { agent: agentA })
    assert.ok(descRes.text.includes('OVERRIDDEN GREP DESC'))

    // outline 3-level fallback: outlineHints > overridden description[:60] > raw description[:60]
    const outlineProvider = sectionProviders.get('mode:panel-outline')
    assert.ok(outlineProvider, 'mode:panel-outline section registered')
    const outlineText = typeof outlineProvider.text === 'function' ? outlineProvider.text(agentA) : outlineProvider.text
    assert.ok(outlineText.includes('custom one-liner'), 'read uses outlineHints')
    assert.ok(outlineText.includes('OVERRIDDEN GREP DESC'), 'grep uses overridden description')

    // POST save rejects invalid override atomically (no state or disk mutation)
    const diskBefore = readFileSync(stateFile, 'utf8')
    const badSave = await callApi('POST', '/majia/api/save', {
      modes: [{ id: 'bad', tools: { overrides: { bash: { params: { '__proto__.x': { mode: 'replace', text: 'y' } } } } } }],
    })
    assert.equal(badSave.status, 400)
    assert.equal(readFileSync(stateFile, 'utf8'), diskBefore)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('auditMode and pruneMode cover all 5 stale override fields and respect inv.scoped guard', () => {
  const { auditMode, pruneMode } = __test
  const mode = {
    id: 'm1',
    tools: {
      default: 'outline',
      tiers: { ghost: 'resident' },
      overrides: {
        bash: { mode: 'replace', description: 'ok', params: { cmd: { mode: 'replace', description: 'ok' }, deadParam: { mode: 'replace', description: 'x' } } },
        ghostTool: { mode: 'replace', description: 'x' },
      },
      outlineHints: { bash: 'ok', ghostHint: 'x' },
    },
    sections: {
      drop: [],
      overrides: { 'sec:live': { mode: 'append', text: 'ok' }, 'sec:dead': { mode: 'append', text: 'x' } },
    },
    contexts: {
      drop: [],
      overrides: { 'ctx:live': { mode: 'append', text: 'ok' }, 'ctx:dead': { mode: 'append', text: 'x' } },
    },
  }

  // inv.scoped !== true skips stale checks
  const unScopedInv = { scoped: false, tools: [], sections: [], skills: [], messageKinds: [], models: [] }
  assert.equal(auditMode(mode, unScopedInv).total, 0)

  const scopedInv = {
    scoped: true,
    tools: [{ name: 'bash', parameters: { type: 'object', properties: { cmd: { type: 'string' } } } }],
    sections: [{ name: 'sec:live', kind: 'section' }, { name: 'ctx:live', kind: 'context' }],
    skills: [],
    messageKinds: [],
    models: [],
  }
  const audit = auditMode(mode, scopedInv)
  assert.deepEqual(audit.staleToolOverrides, ['ghostTool'])
  assert.deepEqual(audit.staleParamOverrides, ['bash:deadParam'])
  assert.deepEqual(audit.staleOutlineHints, ['ghostHint'])
  assert.deepEqual(audit.staleSectionOverrides, ['sec:dead'])
  assert.deepEqual(audit.staleContextOverrides, ['ctx:dead'])
  assert.ok(audit.total >= 6)

  pruneMode(mode, audit)
  assert.equal(auditMode(mode, scopedInv).total, 0)
  assert.ok(mode.tools.overrides.bash.params.cmd)
  assert.equal(mode.tools.overrides.ghostTool, undefined)
  assert.equal(mode.tools.overrides.bash.params.deadParam, undefined)
  assert.equal(mode.tools.outlineHints.ghostHint, undefined)
  assert.equal(mode.sections.overrides['sec:dead'], undefined)
  assert.equal(mode.contexts.overrides['ctx:dead'], undefined)
})

test('missing capability skips outline folding and outline section while preserving hidden tier and reporting diagnostics', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'majia-nocap-'))
  const stateFile = join(dir, 'majia.json')
  writeFileSync(stateFile, JSON.stringify({
    default: 'team-outline',
    active: {},
    modes: [
      {
        id: 'team-outline',
        tools: {
          default: 'outline',
          tiers: { bash: 'resident', capability: 'resident', secret_hidden: 'hidden' },
        },
        sections: { drop: [], autoTools: true },
        contexts: { drop: [] },
        messages: { drop: [] },
        skills: { catalog: 'all', allow: [] },
      },
    ],
  }))

  try {
    const dispatcher = makeDispatcher()
    const allDefs = [
      { name: 'bash', description: 'bash', parameters: {} },
      { name: 'team_overview', description: 'overview', parameters: {} },
      { name: 'team_inbox', description: 'inbox', parameters: {} },
      { name: 'secret_hidden', description: 'hidden', parameters: {} },
      { name: 'capability', description: 'cap', parameters: {} },
    ]
    const toolAllow = new Map([
      // Top-level isolated session (e.g. team-manager) without capability
      ['manager-session', new Set(['bash', 'team_overview', 'secret_hidden'])],
      // Top-level isolated session (e.g. team-member with extraToolGrants: ['capability'])
      ['member-session', new Set(['bash', 'team_inbox', 'secret_hidden', 'capability'])],
    ])
    const tools = {
      definitions() { return allDefs },
      register() { return () => {} },
      getAll(scope) {
        const allow = scope?.id ? toolAllow.get(scope.id) : null
        return allow ? allDefs.filter(d => allow.has(d.name)) : allDefs
      },
      async resolve({ agent }) {
        const allow = toolAllow.get(agent.id)
        const admitted = allow ? allDefs.filter(d => allow.has(d.name)) : allDefs
        const map = new Map(admitted.map(d => [d.name, d]))
        return { dispose() {}, view: () => new Map(map) }
      },
    }
    const addedSections = new Map()
    const makeAgent = (id) => {
      const agentDispatcher = makeDispatcher()
      const secs = new Map()
      addedSections.set(id, secs)
      return {
        id,
        session: { header: { id, origin: 'user' } },
        ctx: {
          on: agentDispatcher.on,
          systemPrompt: {
            section({ name, text }) {
              secs.set(name, text)
              return () => secs.delete(name)
            },
            context() { return () => {} },
          },
        },
      }
    }
    const manager = makeAgent('manager-session')
    const member = makeAgent('member-session')
    const agents = [manager, member]

    let webHandler = null
    const ctx = {
      on: (name, fn, opts) => dispatcher.on(name, fn, opts),
      effect: (fn) => fn?.() || (() => {}),
      get(name) { return name === 'agents' ? { list: () => agents } : undefined },
      tools,
      systemPrompt: {
        getSectionOrder: () => 50,
        section: () => () => {},
        context: () => () => {},
        async assemble(context) {
          const agent = context?.scope
          const secs = [...(addedSections.get(agent?.id)?.entries() ?? [])].map(([name, text]) => ({ name, text }))
          // Simulate a stale mode:panel-outline section that might exist before restrict took effect
          if (agent?.id === 'manager-session' && !secs.some(s => s.name === 'mode:panel-outline')) {
            secs.push({ name: 'mode:panel-outline', text: 'stale outline' })
          }
          const base = { sections: secs, contexts: [], tools: [] }
          return dispatcher.waterfall('system-prompt/assemble', base, context, async () => base)
        },
      },
      webServer: {
        register(route) { webHandler = route.handler; return () => {} },
      },
      logger: { info() {}, warn() {}, error() {} },
    }

    await apply(ctx, { stateFile, skillFreePath: false })
    await dispatcher.emit('agent/created', { agent: manager })
    await dispatcher.emit('agent/created', { agent: member })

    // 1. Manager (no capability): outline tool team_overview stays visible, hidden tool stays hidden
    const mgrSet = await tools.resolve({ agent: manager })
    assert.deepEqual([...mgrSet.view(manager).keys()].sort(), ['bash', 'team_overview'])
    assert.equal(addedSections.get('manager-session').has('mode:panel-outline'), false)

    // 2. Member (with capability): outline tool team_inbox is folded, capability + bash remain resident
    const memSet = await tools.resolve({ agent: member })
    assert.deepEqual([...memSet.view(member).keys()].sort(), ['bash', 'capability'])
    assert.equal(addedSections.get('member-session').has('mode:panel-outline'), true)

    // 3. /majia/api/effective reports diagnostics and strips stale outline section when capability is missing
    const callEffective = async (sessionId) => {
      let status = 0
      let body = ''
      await webHandler(
        { method: 'GET', url: `/majia/api/effective?session=${sessionId}`, headers: { host: '127.0.0.1' } },
        { writeHead(s) { status = s }, end(b) { body = b } },
      )
      return { status, data: JSON.parse(body) }
    }
    const mgrEff = await callEffective('manager-session')
    assert.equal(mgrEff.status, 200)
    assert.deepEqual(mgrEff.data.tools, ['bash', 'team_overview'])
    assert.equal(mgrEff.data.capabilityAvailable, false)
    assert.equal(mgrEff.data.outlineSkipped, true)
    assert.equal(mgrEff.data.outlineSkippedReason, 'capability-unavailable')
    assert.equal(mgrEff.data.sections.some(s => s.name === 'mode:panel-outline'), false)

    const memEff = await callEffective('member-session')
    assert.equal(memEff.status, 200)
    assert.deepEqual(memEff.data.tools, ['bash', 'capability'])
    assert.equal(memEff.data.capabilityAvailable, true)
    assert.equal(memEff.data.outlineSkipped, false)
    assert.equal(memEff.data.outlineSkippedReason, undefined)
    assert.equal(memEff.data.sections.some(s => s.name === 'mode:panel-outline'), true)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('validateModes accepts legacy messages and rejects invalid overrides/custom', () => {
  const { validateModes } = __test
  assert.doesNotThrow(() => validateModes([{ id: 'm1' }]))
  assert.doesNotThrow(() => validateModes([{ id: 'm1', messages: { drop: ['goal'] } }]))
  assert.doesNotThrow(() => validateModes([{ id: 'm1', messages: {
    overrides: { goal: { mode: 'append', text: 'x' } },
    custom: [{ id: 'n1', text: 'hello' }, { id: 'n2', text: 'x', enabled: false, timing: 'first' }],
  } }]))
  assert.throws(() => validateModes([{ id: 'm1', messages: { overrides: [] } }]))
  assert.throws(() => validateModes([{ id: 'm1', messages: { overrides: { goal: { mode: 'bogus', text: 'x' } } } }]))
  assert.throws(() => validateModes([{ id: 'm1', messages: { overrides: { goal: { mode: 'append', text: 1 } } } }]))
  assert.throws(() => validateModes([{ id: 'm1', messages: { overrides: { goal: { text: 'x' } } } }]))
  assert.throws(() => validateModes([{ id: 'm1', messages: { custom: {} } }]))
  assert.throws(() => validateModes([{ id: 'm1', messages: { custom: [null] } }]))
  assert.throws(() => validateModes([{ id: 'm1', messages: { custom: [{ text: 'x' }] } }]))
  assert.throws(() => validateModes([{ id: 'm1', messages: { custom: [{ id: '', text: 'x' }] } }]))
  assert.throws(() => validateModes([{ id: 'm1', messages: { custom: [{ id: 'a', text: 'x' }, { id: 'a', text: 'y' }] } }]))
  assert.throws(() => validateModes([{ id: 'm1', messages: { custom: [{ id: 'a', text: 5 }] } }]))
  assert.throws(() => validateModes([{ id: 'm1', messages: { custom: [{ id: 'a', text: 'x', enabled: 'yes' }] } }]))
  assert.throws(() => validateModes([{ id: 'm1', messages: { custom: [{ id: 'a', text: 'x', timing: 'sometimes' }] } }]))
})

test('applyMessageOverride merges text blocks, keeps non-text order, honors empty-text rules', () => {
  const { applyMessageOverride } = __test
  const msg = { role: 'user', source: { kind: 'time-context' }, content: [
    { type: 'text', text: 'A' }, { type: 'image', data: 'x' }, { type: 'text', text: 'B' },
  ] }
  const rep = applyMessageOverride(msg, { mode: 'replace', text: 'NEW' })
  assert.deepEqual(rep.content, [{ type: 'text', text: 'NEW' }, { type: 'image', data: 'x' }])
  assert.equal(applyMessageOverride(msg, { mode: 'prepend', text: 'P' }).content[0].text, 'P\nA\nB')
  assert.equal(applyMessageOverride(msg, { mode: 'append', text: 'Q' }).content[0].text, 'A\nB\nQ')
  assert.equal(applyMessageOverride(msg, { mode: 'append', text: '' }), msg)
  assert.equal(applyMessageOverride(msg, { mode: 'prepend', text: '' }), msg)
  assert.equal(applyMessageOverride(msg, { mode: 'replace', text: '' }).content[0].text, '')
  const noText = { role: 'user', source: { kind: 'k' }, content: [{ type: 'image', data: 'x' }] }
  assert.equal(applyMessageOverride(noText, { mode: 'replace', text: 'N' }), noText)
})

test('customMessages filters enabled/timing/duplicate ids and gates first-step notes', () => {
  const { customMessages } = __test
  const mode = { messages: { custom: [
    { id: 'a', text: 'A' },
    { id: 'b', text: 'B', timing: 'first' },
    { id: 'c', text: 'C', enabled: false },
    { id: 'd', text: '' },
    { id: 'a', text: 'DUP' },
    { id: 'e', text: 'E', timing: 'bogus' },
  ] } }
  const first = customMessages(mode, [], undefined)
  assert.deepEqual(first.map(m => m.source.note), ['a', 'b'])
  assert.deepEqual(first[0], { role: 'user', source: { kind: 'majia-custom', note: 'a' }, content: [{ type: 'text', text: 'A' }] })
  assert.deepEqual(customMessages(mode, [], 2).map(m => m.source.note), ['a'])
  const dedup = customMessages(mode, [{ role: 'user', source: { kind: 'majia-custom', note: 'a' }, content: [] }], 1)
  assert.deepEqual(dedup.map(m => m.source.note), ['b'])
})

test('pre-step applies message overrides and custom notes with drop priority, timing and dedup', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'majia-dyn-'))
  try {
    const stateFile = join(dir, 'majia.json')
    writeFileSync(stateFile, JSON.stringify({
      active: { s1: 'm1', s2: 'm2' },
      modes: [
        { id: 'm1', tools: { default: 'resident' }, messages: {
          drop: ['model-selection'],
          overrides: { 'time-context': { mode: 'append', text: 'EXTRA' }, 'model-selection': { mode: 'replace', text: 'NEVER' } },
          custom: [
            { id: 'n1', text: 'NOTE-EVERY' },
            { id: 'n2', text: 'NOTE-FIRST', timing: 'first' },
            { id: 'n3', text: 'OFF', enabled: false },
          ],
        } },
        { id: 'm2', tools: { default: 'resident' }, messages: { custom: [{ id: 'x1', text: 'OTHER' }] } },
      ],
    }))
    const globalDisp = makeDispatcher()
    const agentCtx = makeDispatcher()
    const agentCtx2 = makeDispatcher()
    const agent = { id: 's1', session: { header: { id: 's1', origin: 'user' } }, ctx: agentCtx }
    const agent2 = { id: 's2', session: { header: { id: 's2', origin: 'user' } }, ctx: agentCtx2 }
    const ctx = {
      tools: makeFakeTools(),
      systemPrompt: { getSectionOrder: () => 0, section: () => () => {}, context: () => () => {} },
      webServer: { register: () => () => {} },
      get: (k) => k === 'agents' ? { list: () => [agent, agent2] } : undefined,
      on: (name, fn, opts) => globalDisp.on(name, fn, opts),
      effect: () => () => {},
    }
    await apply(ctx, { stateFile, skillFreePath: false })
    await globalDisp.emit('agent/created', { agent })
    await globalDisp.emit('agent/created', { agent: agent2 })

    const base = () => ({
      kind: 'enter',
      messages: [
        { role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: 'hi' }] },
        { role: 'user', source: { kind: 'model-selection' }, content: [{ type: 'text', text: '[model changed]' }] },
        { role: 'user', source: { kind: 'time-context' }, content: [{ type: 'text', text: 'T1' }, { type: 'text', text: 'T2' }] },
      ],
    })
    const d1 = await agentCtx.waterfall('agent/pre-step', { agent, step: 1 }, async () => base())
    const kinds = d1.messages.map(m => m.source.kind)
    assert.deepEqual(kinds, ['user', 'time-context', 'majia-custom', 'majia-custom'])
    assert.equal(d1.messages[1].content[0].text, 'T1\nT2\nEXTRA')
    assert.equal(d1.messages[1].content.length, 1)
    assert.deepEqual(d1.messages.slice(2).map(m => m.source.note), ['n1', 'n2'])

    // 再走一遍同一 decision（模拟全局+agent 双挂）：纸条不重复。
    const d2 = await agentCtx.waterfall('agent/pre-step', { agent, step: 1 }, async () => d1)
    assert.deepEqual(d2.messages.map(m => m.source.kind), kinds)

    // step>=2 的新 decision：first 纸条不再注入，every 照常。
    const d3 = await agentCtx.waterfall('agent/pre-step', { agent, step: 2 }, async () => base())
    assert.deepEqual(d3.messages.filter(m => m.source.kind === 'majia-custom').map(m => m.source.note), ['n1'])

    // 另一个马甲互不影响：不丢弃、不覆写、只注入自己的纸条。
    const o1 = await agentCtx2.waterfall('agent/pre-step', { agent: agent2, step: 3 }, async () => base())
    assert.deepEqual(o1.messages.filter(m => m.source.kind === 'majia-custom').map(m => m.source.note), ['x1'])
    assert.equal(o1.messages[1].source.kind, 'model-selection')
    assert.equal(o1.messages[2].content[0].text, 'T1')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('auditMode/pruneMode flag stale message overrides but never prune custom notes', () => {
  const { auditMode, pruneMode } = __test
  const mode = { id: 'm1', messages: {
    drop: ['ghost-kind'],
    overrides: { goal: { mode: 'append', text: 'ok' }, 'ghost-kind': { mode: 'append', text: 'x' } },
    custom: [{ id: 'n1', text: 'keep' }],
  } }
  const inv = { scoped: true, tools: [], sections: [], skills: [], models: [], messageKinds: [{ kind: 'goal' }] }
  const audit = auditMode(mode, inv)
  assert.deepEqual(audit.messages, ['ghost-kind'])
  assert.deepEqual(audit.staleMessageOverrides, ['ghost-kind'])
  pruneMode(mode, audit)
  assert.equal(mode.messages.overrides['ghost-kind'], undefined)
  assert.ok(mode.messages.overrides.goal)
  assert.deepEqual(mode.messages.custom, [{ id: 'n1', text: 'keep' }])
  assert.deepEqual(mode.messages.drop, [])
  assert.equal(auditMode(mode, inv).total, 0)
})

test('diagnostic assembly passes agent and session so agent-dependent contexts render text', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'majia-diag-assemble-'))
  const stateFile = join(dir, 'majia.json')
  writeFileSync(stateFile, JSON.stringify({
    default: 'm1',
    active: {},
    modes: [{ id: 'm1', tools: { default: 'hidden', only: ['bash'] }, messages: { drop: [] }, skills: { catalog: 'off', allow: [] } }],
  }))
  try {
    const dispatcher = makeDispatcher()
    const defs = [{ name: 'bash', description: 'bash', parameters: {} }]
    const tools = {
      definitions: () => defs,
      getAll: () => defs,
      register: () => () => {},
      async resolve() { return { dispose() {}, view: () => new Map(defs.map(d => [d.name, d])) } },
    }
    const seen = []
    const agent = {
      id: 'diag-session',
      session: { header: { id: 'diag-session', origin: 'user' } },
      ctx: { on: dispatcher.on, systemPrompt: { section: () => () => {}, context: () => () => {} } },
    }
    let webHandler = null
    const ctx = {
      on: dispatcher.on,
      effect: (fn) => { const stop = fn(); return typeof stop === 'function' ? stop : () => {} },
      get: (name) => name === 'agents' ? { list: () => [agent] } : undefined,
      tools,
      systemPrompt: {
        getSectionOrder: () => 50,
        section: () => () => {},
        context: () => () => {},
        async assemble(context) {
          seen.push(context)
          // 与宿主 sandbox-policy 等上下文一致：没有 agent/session 时返回空串。
          const sandbox = context?.agent?.session ? 'Current DSH file policy: danger-full-access.' : ''
          const base = { sections: [], contexts: [{ name: 'sandbox:policy', text: sandbox }], tools: [] }
          return dispatcher.waterfall('system-prompt/assemble', base, context, async () => base)
        },
      },
      webServer: { register(route) { webHandler = route.handler; return () => {} } },
      logger: { info() {}, warn() {}, error() {} },
    }
    await apply(ctx, { stateFile, skillFreePath: false })
    await dispatcher.emit('agent/created', { agent })

    const call = async (url) => {
      let status = 0
      let body = ''
      await webHandler(
        { method: 'GET', url, headers: { host: '127.0.0.1' } },
        { writeHead(s) { status = s }, end(b) { body = b } },
      )
      return { status, data: JSON.parse(body) }
    }

    const st = await call('/majia/api/state')
    assert.equal(st.status, 200)
    const sec = st.data.sections.find(s => s.name === 'sandbox:policy')
    assert.ok(sec, 'sandbox:policy is listed')
    assert.equal(sec.text, 'Current DSH file policy: danger-full-access.')
    assert.ok(sec.chars > 0)

    const eff = await call('/majia/api/effective?session=diag-session')
    assert.equal(eff.status, 200)
    const effCtx = eff.data.contexts.find(c => c.name === 'sandbox:policy')
    assert.ok(effCtx, 'sandbox:policy is reported by effective')
    assert.ok(effCtx.chars > 0)
    assert.equal(effCtx.preview, 'Current DSH file policy: danger-full-access.'.slice(0, 40))

    const withAgent = seen.filter(c => c && c.agent)
    assert.ok(withAgent.length >= 2, 'both state and effective assembled with agent')
    for (const c of withAgent) {
      assert.equal(c.agent, agent)
      assert.equal(c.session, agent.session)
      assert.equal(c.scope, agent)
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
