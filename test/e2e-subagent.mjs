// DSH_PACKAGE_JSON=<已安装 DSH 的 package.json> node --test test/e2e-subagent.mjs
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import test from 'node:test'
import * as majia from '../index.js'

const dshPackage = process.env.DSH_PACKAGE_JSON

test('DSH 普通子代理在 Timeline 限制下仍继承马甲，子代理专用白名单不变', {
  skip: !dshPackage && '请指定 DSH_PACKAGE_JSON（0.2.3-alpha.4）',
  timeout: 20_000,
}, async () => {
  const require = createRequire(resolve(dshPackage))
  const load = name => import(pathToFileURL(require.resolve(`@deepseek-ai/${name}`)))
  const [{ Context }, { LlmAdapter, createUserMessage }] = await Promise.all([load('cordis'), load('dsh-llm')])
  const ctx = new Context()
  const dir = await mkdtemp(join(tmpdir(), 'majia-e2e-'))
  try {
    const stateFile = join(dir, 'majia.json')
    await writeFile(stateFile, JSON.stringify({
      active: { parent: 'lean' },
      modes: [{ id: 'lean', tools: { default: 'outline', tiers: { bash: 'resident', timeline_tree: 'resident' } } }],
    }))
    for (const name of [
      'dsh-llm', 'dsh-session-store', 'dsh-session-data-persisted', 'dsh-session-projection', 'dsh-system-prompt',
      'dsh-tools', 'dsh-tool-registry-native', 'dsh-agent', 'dsh-fs-local', 'dsh-working-directory', 'dsh-agent-loop',
      'dsh-subagent', 'dsh-subagent-spawn-in-process', 'dsh-timeline',
    ]) {
      const mod = await load(name)
      await ctx.plugin(mod.default ?? mod, name === 'dsh-timeline' ? { reportsEnabled: false } : {})
    }
    ctx.provide('webServer', { register: () => () => {} })
    await ctx.plugin(majia, { stateFile, skillFreePath: false })
    ctx.llm.registerAdapter(['mock'], new class extends LlmAdapter {
      async resolveModel(provider, id) { return { provider, id, name: id } }
      async *stream() {
        yield { type: 'block-start', index: 0, blockType: 'text' }
        yield { type: 'block-end', index: 0, block: { type: 'text', text: 'ok' } }
        yield { type: 'usage', usage: { inputTokens: 1, outputTokens: 1 } }
        yield { type: 'finish', reason: { kind: 'stop' } }
      }
    }())
    for (const name of ['bash', 'extra_tool']) {
      ctx.tools.register({
        name, description: name, parameters: {},
        output: { schema: { type: 'string' }, render: () => [] },
        async execute() { return 'ok' },
      })
    }

    const sessions = new Map()
    ctx.on('agent/created', ({ agent }) => {
      sessions.set(agent.id, agent.session)
      if (agent.id === 'allowlisted') agent.ctx.tools.restrict({ allow: ['capability', 'extra_tool'] })
    }, { global: true })

    const body = [{ type: 'text', text: 'ok' }]
    const { agent: parent } = await ctx.agents.create({ sessionId: 'parent', meta: { cwd: dir }, agentOptions: { provider: 'mock', model: 'mock' } })
    parent.followup(createUserMessage({ content: body, source: { kind: 'user' } }))
    await parent.whenIdle()
    for (const childId of ['ordinary', 'allowlisted']) {
      const child = await ctx.subagents.startActivation({
        childId, parent, provider: 'spawn', label: childId, prompt: body, delivery: 'caller', signal: AbortSignal.timeout(8_000),
      })
      try { await child.result } finally { await child.dispose() }
    }

    const toolsSent = id => {
      const header = sessions.get(id).snapshotEvents().find(event => event.type === 'request/header')
      assert.ok(header, `${id} 应发送模型请求并记录请求头`)
      return header.data.header.tools.map(tool => tool.name).sort()
    }
    const { tools } = ctx
    assert.ok(tools.getAll(parent).some(tool => tool.name === 'timeline_tree'))
    assert.deepEqual(toolsSent('parent'), ['bash', 'capability', 'timeline_tree'])
    assert.deepEqual(toolsSent('ordinary'), ['bash', 'capability'])
    assert.deepEqual(toolsSent('allowlisted'), ['capability', 'extra_tool'])
  } finally {
    await ctx.fiber.dispose()
    await rm(dir, { recursive: true, force: true })
  }
})
