/**
 * 命令模板：把 Pi 风格的 `.majia/prompts/*.md` 注册成 DSH slash 命令。
 *
 * 展开完全在宿主本地完成，不调用模型；展开后的整段文本只放进待取队列，
 * 由客户端在 `command/executed` 后取走并填入输入框草稿，绝不自动发送。
 *
 * 作用域：
 * - 全局目录（`majia-prompts`）与可选 `templateDirs` 注册为全局命令；
 * - 项目目录（`<projectRoot>/.majia/prompts`）通过 `agent.ctx.get('commands')` 注册为各 agent
 *   作用域命令，按 DSH 作用域层规则同名遮蔽全局模板（项目覆盖全局）。
 */
import { readdir, readFile, writeFile, mkdir, unlink } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join, dirname, resolve } from 'node:path'
import { homedir } from 'node:os'

export const TEMPLATE_NAME_RE = /^[a-z][a-z0-9_-]*$/
const MAX_PENDING = 20
const PENDING_TTL_MS = 60_000

/** Pi 风格参数拆分：空格分隔，支持单/双引号与反斜杠转义。 */
export function splitArgs(raw) {
  const text = String(raw ?? '')
  const args = []
  let cur = ''
  let quote = ''
  let has = false
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]
    if (quote) {
      if (ch === quote) { quote = ''; continue }
      if (ch === '\\' && quote === '"' && i + 1 < text.length) { cur += text[++i]; continue }
      cur += ch
      continue
    }
    if (ch === '"' || ch === "'") { quote = ch; has = true; continue }
    if (/\s/.test(ch)) {
      if (has) { args.push(cur); cur = ''; has = false }
      continue
    }
    if (ch === '\\' && i + 1 < text.length) { cur += text[++i]; has = true; continue }
    cur += ch
    has = true
  }
  if (has) args.push(cur)
  return args
}

/** 展开 `$1/$@/$ARGUMENTS/${1:-默认}/${@:N}/${@:N:L}`；参数值不二次扫描。 */
export function expandTemplate(body, rawInput) {
  const args = splitArgs(rawInput)
  const all = () => args.join(' ')
  return String(body ?? '').replace(/\$\{([^{}]+)\}|\$(ARGUMENTS|@|[1-9][0-9]*)/g, (match, expr, simple) => {
    if (simple) {
      if (simple === '@' || simple === 'ARGUMENTS') return all()
      return args[Number(simple) - 1] ?? ''
    }
    const s = String(expr).trim()
    let m
    if ((m = /^(\d+):-([\s\S]*)$/.exec(s))) {
      const value = args[Number(m[1]) - 1]
      return value === undefined || value === '' ? m[2] : value
    }
    if ((m = /^@:-([\s\S]*)$/.exec(s))) return args.length > 0 ? all() : m[1]
    if ((m = /^@:(\d+):(\d+)$/.exec(s))) {
      const start = Math.max(0, Number(m[1]) - 1)
      return args.slice(start, start + Number(m[2])).join(' ')
    }
    if ((m = /^@:(\d+)$/.exec(s))) return args.slice(Math.max(0, Number(m[1]) - 1)).join(' ')
    if ((m = /^(\d+)$/.exec(s))) return args[Number(m[1]) - 1] ?? ''
    if (s === '@' || s === 'ARGUMENTS') return all()
    return match
  })
}

function unquote(value) {
  const v = String(value ?? '').trim()
  if (v.length >= 2 && ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'")))) {
    if (v.startsWith('"')) { try { return JSON.parse(v) } catch { /* fall through */ } }
    return v.slice(1, -1)
  }
  return v
}

