import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { splitArgs, expandTemplate, parseTemplateFile, serializeTemplate, createTemplateFeature } from '../templates.js'
import { __test } from '../index.js'

function makeReq(method, body) {
  const text = body === undefined ? '' : JSON.stringify(body)
  const stream = Readable.from(text ? [Buffer.from(text)] : [])
  stream.method = method
  return stream
}

function callApi(feature, method, action, { body, session = '', agent } = {}) {
  return new Promise(async (resolve, reject) => {
    let status = 0
    let payload = null
    const handled = await feature.handleApi({
      req: makeReq(method, body),
      action,
      url: new URL(`http://localhost/majia/api/${action}?session=${encodeURIComponent(session)}`),
      session,
      agent,
      send(s, p) { status = s; payload = p },
    }).catch(reject)
    resolve({ handled, status, payload })
  })
}

/** 模拟 DSH commands 的全局层 + agent 作用域层（同名遮蔽），与 rc.4 语义一致。 */
function createFakeCommands(builtIns = []) {
  const globalLayer = new Map()
  const scopedLayers = new Map()
  const builtInSet = new Set(builtIns)

  const descriptorOf = (def) => ({
    name: def.name, description: def.description, ...(def.input ? { input: def.input } : {}),
  })
  const layerService = (layer, agent) => ({
    register(def) {
      if (!/^[a-z][a-z0-9_-]*$/.test(def.name)) throw new Error('bad name')
      if (def.description.trim() === '') throw new Error('bad description')
      if (layer === 'global' && builtInSet.has(def.name)) throw new Error('duplicate')
      const map = layer === 'global' ? globalLayer : (scopedLayers.get(agent) ?? new Map())
      if (layer !== 'global') scopedLayers.set(agent, map)
      if (map.has(def.name)) throw new Error('duplicate')
      map.set(def.name, { def, descriptor: descriptorOf(def) })
      return () => { map.delete(def.name) }
    },
  })
  const root = {
    list(agent) {
      const merged = new Map()
      for (const name of builtInSet) merged.set(name, { name, description: name })
      for (const [name, entry] of globalLayer) merged.set(name, entry.descriptor)
      if (agent) for (const [name, entry] of (scopedLayers.get(agent) ?? new Map())) merged.set(name, entry.descriptor)
      return [...merged.values()].sort((a, b) => a.name.localeCompare(b.name))
    },
    register(def) { return layerService('global').register(def) },
  }
  return {
    root,
    globalLayer,
    scopedLayers,
    makeAgent(id, cwd) {
      const agent = { id, session: { header: { cwd } } }
      const disposers = []
      agent.ctx = {
        get(name) { return name === 'commands' ? layerService('scoped', agent) : undefined },
        effect(fn) { const d = fn(); if (typeof d === 'function') disposers.push(d); return () => {} },
      }
      agent.disposeScope = () => { for (const d of disposers.splice(0)) d() }
      return agent
    },
  }
}

test('splitArgs handles quotes, escapes, and whitespace', () => {
  assert.deepEqual(splitArgs('a "b c" \'d e\' f\\ g'), ['a', 'b c', 'd e', 'f g'])
  assert.deepEqual(splitArgs(''), [])
  assert.deepEqual(splitArgs('   '), [])
})

test('expandTemplate supports Pi placeholders and prevents double-expansion', () => {
  assert.equal(expandTemplate('Review $1 focusing on ${2:-safety}. All: $@', 'app.js'), 'Review app.js focusing on safety. All: app.js')
  assert.equal(expandTemplate('Slice: ${@:2} | Two: ${@:2:2} | All: $ARGUMENTS', 'a b c d'), 'Slice: b c d | Two: b c | All: a b c d')
  assert.equal(expandTemplate('Fallback: ${@:-none}', ''), 'Fallback: none')
  assert.equal(expandTemplate('${1:-默认值}', ''), '默认值')
  assert.equal(expandTemplate('${1:-默认值}', 'x'), 'x')
  assert.equal(expandTemplate('quoted: $1', '"a b" c'), 'quoted: a b')
  assert.equal(expandTemplate('all: $@', '"a b" c'), 'all: a b c')
  // Argument value containing $2 must not be re-expanded
  assert.equal(expandTemplate('$1 -> $2', '$2 secret'), '$2 -> secret')
})

test('parseTemplateFile & serializeTemplate round-trip frontmatter', () => {
  const md = serializeTemplate({ description: '代码审查', argumentHint: '<file> [focus]', body: '请审查 $1' })
  const parsed = parseTemplateFile(md, 'review')
  assert.equal(parsed.name, 'review')
  assert.equal(parsed.description, '代码审查')
  assert.equal(parsed.argumentHint, '<file> [focus]')
  assert.equal(parsed.body, '请审查 $1')
  const noFm = parseTemplateFile('\n第一行说明\n第二行正文\n', 'plain')
  assert.equal(noFm.description, '第一行说明')
})