/** 解析一个模板文件；frontmatter 只认 description / argument-hint。 */
export function parseTemplateFile(text, name) {
  const raw = String(text ?? '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
  const lines = raw.split('\n')
  const meta = {}
  let body = raw
  if (lines[0]?.trim() === '---') {
    const end = lines.findIndex((line, i) => i > 0 && line.trim() === '---')
    if (end !== -1) {
      for (const line of lines.slice(1, end)) {
        const at = line.indexOf(':')
        if (at <= 0) continue
        const key = line.slice(0, at).trim()
        if (key === 'description') meta.description = unquote(line.slice(at + 1))
        else if (key === 'argument-hint' || key === 'argumentHint') meta.argumentHint = unquote(line.slice(at + 1))
      }
      body = lines.slice(end + 1).join('\n')
    }
  }
  body = body.replace(/^\n+/, '').replace(/\s+$/, '')
  const firstLine = body.split('\n').map(line => line.trim()).find(Boolean) ?? ''
  const description = String(meta.description ?? '').trim() || firstLine.slice(0, 60)
  return { name, description, argumentHint: String(meta.argumentHint ?? '').trim(), body }
}

/** 写回模板文件：frontmatter 值用 JSON 字符串，YAML 可解析。 */
export function serializeTemplate({ description = '', argumentHint = '', body = '' }) {
  const lines = ['---']
  if (description) lines.push(`description: ${JSON.stringify(String(description))}`)
  if (argumentHint) lines.push(`argument-hint: ${JSON.stringify(String(argumentHint))}`)
  lines.push('---', '', String(body).replace(/\r\n?/g, '\n').replace(/^\n+/, '').replace(/\s+$/, ''))
  return `${lines.join('\n')}\n`
}

function expandHome(p) {
  const value = String(p ?? '')
  if (value === '~') return homedir()
  if (value.startsWith('~/')) return join(homedir(), value.slice(2))
  return value
}

/** 从会话 cwd 向上找最近的 .git 目录（兼容 worktree 的 .git 文件）。 */
export function findProjectRoot(cwd) {
  let dir = cwd ? resolve(String(cwd)) : ''
  if (!dir) return ''
  for (;;) {
    if (existsSync(join(dir, '.git'))) return dir
    const parent = dirname(dir)
    if (parent === dir) return ''
    dir = parent
  }
}

async function readTemplatesInDir(dir, source) {
  const out = []
  let entries
  try { entries = await readdir(dir, { withFileTypes: true }) } catch { return out }
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith('.md')) continue
    const name = entry.name.slice(0, -3)
    if (!TEMPLATE_NAME_RE.test(name)) continue
    const path = join(dir, entry.name)
    try {
      const text = await readFile(path, 'utf8')
      const parsed = parseTemplateFile(text, name)
      out.push({ ...parsed, source, path, error: '' })
    } catch (error) {
      out.push({ name, description: '', argumentHint: '', body: '', source, path, error: String(error?.message ?? error) })
    }
  }
  return out
}

async function listTemplateNames(dir) {
  const names = []
  let entries
  try { entries = await readdir(dir, { withFileTypes: true }) } catch { return names }
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith('.md')) continue
    const name = entry.name.slice(0, -3)
    if (TEMPLATE_NAME_RE.test(name)) names.push(name)
  }
  return names
}

function commandNames(commands, scope) {
  try {
    const list = commands?.list?.(scope) ?? []
    return new Set(list.map(item => (typeof item === 'string' ? item : item?.name)).filter(Boolean))
  } catch { return new Set() }
}

function commandsFor(context) {
  try {
    if (!context) return null
    if (typeof context.get === 'function') {
      const svc = context.get('commands')
      if (svc) return svc
    }
    return context.commands ?? null
  } catch { return context?.commands ?? null }
}

/**
 * 创建模板功能实例。宿主只通过这个对象接入 index.js，便于单测和合并。
 * `liveAgents` 返回当前存活的 agent 列表（用于按 agent 作用域注册项目模板）。
 */