test('createTemplateFeature: global/project/extra scan, scoped override, conflicts, scope rules, hot reload', async () => {
  const root = await mkdtemp(join(tmpdir(), 'majia-tpl-'))
  try {
    const stateFile = join(root, 'home', 'majia.json')
    const globalDir = join(root, 'home', 'majia-prompts')
    const projDir = join(root, 'repo')
    const otherDir = join(root, 'other')
    const piDir = join(root, 'pi-prompts')
    await mkdir(globalDir, { recursive: true })
    await mkdir(join(projDir, '.git'), { recursive: true })
    await mkdir(join(projDir, '.majia', 'prompts'), { recursive: true })
    await mkdir(join(otherDir, '.git'), { recursive: true })
    await mkdir(piDir, { recursive: true })

    await writeFile(join(projDir, '.majia', 'prompts', 'review.md'), '---\ndescription: Project review\nargument-hint: "<focus>"\n---\nProject: $1\n')
    await writeFile(join(globalDir, 'review.md'), '---\ndescription: Global review\n---\nGlobal: $1\n')
    await writeFile(join(globalDir, 'help.md'), '---\ndescription: Shadow built-in\n---\nShould conflict\n')
    await writeFile(join(piDir, 'explain.md'), 'Explain $1\n')

    const fake = createFakeCommands(['help'])
    const agents = []
    const agentA = fake.makeAgent('sess-1', projDir)
    const agentB = fake.makeAgent('sess-2', otherDir)
    agents.push(agentA, agentB)

    let currentMode = { id: 'm1', templates: { scope: 'all', allow: [] } }
    const feature = createTemplateFeature({
      ctx: { get: (name) => (name === 'commands' ? fake.root : undefined) },
      getStateFile: () => stateFile,
      effectiveModeId: () => currentMode.id,
      modeOf: () => currentMode,
      getLocale: () => 'zh',
      config: { templateDirs: [piDir] },
      liveAgents: () => agents,
    })

    await feature.syncCommands()

    // 全局：explain 注册，help 与内置冲突跳过；review 注册全局版
    assert.equal(fake.globalLayer.has('explain'), true)
    assert.equal(fake.globalLayer.has('help'), false)
    assert.equal(fake.globalLayer.get('explain').def.recordInput, false)
    assert.equal(fake.globalLayer.get('explain').def.input?.hint, '参数')
    assert.equal(fake.globalLayer.get('review').def.description, 'Global review')

    // 项目模板注册到 agent 作用域并遮蔽同名全局模板
    assert.equal(fake.scopedLayers.get(agentA)?.has('review'), true)
    assert.equal(fake.scopedLayers.get(agentA)?.get('review').def.description, 'Project review')
    assert.equal(fake.scopedLayers.get(agentA)?.get('review').def.input?.hint, '<focus>')
    assert.equal(fake.scopedLayers.get(agentB)?.has('review') ?? false, false)
    const effectiveA = fake.root.list(agentA)
    const effectiveB = fake.root.list(agentB)
    assert.equal(effectiveA.find(x => x.name === 'review').description, 'Project review')
    assert.equal(effectiveB.find(x => x.name === 'review').description, 'Global review')

    // 列表视图：agentA 看到项目源与冲突；agentB 看到全局源
    const listA = await callApi(feature, 'GET', 'templates', { session: 'sess-1', agent: agentA })
    assert.equal(listA.status, 200)
    assert.equal(listA.payload.commandsSupported, true)
    const byNameA = new Map(listA.payload.templates.map(x => [x.name, x]))
    assert.equal(byNameA.get('review').source, 'project')
    assert.equal(byNameA.get('review').body, 'Project: $1')
    assert.equal(byNameA.get('explain').source, 'extra')
    assert.equal(byNameA.get('help').conflict, true)
    const listB = await callApi(feature, 'GET', 'templates', { session: 'sess-2', agent: agentB })
    assert.equal(listB.payload.templates.find(x => x.name === 'review').source, 'global')

    // 执行项目模板（agent 作用域命令）→ 展开 → 一次性取出
    const scopedReview = fake.scopedLayers.get(agentA).get('review').def
    const execProject = scopedReview.handler({ agent: agentA, rawInput: 'login' })
    assert.equal(execProject.kind, 'success')
    assert.ok(execProject.text.length < 40)
    const takeP = await callApi(feature, 'POST', 'template-take', { body: { session: 'sess-1', name: 'review' } })
    assert.equal(takeP.status, 200)
    assert.equal(takeP.payload.text, 'Project: login')
    const takeAgain = await callApi(feature, 'POST', 'template-take', { body: { session: 'sess-1', name: 'review' } })
    assert.equal(takeAgain.status, 404)

    // 连续执行同一模板不串内容（FIFO）
    fake.globalLayer.get('explain').def.handler({ agent: agentA, rawInput: 'a' })
    fake.globalLayer.get('explain').def.handler({ agent: agentA, rawInput: 'b' })
    const q1 = await callApi(feature, 'POST', 'template-take', { body: { session: 'sess-1', name: 'explain' } })
    const q2 = await callApi(feature, 'POST', 'template-take', { body: { session: 'sess-1', name: 'explain' } })
    assert.equal(q1.payload.text, 'Explain a')
    assert.equal(q2.payload.text, 'Explain b')
    // 不同会话互不串
    const otherSession = await callApi(feature, 'POST', 'template-take', { body: { session: 'sess-2', name: 'explain' } })
    assert.equal(otherSession.status, 404)

    // 每马甲范围：off / allow 对项目与全局模板都生效
    currentMode = { id: 'm1', templates: { scope: 'off', allow: [] } }
    assert.equal(scopedReview.handler({ agent: agentA, rawInput: 'x' }).kind, 'error')
    assert.equal(fake.globalLayer.get('explain').def.handler({ agent: agentA, rawInput: 'x' }).kind, 'error')
    currentMode = { id: 'm1', templates: { scope: 'allow', allow: ['review'] } }
    assert.equal(fake.globalLayer.get('explain').def.handler({ agent: agentA, rawInput: 'x' }).kind, 'error')
    assert.equal(scopedReview.handler({ agent: agentA, rawInput: 'ok' }).kind, 'success')
    await callApi(feature, 'POST', 'template-take', { body: { session: 'sess-1', name: 'review' } })
    currentMode = { id: 'm1', templates: { scope: 'all', allow: [] } }

    // 60 秒过期
    const realNow = Date.now
    let now = realNow()
    Date.now = () => now
    try {
      fake.globalLayer.get('explain').def.handler({ agent: agentA, rawInput: 'expire' })
      now += 60_001
      const expired = await callApi(feature, 'POST', 'template-take', { body: { session: 'sess-1', name: 'explain' } })
      assert.equal(expired.status, 404)
    } finally { Date.now = realNow }

    // 保存新全局模板 → 即时注册；编辑 → 即时更新；参数提示空白会被裁掉
    const save1 = await callApi(feature, 'POST', 'template-save', { body: { name: 'summarize', description: 'v1', argumentHint: '   ', body: 'V1 $1' } })
    assert.equal(save1.status, 200)
    assert.equal(fake.globalLayer.has('summarize'), true)
    assert.equal(fake.globalLayer.get('summarize').def.description, 'v1')
    assert.equal(fake.globalLayer.get('summarize').def.input?.hint, '参数')
    // 没有 argument-hint 的模板也必须声明非空 input，否则 DSH 客户端不会把 `/summarize 参数` 交给命令
    assert.equal(fake.globalLayer.get('summarize').def.handler({ agent: agentA, rawInput: '主题A' }).kind, 'success')
    assert.equal(feature.take('sess-1', 'summarize'), 'V1 主题A')

    const save2 = await callApi(feature, 'POST', 'template-save', { body: { name: 'summarize', description: 'v2', argumentHint: '<topic>', body: 'V2 $1' } })
    assert.equal(save2.status, 200)
    assert.equal(fake.globalLayer.get('summarize').def.description, 'v2')
    assert.equal(fake.globalLayer.get('summarize').def.input?.hint, '<topic>')
    fake.globalLayer.get('summarize').def.handler({ agent: agentA, rawInput: 'AI' })
    const takeV2 = await callApi(feature, 'POST', 'template-take', { body: { session: 'sess-1', name: 'summarize' } })
    assert.equal(takeV2.payload.text, 'V2 AI')

    // 校验：非法模板名 / 空正文拒绝
    await assert.rejects(() => callApi(feature, 'POST', 'template-save', { body: { name: 'Bad Name', body: 'x' } }), /模板名/)
    await assert.rejects(() => callApi(feature, 'POST', 'template-save', { body: { name: 'okname', body: '  ' } }), /正文/)

    // 删除全局模板 → 注销；删除不存在的不报错
    const del = await callApi(feature, 'POST', 'template-delete', { body: { name: 'summarize' } })
    assert.equal(del.status, 200)
    assert.equal(fake.globalLayer.has('summarize'), false)
    const delMissing = await callApi(feature, 'POST', 'template-delete', { body: { name: 'nosuch' } })
    assert.equal(delMissing.status, 200)

    // 磁盘新增模板 + templates-reload 重扫后注册
    await writeFile(join(globalDir, 'late.md'), 'Late $1\n')
    const reload = await callApi(feature, 'POST', 'templates-reload', { session: 'sess-1', agent: agentA })
    assert.equal(reload.status, 200)
    assert.equal(fake.globalLayer.has('late'), true)
    assert.ok(reload.payload.templates.some(x => x.name === 'late'))

    // namesFor 供 audit/prune 使用
    const names = await feature.namesFor(agentA)
    assert.ok(names.includes('review') && names.includes('explain') && names.includes('late'))

    // 缺少 session/name 的 template-take 返回 400
    const takeBad = await callApi(feature, 'POST', 'template-take', { body: { session: '', name: 'explain' } })
    assert.equal(takeBad.status, 400)

    // dispose 清空待取队列并注销命令
    fake.globalLayer.get('explain').def.handler({ agent: agentA, rawInput: 'pending' })
    assert.ok(feature.__test.pendingSize() > 0)
    feature.dispose()
    assert.equal(feature.__test.pendingSize(), 0)
    assert.equal(fake.globalLayer.size, 0)
    assert.equal(fake.scopedLayers.get(agentA)?.size ?? 0, 0)
    const afterDispose = await callApi(feature, 'POST', 'template-take', { body: { session: 'sess-1', name: 'explain' } })
    assert.equal(afterDispose.status, 404)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('createTemplateFeature syncs project templates when an agent appears later', async () => {
  const root = await mkdtemp(join(tmpdir(), 'majia-tpl-late-agent-'))
  try {
    const stateFile = join(root, 'home', 'majia.json')
    const projDir = join(root, 'repo')
    await mkdir(join(projDir, '.git'), { recursive: true })
    await mkdir(join(projDir, '.majia', 'prompts'), { recursive: true })
    await writeFile(join(projDir, '.majia', 'prompts', 'review.md'), 'Review project $1\n')
    const fake = createFakeCommands()
    const agents = []
    const feature = createTemplateFeature({
      ctx: { get: (name) => (name === 'commands' ? fake.root : undefined) },
      getStateFile: () => stateFile,
      effectiveModeId: () => '',
      modeOf: () => undefined,
      getLocale: () => 'en',
      liveAgents: () => agents,
    })
    await feature.syncCommands()
    assert.equal(fake.scopedLayers.size, 0)
    const agent = fake.makeAgent('sess-new', projDir)
    agents.push(agent)
    await feature.syncCommands()
    assert.equal(fake.scopedLayers.get(agent)?.has('review'), true)
    feature.dispose()
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('validateModes, auditMode, and pruneMode handle mode.templates and legacy modes', () => {
  __test.validateModes([{ id: 'legacy', name: 'Legacy' }])
  __test.validateModes([{ id: 'ok', templates: { scope: 'allow', allow: ['review'] } }])
  assert.throws(() => __test.validateModes([{ id: 'bad1', templates: { scope: 'bogus' } }]))
  assert.throws(() => __test.validateModes([{ id: 'bad2', templates: { scope: 'allow', allow: [''] } }]))
  assert.throws(() => __test.validateModes([{ id: 'bad3', templates: { scope: 'allow', allow: ['Bad Name'] } }]))
  assert.throws(() => __test.validateModes([{ id: 'bad4', templates: [] }]))

  const mode = { id: 'm', templates: { scope: 'allow', allow: ['review', 'gone'] } }
  const audit = __test.auditMode(mode, { scoped: true, tools: [], sections: [], skills: [], models: [], templates: ['review'] })
  assert.deepEqual(audit.templates, ['gone'])
  __test.pruneMode(mode, audit)
  assert.deepEqual(mode.templates.allow, ['review'])
  // 不传 templates 时不影响原有 total 计算
  const legacyAudit = __test.auditMode({ id: 'm2' }, { scoped: true, tools: [], sections: [], skills: [], models: [] })
  assert.deepEqual(legacyAudit.templates, [])
  assert.equal(legacyAudit.total, 0)
})

test('createTemplateFeature tolerates missing commands service', async () => {
  const root = await mkdtemp(join(tmpdir(), 'majia-tpl-nocmd-'))
  try {
    const feature = createTemplateFeature({
      ctx: { get: () => undefined },
      getStateFile: () => join(root, 'majia.json'),
      effectiveModeId: () => '',
      modeOf: () => undefined,
    })
    await feature.syncCommands()
    const res = await callApi(feature, 'GET', 'templates', {})
    assert.equal(res.status, 200)
    assert.equal(res.payload.commandsSupported, false)
    feature.dispose()
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