export function createTemplateFeature({ ctx, getStateFile, effectiveModeId = () => '', modeOf, getLocale = () => 'zh', config = {}, liveAgents = () => [] }) {
  const registeredGlobal = new Map()
  const failedGlobal = new Set()
  /** agent -> Map(name -> { dispose, sig, tpl, root }) */
  const registeredScoped = new Map()
  /** agent -> Set(name) 注册失败的模板名 */
  const failedScoped = new Map()
  const cleanedAgents = new WeakSet()
  const pending = new Map()
  let disposed = false
  let syncChain = Promise.resolve()

  const locale = () => String(getLocale?.() ?? 'zh')
  const zh = () => /^zh/i.test(locale())
  const message = (z, e) => (zh() ? z : e)
  const globalDir = () => join(dirname(getStateFile()), 'majia-prompts')
  const extraDirs = () => (Array.isArray(config.templateDirs) ? config.templateDirs : [])
    .filter(item => typeof item === 'string' && item.trim() !== '')
    .map(item => resolve(expandHome(item.trim())))
  const liveList = () => { try { return liveAgents() ?? [] } catch { return [] } }
  const projectRootOf = (agent) => findProjectRoot(agent?.session?.header?.cwd ?? '')
  const projectDirOf = (agent) => {
    const root = projectRootOf(agent)
    return root ? join(root, '.majia', 'prompts') : ''
  }
  const sigOf = (tpl) => JSON.stringify([tpl.description, tpl.argumentHint, tpl.body, tpl.path])
  function prunePending() {
    const now = Date.now()
    for (const [key, queue] of pending) {
      const kept = queue.filter(item => item.expiresAt > now)
      if (kept.length === 0) pending.delete(key)
      else pending.set(key, kept)
    }
  }

  function enqueue(sessionId, name, text) {
    prunePending()
    const key = `${sessionId}\u0000${name}`
    const queue = pending.get(key) ?? []
    queue.push({ text, expiresAt: Date.now() + PENDING_TTL_MS })
    while (queue.length > MAX_PENDING) queue.shift()
    pending.set(key, queue)
  }

  function take(sessionId, name) {
    prunePending()
    const key = `${sessionId}\u0000${name}`
    const queue = pending.get(key)
    if (!queue || queue.length === 0) return null
    const item = queue.shift()
    if (queue.length === 0) pending.delete(key)
    return item?.text ?? null
  }

  function makeDefinition(name, tpl) {
    const hint = String(tpl.argumentHint ?? '').trim()
    return {
      name,
      description: tpl.description || name,
      // 始终声明非空 input：DSH 对没有 input 的命令不接收自由文本参数，
      // 不带 argument-hint 的模板若不声明，`/name 参数` 会被当成普通消息发给模型。
      input: { hint: hint || message('参数', 'Arguments') },
      recordInput: false,
      handler: ({ agent, rawInput } = {}) => {
        try {
          const mode = agent ? modeOf(agent) : undefined
          const rule = mode?.templates
          if (rule?.scope === 'off') {
            return { kind: 'error', text: message('当前马甲已关闭模板命令', 'Templates are disabled for this majia') }
          }
          if (rule?.scope === 'allow' && !(Array.isArray(rule.allow) && rule.allow.includes(name))) {
            return { kind: 'error', text: message(`当前马甲不允许模板 /${name}`, `Template /${name} is not allowed for this majia`) }
          }
          const text = expandTemplate(tpl.body, rawInput)
          if (agent?.id) enqueue(agent.id, name, text)
          return { kind: 'success', text: message('已填入输入框，请编辑后发送', 'Inserted into the composer — edit and send') }
        } catch (error) {
          return { kind: 'error', text: String(error?.message ?? error) }
        }
      },
    }
  }

  function mergeList(lists) {
    const merged = new Map()
    for (const items of lists) {
      for (const item of items) if (!merged.has(item.name)) merged.set(item.name, item)
    }
    return [...merged.values()].sort((a, b) => a.name.localeCompare(b.name))
  }

  async function globalItems() {
    const lists = [await readTemplatesInDir(globalDir(), 'global')]
    for (const dir of extraDirs()) lists.push(await readTemplatesInDir(dir, 'extra'))
    return mergeList(lists)
  }

  /** 有效视图里不属于我们的命令名（内置或其它插件）。 */
  function foreignNames(commands, scope, agent) {
    const names = commandNames(commands, scope)
    for (const name of registeredGlobal.keys()) names.delete(name)
    const map = agent ? registeredScoped.get(agent) : null
    if (map) for (const name of map.keys()) names.delete(name)
    return names
  }

  async function syncGlobal(commands) {
    const items = await globalItems()
    failedGlobal.clear()
    const wanted = new Map(items.filter(t => !t.error).map(t => [t.name, t]))
    for (const [name, entry] of [...registeredGlobal]) {
      const next = wanted.get(name)
      if (next && entry.sig === sigOf(next)) continue
      try { entry.dispose() } catch { /* ignore */ }
      registeredGlobal.delete(name)
    }
    for (const [name, tpl] of wanted) {
      if (registeredGlobal.has(name)) continue
      const foreign = foreignNames(commands, undefined, null)
      if (foreign.has(name)) { failedGlobal.add(name); continue }
      try {
        const dispose = commands.register(makeDefinition(name, tpl))
        registeredGlobal.set(name, { dispose, sig: sigOf(tpl) })
      } catch { failedGlobal.add(name) }
    }
  }

  async function syncAgent(agent, rootCommands) {
    const dir = projectDirOf(agent)
    const root = projectRootOf(agent)
    let items = []
    if (dir) items = await readTemplatesInDir(dir, 'project')
    const wanted = new Map(items.filter(t => !t.error).map(t => [t.name, t]))

    let map = registeredScoped.get(agent)
    if (!map) { map = new Map(); registeredScoped.set(agent, map) }
    for (const [name, entry] of [...map]) {
      const next = wanted.get(name)
      if (next && entry.sig === sigOf(next) && entry.root === root) continue
      try { entry.dispose() } catch { /* ignore */ }
      map.delete(name)
    }

    const scopedCtx = agent?.ctx
    const scopedCommands = scopedCtx ? commandsFor(scopedCtx) : null
    const foreignBefore = foreignNames(rootCommands, agent, agent)
    if (dir && scopedCommands?.register) {
      for (const [name, tpl] of wanted) {
        if (map.has(name)) continue
        if (foreignBefore.has(name)) continue
        try {
          const dispose = scopedCommands.register(makeDefinition(name, tpl))
          map.set(name, { dispose, sig: sigOf(tpl), root })
        } catch { /* 冲突等注册失败在下方 failed 统计 */ }
      }
      if (!cleanedAgents.has(agent) && typeof scopedCtx.effect === 'function') {
        try {
          cleanedAgents.add(agent)
          scopedCtx.effect(() => () => {
            registeredScoped.delete(agent)
            failedScoped.delete(agent)
          })
        } catch { /* ignore */ }
      }
    }

    const failed = new Set()
    const foreign = foreignNames(rootCommands, agent, agent)
    for (const item of items) if (foreign.has(item.name)) failed.add(item.name)
    failedScoped.set(agent, failed)
    if (map.size === 0) registeredScoped.delete(agent)
  }

  async function syncCommands() {
    if (disposed) return
    const commands = commandsFor(ctx)
    if (!commands?.register) return
    await syncGlobal(commands)
    const live = liveList()
    for (const agent of [...registeredScoped.keys()]) {
      if (!live.includes(agent)) {
        for (const entry of registeredScoped.get(agent).values()) { try { entry.dispose() } catch { /* ignore */ } }
        registeredScoped.delete(agent)
        failedScoped.delete(agent)
      }
    }
    for (const agent of live) await syncAgent(agent, commands)
  }

  function scheduleSync() {
    syncChain = syncChain.then(syncCommands).catch(() => {})
    return syncChain
  }

  async function scan(agent) {
    const lists = []
    if (agent) {
      const dir = projectDirOf(agent)
      if (dir) lists.push(await readTemplatesInDir(dir, 'project'))
    }
    lists.push(await globalItems())
    const merged = mergeList(lists)
    const commands = commandsFor(ctx)
    if (!commands?.register) return merged.map(item => ({ ...item, conflict: false }))
    const foreign = foreignNames(commands, agent ?? undefined, agent)
    return merged.map(item => ({ ...item, conflict: foreign.has(item.name) }))
  }

  async function namesFor(agent) {
    const names = new Set()
    if (agent) {
      const dir = projectDirOf(agent)
      if (dir) for (const n of await listTemplateNames(dir)) names.add(n)
    }
    for (const n of await listTemplateNames(globalDir())) names.add(n)
    for (const dir of extraDirs()) for (const n of await listTemplateNames(dir)) names.add(n)
    return [...names]
  }

  async function saveTemplate({ name, description, argumentHint, body } = {}) {
    const id = String(name ?? '').trim()
    if (!TEMPLATE_NAME_RE.test(id)) throw new Error(message('模板名只能用小写字母、数字、_、-，且以字母开头', 'Template name must match [a-z][a-z0-9_-]*'))
    if (typeof body !== 'string' || body.trim() === '') throw new Error(message('模板正文不能为空', 'Template body is required'))
    if (typeof description !== 'string' && description !== undefined) throw new Error(message('说明必须是字符串', 'Description must be a string'))
    if (argumentHint !== undefined && typeof argumentHint !== 'string') throw new Error(message('参数提示必须是字符串', 'Argument hint must be a string'))
    await mkdir(globalDir(), { recursive: true })
    const cleanDescription = String(description ?? '').trim()
    const cleanHint = String(argumentHint ?? '').trim()
    await writeFile(join(globalDir(), `${id}.md`), serializeTemplate({ description: cleanDescription, argumentHint: cleanHint, body }), 'utf8')
    await scheduleSync()
    return id
  }

  async function deleteTemplate(name) {
    const id = String(name ?? '').trim()
    if (!TEMPLATE_NAME_RE.test(id)) throw new Error(message('模板名非法', 'Invalid template name'))
    try { await unlink(join(globalDir(), `${id}.md`)) } catch (error) {
      if (error?.code !== 'ENOENT') throw error
    }
    await scheduleSync()
  }

  async function handleApi({ req, action, url, session, agent, send }) {
    if (req.method === 'GET' && action === 'templates') {
      const templates = await scan(agent)
      const mode = agent ? modeOf(agent) : undefined
      const scopeRule = mode?.templates ?? { scope: 'all', allow: [] }
      send(200, {
        ok: true,
        templates,
        session: session || '',
        active: session ? effectiveModeId(session) : '',
        modeTemplates: scopeRule,
        commandsSupported: Boolean(commandsFor(ctx)?.register),
      })
      return true
    }
    if (req.method === 'POST' && action === 'template-save') {
      const body = JSON.parse(await readBody(req) || '{}')
      await saveTemplate(body)
      send(200, { ok: true, templates: await scan(agent) })
      return true
    }
    if (req.method === 'POST' && action === 'template-delete') {
      const body = JSON.parse(await readBody(req) || '{}')
      await deleteTemplate(body.name)
      send(200, { ok: true, templates: await scan(agent) })
      return true
    }
    if (req.method === 'POST' && action === 'template-take') {
      const body = JSON.parse(await readBody(req) || '{}')
      const sid = String(body.session ?? '')
      const name = String(body.name ?? '')
      if (!sid || !name) { send(400, { ok: false, error: message('缺少 session 或模板名', 'session and template name are required') }); return true }
      const text = take(sid, name)
      if (text === null) { send(404, { ok: false, error: message('模板结果已过期或不存在', 'Template result expired or missing') }); return true }
      send(200, { ok: true, text })
      return true
    }
    if (req.method === 'POST' && action === 'templates-reload') {
      await scheduleSync()
      send(200, { ok: true, templates: await scan(agent) })
      return true
    }
    return false
  }

  let offCreated = null
  try {
    offCreated = ctx.on?.('agent/created', () => { scheduleSync() }) ?? null
  } catch { /* ignore */ }

  function dispose() {
    disposed = true
    try { offCreated?.() } catch { /* ignore */ }
    for (const entry of registeredGlobal.values()) { try { entry.dispose() } catch { /* ignore */ } }
    registeredGlobal.clear()
    for (const map of registeredScoped.values()) {
      for (const entry of map.values()) { try { entry.dispose() } catch { /* ignore */ } }
    }
    registeredScoped.clear()
    failedGlobal.clear()
    failedScoped.clear()
    pending.clear()
  }

  return {
    handleApi,
    syncCommands: scheduleSync,
    list: scan,
    namesFor,
    saveTemplate,
    deleteTemplate,
    take,
    dispose,
    __test: { enqueue, pendingSize: () => pending.size, prunePending },
  }
}

async function readBody(req) {
  const chunks = []
  for await (const chunk of req) chunks.push(chunk)
  return Buffer.concat(chunks).toString('utf8')
}
