/**
 * 马甲：决定一个会话给模型看什么——工具、提示段、人格、模型、技能目录。
 *
 * 界面在 Web 里：输入框下方切换，设置页里配置。这里只做三件事：
 * 存马甲定义、把定义翻译成四个过滤点、开一组给界面用的接口。
 *
 * 与 preset 不重叠：preset 决定装哪些插件且开聊即锁；马甲随时换、不重挂插件树。
 */
import { randomUUID } from 'node:crypto'
import { readFile, writeFile, mkdir, stat } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, resolve } from 'node:path'
import { LOCALES, makeT, resolveLocale } from './i18n.js'
import { createTemplateFeature, TEMPLATE_NAME_RE } from './templates.js'
import { createToolJsonRepair } from './tool-json-repair.js'
import { createZuitiFeature } from './zuiti.js'

export const name = 'majia'
export const inject = ['tools', 'systemPrompt', 'webServer']

/** 当前文案。apply 里按 config.locale 重新绑定；模块级函数读它。 */
let t = makeT(resolveLocale())
let locale = resolveLocale()

/**
 * capability 永远常驻，任何马甲都收不起来。
 * 它是「大纲」「收起」两档的调用通路：把它收起来，这两档的工具就全废了，
 * 三档机制本身就不成立了。switch_mode 不在此列——切不切马甲由马甲自己决定。
 */
const ENTRY_TOOLS = new Set(['capability'])
const PATCH_MARK = Symbol.for('dsh-majia.patched')
const ASSEMBLE_PATCH_MARK = Symbol.for('dsh-majia.assemble-patched')
const OVERRIDE_MODES = new Set(['replace', 'prepend', 'append'])
const FORBIDDEN_PARAM_KEYS = new Set(['__proto__', 'constructor', 'prototype'])
const FORBIDDEN_SCHEMA_FIELDS = new Set(['type', 'enum', 'required', 'properties', 'additionalProperties', 'name', 'items'])

function applyTextOverride(original, rule) {
  const base = String(original ?? '')
  if (!rule || typeof rule !== 'object') return base
  const mode = rule.mode
  if (!OVERRIDE_MODES.has(mode)) return base
  const raw = 'text' in rule ? rule.text : rule.description
  if (typeof raw !== 'string') return base
  if (mode === 'replace') return raw
  if (raw === '') return base
  if (mode === 'prepend') return base ? `${raw}\n${base}` : raw
  return base ? `${base}\n${raw}` : raw
}

function hasDangerousSegment(path) {
  return String(path ?? '').split('.').some(seg => FORBIDDEN_PARAM_KEYS.has(seg))
}

function flattenParamPaths(parameters, prefix = '', requiredSet = null) {
  const out = []
  if (!parameters || typeof parameters !== 'object') return out
  const props = parameters.properties
  if (!props || typeof props !== 'object') return out
  const req = requiredSet ?? new Set(Array.isArray(parameters.required) ? parameters.required : [])
  for (const [key, schema] of Object.entries(props)) {
    if (FORBIDDEN_PARAM_KEYS.has(key) || !schema || typeof schema !== 'object') continue
    const path = prefix ? `${prefix}.properties.${key}` : key
    out.push({
      path,
      type: Array.isArray(schema.type) ? schema.type.join('|') : String(schema.type ?? ''),
      required: !prefix && req.has(key),
      description: String(schema.description ?? ''),
    })
    if (schema.properties && typeof schema.properties === 'object') {
      out.push(...flattenParamPaths(schema, path, new Set(Array.isArray(schema.required) ? schema.required : [])))
    }
    if (schema.items && typeof schema.items === 'object' && schema.items.properties) {
      out.push(...flattenParamPaths(schema.items, `${path}.items`, new Set(Array.isArray(schema.items.required) ? schema.items.required : [])))
    }
  }
  return out
}

function resolveParamNode(parameters, path) {
  if (!parameters || typeof parameters !== 'object' || !path || hasDangerousSegment(path)) return null
  const segs = String(path).split('.').filter(Boolean)
  if (segs.length === 0) return null
  let cur = parameters
  for (let i = 0; i < segs.length; i += 1) {
    const seg = segs[i]
    if (!cur || typeof cur !== 'object') return null
    if (i === 0 && cur.properties && Object.prototype.hasOwnProperty.call(cur.properties, seg)) {
      cur = cur.properties[seg]
    } else if (Object.prototype.hasOwnProperty.call(cur, seg)) {
      cur = cur[seg]
    } else {
      return null
    }
  }
  return cur && typeof cur === 'object' ? cur : null
}

function applyToolOverrides(toolName, description, parameters, mode) {
  const rule = mode?.tools?.overrides?.[toolName]
  if (!rule || typeof rule !== 'object') {
    return { description: description ?? '', parameters, applied: false }
  }
  let nextDesc = description ?? ''
  let applied = false
  if (typeof rule.description === 'string' && OVERRIDE_MODES.has(rule.mode) && (rule.mode === 'replace' || rule.description !== '')) {
    nextDesc = applyTextOverride(nextDesc, { mode: rule.mode, text: rule.description })
    applied = true
  }
  let nextParams = parameters
  if (rule.params && typeof rule.params === 'object' && parameters && typeof parameters === 'object') {
    let cloned = null
    for (const [path, pRule] of Object.entries(rule.params)) {
      if (!pRule || typeof pRule !== 'object' || !OVERRIDE_MODES.has(pRule.mode)) continue
      if (typeof pRule.description !== 'string' || (pRule.mode !== 'replace' && pRule.description === '')) continue
      if (hasDangerousSegment(path)) continue
      if (!cloned) cloned = structuredClone(parameters)
      const node = resolveParamNode(cloned, path)
      if (!node) continue
      node.description = applyTextOverride(node.description, { mode: pRule.mode, text: pRule.description })
      applied = true
    }
    if (cloned) nextParams = cloned
  }
  return { description: nextDesc, parameters: nextParams, applied }
}

function validateModes(modes, requiredContexts = new Set()) {
  const ids = new Set()
  const checkTextRule = (rule, label, textKey) => {
    if (rule == null) return
    if (typeof rule !== 'object' || Array.isArray(rule)) throw new Error(`${label} 必须是对象`)
    if (rule.mode !== undefined && !OVERRIDE_MODES.has(rule.mode)) {
      throw new Error(`${label}.mode 非法：${String(rule.mode)}（仅支持 replace/prepend/append）`)
    }
    if (rule[textKey] !== undefined && typeof rule[textKey] !== 'string') {
      throw new Error(`${label}.${textKey} 必须是字符串`)
    }
    for (const bad of FORBIDDEN_SCHEMA_FIELDS) {
      if (Object.prototype.hasOwnProperty.call(rule, bad)) {
        throw new Error(`${label} 不允许修改 schema 字段：${bad}`)
      }
    }
  }
  for (const mode of modes) {
    if (!mode?.id || ids.has(mode.id)) throw new Error(t('ui.error.missingModeId'))
    ids.add(mode.id)
    const secOv = mode.sections?.overrides
    if (secOv !== undefined) {
      if (!secOv || typeof secOv !== 'object' || Array.isArray(secOv)) throw new Error(`mode ${mode.id}: sections.overrides 必须是对象`)
      for (const [name, rule] of Object.entries(secOv)) {
        checkTextRule(rule, `sections.overrides.${name}`, 'text')
      }
    }
    const ctxDrop = mode.contexts?.drop
    if (Array.isArray(ctxDrop)) {
      for (const name of ctxDrop) {
        if (requiredContexts.has(name)) {
          throw new Error(`核心运行时上下文 ${name} 为必填项，不允许遮蔽（drop）`)
        }
      }
    }
    const ctxOv = mode.contexts?.overrides
    if (ctxOv !== undefined) {
      if (!ctxOv || typeof ctxOv !== 'object' || Array.isArray(ctxOv)) throw new Error(`mode ${mode.id}: contexts.overrides 必须是对象`)
      for (const [name, rule] of Object.entries(ctxOv)) {
        checkTextRule(rule, `contexts.overrides.${name}`, 'text')
        if (requiredContexts.has(name) && rule?.mode === 'replace') {
          throw new Error(`核心运行时上下文 ${name} 为必填项，仅允许 append，不允许 replace`)
        }
      }
    }
    const msgOv = mode.messages?.overrides
    if (msgOv !== undefined) {
      if (!msgOv || typeof msgOv !== 'object' || Array.isArray(msgOv)) throw new Error(`mode ${mode.id}: messages.overrides 必须是对象`)
      for (const [kind, rule] of Object.entries(msgOv)) {
        if (!rule || typeof rule !== 'object' || Array.isArray(rule)) throw new Error(`messages.overrides.${kind} 必须是对象`)
        if (!OVERRIDE_MODES.has(rule.mode)) {
          throw new Error(`messages.overrides.${kind}.mode 非法：${String(rule.mode)}（仅支持 replace/prepend/append）`)
        }
        if (typeof rule.text !== 'string') throw new Error(`messages.overrides.${kind}.text 必须是字符串`)
      }
    }
    const custom = mode.messages?.custom
    if (custom !== undefined) {
      if (!Array.isArray(custom)) throw new Error(`mode ${mode.id}: messages.custom 必须是数组`)
      const noteIds = new Set()
      for (const item of custom) {
        if (!item || typeof item !== 'object' || Array.isArray(item)) throw new Error(`mode ${mode.id}: messages.custom 条目必须是对象`)
        if (typeof item.id !== 'string' || item.id === '') throw new Error(`mode ${mode.id}: messages.custom 条目缺少 id`)
        if (noteIds.has(item.id)) throw new Error(`mode ${mode.id}: messages.custom id 重复：${item.id}`)
        noteIds.add(item.id)
        if (typeof item.text !== 'string') throw new Error(`messages.custom.${item.id}.text 必须是字符串`)
        if (item.enabled !== undefined && typeof item.enabled !== 'boolean') throw new Error(`messages.custom.${item.id}.enabled 必须是布尔`)
        if (item.timing !== undefined && item.timing !== 'every' && item.timing !== 'first') {
          throw new Error(`messages.custom.${item.id}.timing 非法：${String(item.timing)}（仅支持 every/first）`)
        }
      }
    }
    const toolOv = mode.tools?.overrides
    if (toolOv !== undefined) {
      if (!toolOv || typeof toolOv !== 'object' || Array.isArray(toolOv)) throw new Error(`mode ${mode.id}: tools.overrides 必须是对象`)
      for (const [toolName, rule] of Object.entries(toolOv)) {
        checkTextRule(rule, `tools.overrides.${toolName}`, 'description')
        if (rule?.params !== undefined) {
          if (!rule.params || typeof rule.params !== 'object' || Array.isArray(rule.params)) {
            throw new Error(`tools.overrides.${toolName}.params 必须是对象`)
          }
          for (const [path, pRule] of Object.entries(rule.params)) {
            if (hasDangerousSegment(path)) {
              throw new Error(`tools.overrides.${toolName}.params 含非法路径：${path}`)
            }
            checkTextRule(pRule, `tools.overrides.${toolName}.params.${path}`, 'description')
          }
        }
      }
    }
    const hints = mode.tools?.outlineHints
    if (hints !== undefined) {
      if (!hints || typeof hints !== 'object' || Array.isArray(hints)) throw new Error(`mode ${mode.id}: tools.outlineHints 必须是对象`)
      for (const [toolName, text] of Object.entries(hints)) {
        if (typeof text !== 'string') throw new Error(`tools.outlineHints.${toolName} 必须是字符串`)
      }
    }
    const zuitiRule = mode.zuiti
    if (zuitiRule !== undefined) {
      if (!zuitiRule || typeof zuitiRule !== 'object' || Array.isArray(zuitiRule)) throw new Error(`mode ${mode.id}: zuiti 必须是对象`)
      if (zuitiRule.enabled !== undefined && typeof zuitiRule.enabled !== 'boolean') {
        throw new Error(`mode ${mode.id}: zuiti.enabled 必须是布尔值`)
      }
      if (zuitiRule.promptId !== undefined && (typeof zuitiRule.promptId !== 'string' || zuitiRule.promptId.trim() === '')) {
        throw new Error(`mode ${mode.id}: zuiti.promptId 必须是非空字符串`)
      }
    }
    const tplRule = mode.templates
    if (tplRule !== undefined) {
      if (!tplRule || typeof tplRule !== 'object' || Array.isArray(tplRule)) throw new Error(`mode ${mode.id}: templates 必须是对象`)
      if (tplRule.scope !== undefined && !['all', 'allow', 'off'].includes(tplRule.scope)) {
        throw new Error(`mode ${mode.id}: templates.scope 非法：${String(tplRule.scope)}（仅支持 all/allow/off）`)
      }
      if (tplRule.allow !== undefined) {
        if (!Array.isArray(tplRule.allow) || tplRule.allow.some(name => typeof name !== 'string' || name.trim() === '')) {
          throw new Error(`mode ${mode.id}: templates.allow 必须是非空字符串数组`)
        }
        const badName = tplRule.allow.find(name => !TEMPLATE_NAME_RE.test(name))
        if (badName !== undefined) throw new Error(`mode ${mode.id}: templates.allow 含非法模板名：${badName}`)
      }
    }
  }
}

function applyPresentationOverrides(presentation, mode, toolNames = [], sectionNames = []) {
  if (!presentation || !mode) return presentation
  const secDrop = new Set(mode.sections?.drop ?? [])
  const ctxDrop = new Set(mode.contexts?.drop ?? [])
  const autoDropped = new Set(autoDropForMode(mode, toolNames, sectionNames))
  const secOv = mode.sections?.overrides ?? {}
  const ctxOv = mode.contexts?.overrides ?? {}
  let changed = false

  if (Array.isArray(presentation.sections)) {
    for (const sec of presentation.sections) {
      if (!sec?.name || sec.complete === true) continue
      if (secDrop.has(sec.name) || autoDropped.has(sec.name)) continue
      const rule = secOv[sec.name]
      if (!rule || !OVERRIDE_MODES.has(rule.mode) || typeof rule.text !== 'string' || (rule.mode !== 'replace' && rule.text === '')) continue
      const next = applyTextOverride(sec.text, rule)
      if (next !== sec.text) { sec.text = next; changed = true }
    }
  }
  if (Array.isArray(presentation.contexts)) {
    for (const ctxItem of presentation.contexts) {
      if (!ctxItem?.name) continue
      const isReq = ctxItem.required === true
      if (!isReq && ctxDrop.has(ctxItem.name)) continue
      const rule = ctxOv[ctxItem.name]
      if (!rule || !OVERRIDE_MODES.has(rule.mode) || typeof rule.text !== 'string' || (rule.mode !== 'replace' && rule.text === '')) continue
      if (isReq && rule.mode !== 'append') continue
      const next = applyTextOverride(ctxItem.text, rule)
      if (next !== ctxItem.text) { ctxItem.text = next; changed = true }
    }
  }
  if (changed) assembleStats.overridesApplied += 1
  return presentation
}

/** 马甲定义与当前会话的选择。都是派生缓存，真源在 stateFile。 */
let state = { modes: [], active: {}, default: '' }
let stateFile = ''
let ready = Promise.resolve()
let runtimeCtx = null
let warnedNarrowCheck = false
const baseline = new WeakMap()

function methodOwner(value, target) {
  let owner = value
  while (owner !== null && owner !== Object.prototype) {
    if (Object.prototype.hasOwnProperty.call(owner, target)) return owner
    owner = Object.getPrototypeOf(owner)
  }
  return undefined
}

function matches(pattern, text) {
  if (typeof pattern !== 'string') return false
  if (pattern.endsWith('*')) return text.startsWith(pattern.slice(0, -1))
  return text === pattern
}

/** 会话显式选过就用它；子代理没选过就沿父会话往上找；都没条目才落到默认马甲。显式关掉马甲记空串。 */
function effectiveModeId(sessionId, ctx = runtimeCtx) {
  if (!sessionId) return ''
  let current = sessionId
  const visited = new Set()
  while (current && !visited.has(current)) {
    if (current in state.active) return state.active[current] ?? ''
    visited.add(current)
    const header = findAgent(ctx, current)?.session?.header
    if (header?.origin !== 'subagent' || !header.parentSession) break
    current = header.parentSession
  }
  return state.default ?? ''
}

/** 只有子代理自己的 restrict 白名单代表专用工具集，不再二次裁剪。
 * 继承的限制、Timeline 等插件追加的 deny 和执行守卫均由 DSH 保留，不因此跳过马甲。
 */
function hasOwnToolAllowlist(ctx, agent) {
  if (agent?.session?.header?.origin !== 'subagent') return false
  try {
    const layers = ctx.tools?.layers
    if (typeof layers?.peek !== 'function') throw new Error('unexpected tools.layers shape')
    const layer = layers.peek(agent)
    if (layer === undefined) return false
    for (const rule of layer.restrictions.values()) {
      if (rule.allow instanceof Set) return true
    }
    return false
  } catch (error) {
    if (!warnedNarrowCheck) {
      warnedNarrowCheck = true
      ctx.logger?.warn?.(`[majia] failed to inspect external subagent narrowing, falling back to mode filter: ${error?.message ?? error}`)
    }
    return false
  }
}

function modeOf(agent) {
  const id = agent ? effectiveModeId(agent.id) : ''
  return id ? state.modes.find(m => m.id === id) : undefined
}

function modeById(id) {
  return state.modes.find(m => m.id === id)
}

/** 工具在这个马甲下是常驻、大纲还是收起。 */
function tierOfMode(mode, toolName) {
  if (ENTRY_TOOLS.has(toolName)) return 'resident'
  if (!mode) return 'resident'
  const tools = mode.tools ?? {}
  const explicit = tools.tiers?.[toolName]
  if (explicit === 'resident' || explicit === 'outline' || explicit === 'hidden') return explicit
  for (const rule of tools.rules ?? []) {
    if ((rule.match ?? []).some(p => matches(p, toolName))) return rule.tier ?? 'resident'
  }
  const only = tools.only ?? []
  if (only.length > 0) {
    if (only.includes(toolName)) return 'resident'
    if ((tools.outline ?? []).includes(toolName)) return 'outline'
    return 'hidden'
  }
  if ((tools.outline ?? []).includes(toolName)) return 'outline'
  if ((tools.hidden ?? []).includes(toolName)) return 'hidden'
  return tools.default ?? 'resident'
}

function tierOf(agent, toolName) {
  return tierOfMode(modeOf(agent), toolName)
}

/** 记录每个会话最近一次过滤时是否因外层缺少 capability 而跳过大纲折叠。 */
const outlineSkippedMap = new WeakMap()

function hasCapabilityInDefs(defs) {
  return Array.isArray(defs) && defs.some(def => def?.name === 'capability')
}

/**
 * 当外层隔离策略（如 agent-team preset 的 tools.restrict）未放行 capability 时，
 * outline 档位不能被折叠，否则模型既看不到原工具也没有 capability 入口。
 * 此时 outline 自动回退为 resident 透传，hidden 仍保持隐藏。
 */
function effectiveTier(agent, toolName, hasCapability) {
  const tier = tierOf(agent, toolName)
  return !hasCapability && tier === 'outline' ? 'resident' : tier
}

/**
 * 工具段名 → 相关工具名。
 * DSH 的 `tool:*` 段名和工具名不是一一对应（tool:jobs → job_*、tool:pty → terminal_*），
 * 映射不到的段保守保留，不乱藏。
 */
const SECTION_TOOL_ALIASES = {
  pty: ['terminal'],
  jobs: ['job'],
  goal: ['goal', 'exit_plan_mode'],
  schedule: ['schedule'],
  subagent: ['subagent', 'list_agents', 'interrupt_agent', 'send_message', 'wait_agent', 'list_subagent_models', 'team_task', 'workflow'],
  workflow: ['workflow'],
}

function relatedTools(sectionName, toolNames) {
  if (!sectionName.startsWith('tool:')) return []
  const key = sectionName.slice(5)
  const group = SECTION_TOOL_ALIASES[key]
  if (group) {
    return toolNames.filter(name => group.some(word =>
      name === word || name.startsWith(`${word}_`) || name.endsWith(`_${word}`) || name.includes(word)))
  }
  return toolNames.filter(name => name === key || name.startsWith(`${key}_`) || name.endsWith(`_${key}`))
}

/**
 * 该隐藏的 `tool:*` 提示段。
 * 1) 相关工具在注册表里一个都没有（插件被停用）：说明再发就是纯误导，直接隐藏。
 * 2) 相关工具都在但一个都不常驻：工具已经从 tools 数组里拿掉了，说明同样没用。
 * `tool:subagent:depth` 这类控制段只看第 1 条，不参与第 2 条。
 */
function autoDropForMode(mode, toolNames, sectionNames, opts) {
  if (!mode || mode.sections?.autoTools === false) return []
  const capabilityAvailable = opts?.capabilityAvailable !== false
  const resident = new Set(toolNames.filter(name => {
    const tier = tierOfMode(mode, name)
    return tier === 'resident' || (!capabilityAvailable && tier === 'outline')
  }))
  const registryKnown = toolNames.length > 0
  const out = []
  for (const name of sectionNames) {
    if (!name.startsWith('tool:')) continue
    const base = name.slice(5)
    const control = base.includes(':')
    const related = relatedTools(`tool:${base.split(':')[0]}`, toolNames)
    if (registryKnown && related.length === 0) { out.push(name); continue }
    if (control) continue
    if (related.some(tool => resident.has(tool))) continue
    out.push(name)
  }
  return out
}

/** 配置里引用了已经不存在的东西：工具、提示段、上下文、技能、消息种类、模型。纯诊断。 */
function auditMode(mode, inv) {
  // 没有活着的会话时，agent 作用域的工具/段落看不到，注册表视图不完整，不能判失效。
  const complete = inv.scoped === true
  const tools = new Set((inv.tools ?? []).map(tool => tool.name))
  const sections = new Set((inv.sections ?? []).map(part => part.name))
  const skills = new Set((inv.skills ?? []).map(skill => skill.name))
  // 内置种类永远有效；inv.messageKinds 兼容对象/字符串两种写法（审计输入可能给手工清单）。
  const kinds = new Set([
    ...CORE_MESSAGE_KINDS.map(item => item.kind),
    ...(inv.messageKinds ?? []).map(item => (typeof item === 'string' ? item : item?.kind)),
  ])
  const models = new Set((inv.models ?? []).map(item => `${item.provider}/${item.model}`))
  const t = mode.tools ?? {}
  const names = [
    ...Object.keys(t.tiers ?? {}),
    ...(t.only ?? []), ...(t.outline ?? []), ...(t.hidden ?? []),
    ...(t.rules ?? []).flatMap(rule => rule.match ?? []),
  ].filter(name => typeof name === 'string' && name !== '' && !name.includes('*'))
  const uniq = (list) => [...new Set(list)].sort()
  const staleTools = complete ? uniq(names.filter(name => !tools.has(name))) : []
  const staleSections = complete ? uniq((mode.sections?.drop ?? []).filter(name => !sections.has(name))) : []
  const staleContexts = complete ? uniq((mode.contexts?.drop ?? []).filter(name => !sections.has(name))) : []
  const staleSkills = complete ? uniq((mode.skills?.allow ?? []).filter(name => !skills.has(name))) : []
  const staleMessages = uniq((mode.messages?.drop ?? []).filter(name => !kinds.has(name)))
  const staleMessageOverrides = complete ? uniq(Object.keys(mode.messages?.overrides ?? {}).filter(name => !kinds.has(name))) : []
  const modelKey = mode.model?.provider && mode.model?.model ? `${mode.model.provider}/${mode.model.model}` : ''
  const staleModel = modelKey && models.size > 0 && !models.has(modelKey) ? modelKey : ''
  const toolMap = new Map((inv.tools ?? []).map(item => [item.name, item]))
  const staleToolOverrides = complete ? uniq(Object.keys(t.overrides ?? {}).filter(name => !tools.has(name))) : []
  const staleParamOverrides = []
  if (complete && t.overrides && typeof t.overrides === 'object') {
    for (const [toolName, rule] of Object.entries(t.overrides)) {
      const def = toolMap.get(toolName)
      if (!def || !rule?.params || typeof rule.params !== 'object') continue
      for (const path of Object.keys(rule.params)) {
        if (hasDangerousSegment(path) || !resolveParamNode(def.parameters, path)) {
          staleParamOverrides.push(`${toolName}:${path}`)
        }
      }
    }
    staleParamOverrides.sort()
  }
  const staleOutlineHints = complete ? uniq(Object.keys(t.outlineHints ?? {}).filter(name => !tools.has(name))) : []
  const staleSectionOverrides = complete ? uniq(Object.keys(mode.sections?.overrides ?? {}).filter(name => !sections.has(name))) : []
  const staleContextOverrides = complete ? uniq(Object.keys(mode.contexts?.overrides ?? {}).filter(name => !sections.has(name))) : []
  const knownTemplates = Array.isArray(inv.templates) ? new Set(inv.templates.map(item => typeof item === 'string' ? item : item?.name).filter(Boolean)) : null
  const staleTemplates = knownTemplates ? uniq((mode.templates?.allow ?? []).filter(name => !knownTemplates.has(name))) : []
  const zuitiPromptId = typeof mode.zuiti?.promptId === 'string' ? mode.zuiti.promptId : ''
  const staleZuiti = zuitiPromptId && Array.isArray(inv.zuitiPromptIds) && !inv.zuitiPromptIds.includes(zuitiPromptId) ? zuitiPromptId : ''
  const total = staleTools.length + staleSections.length + staleContexts.length
    + staleSkills.length + staleMessages.length + staleMessageOverrides.length + (staleModel ? 1 : 0)
    + staleToolOverrides.length + staleParamOverrides.length + staleOutlineHints.length
    + staleSectionOverrides.length + staleContextOverrides.length + staleTemplates.length + (staleZuiti ? 1 : 0)
  return {
    tools: staleTools, sections: staleSections, contexts: staleContexts,
    skills: staleSkills, messages: staleMessages, staleMessageOverrides, model: staleModel,
    staleToolOverrides, staleParamOverrides, staleOutlineHints,
    staleSectionOverrides, staleContextOverrides, templates: staleTemplates,
    zuiti: staleZuiti, zuitiFallback: typeof inv.zuitiDefaultPromptId === 'string' && inv.zuitiDefaultPromptId ? inv.zuitiDefaultPromptId : 'zt-classic',
    total,
  }
}

/** 按审计结果把失效项从马甲定义里删掉。 */
function pruneMode(mode, audit) {
  const t = mode.tools ?? {}
  const gone = new Set(audit.tools)
  if (t.tiers) for (const name of audit.tools) delete t.tiers[name]
  for (const key of ['only', 'outline', 'hidden']) {
    if (Array.isArray(t[key])) t[key] = t[key].filter(name => !gone.has(name))
  }
  if (Array.isArray(t.rules)) {
    t.rules = t.rules
      .map(rule => ({ ...rule, match: (rule.match ?? []).filter(name => !gone.has(name)) }))
      .filter(rule => (rule.match ?? []).length > 0)
  }
  if (t.overrides) {
    for (const name of audit.staleToolOverrides ?? []) delete t.overrides[name]
    for (const entry of audit.staleParamOverrides ?? []) {
      const at = entry.indexOf(':')
      if (at <= 0) continue
      const toolName = entry.slice(0, at)
      const path = entry.slice(at + 1)
      if (t.overrides[toolName]?.params) delete t.overrides[toolName].params[path]
    }
  }
  if (t.outlineHints) for (const name of audit.staleOutlineHints ?? []) delete t.outlineHints[name]
  if (Array.isArray(mode.sections?.drop)) mode.sections.drop = mode.sections.drop.filter(name => !audit.sections.includes(name))
  if (mode.sections?.overrides) for (const name of audit.staleSectionOverrides ?? []) delete mode.sections.overrides[name]
  if (Array.isArray(mode.contexts?.drop)) mode.contexts.drop = mode.contexts.drop.filter(name => !audit.contexts.includes(name))
  if (mode.contexts?.overrides) for (const name of audit.staleContextOverrides ?? []) delete mode.contexts.overrides[name]
  if (Array.isArray(mode.skills?.allow)) mode.skills.allow = mode.skills.allow.filter(name => !audit.skills.includes(name))
  if (Array.isArray(mode.messages?.drop)) mode.messages.drop = mode.messages.drop.filter(name => !audit.messages.includes(name))
  if (mode.messages?.overrides) for (const name of audit.staleMessageOverrides ?? []) delete mode.messages.overrides[name]
  if (Array.isArray(mode.templates?.allow) && Array.isArray(audit.templates)) mode.templates.allow = mode.templates.allow.filter(name => !audit.templates.includes(name))
  if (audit.model) mode.model = { provider: '', model: '' }
  if (audit.zuiti && mode.zuiti) mode.zuiti = { ...mode.zuiti, promptId: audit.zuitiFallback || 'zt-classic' }
}

/** 技能目录：完全隐藏就整条消息删掉；白名单则只留名单里的条目。返回 null 表示丢弃。 */
function trimCatalog(message, mode) {
  if (!message?.source || message.source.kind !== 'skill-catalog') return message
  const rule = mode.skills?.catalog ?? 'all'
  if (rule === 'all') return message
  if (rule === 'off') return null
  if (!Array.isArray(message.content)) return message
  const content = message.content.map(part => {
    if (part?.type !== 'text' || typeof part.text !== 'string') return part
    const block = /<available_skills>([\s\S]*?)<\/available_skills>/.exec(part.text)
    if (!block) return part
    const allow = new Set(mode.skills?.allow ?? [])
    const kept = block[1].split('\n').filter(line => {
      const hit = /^- `([^`]+)`/.exec(line)
      return !hit || allow.has(hit[1])
    })
    return {
      ...part,
      text: part.text.slice(0, block.index)
        + '<available_skills>' + kept.join('\n') + '</available_skills>'
        + part.text.slice(block.index + block[0].length),
    }
  })
  return { ...message, content }
}

const CUSTOM_MSG_KIND = 'majia-custom'

/** 动态消息覆写：全部 text 块合并后按规则改写一次，结果放首个 text 块，非 text 块原样保序。 */
function applyMessageOverride(message, rule) {
  if (!rule || !Array.isArray(message?.content)) return message
  if (!OVERRIDE_MODES.has(rule.mode) || typeof rule.text !== 'string') return message
  const texts = message.content.filter(part => part?.type === 'text' && typeof part.text === 'string')
  if (texts.length === 0) return message
  const original = texts.map(part => part.text).join('\n')
  const next = applyTextOverride(original, rule)
  if (next === original) return message
  // 合并后只保留首个 text 块承载结果，多余 text 块移除；非 text 块原样保序。
  let placed = false
  const content = []
  for (const part of message.content) {
    if (part?.type !== 'text' || typeof part.text !== 'string') { content.push(part); continue }
    if (placed) continue
    placed = true
    content.push({ ...part, text: next })
  }
  return { ...message, content }
}

/** 自定义纸条：按开关/时机筛选后追加；source.note 记条目 id，已存在就跳过，防全局+agent 双挂重复。 */
function customMessages(mode, messages, step) {
  const list = Array.isArray(mode.messages?.custom) ? mode.messages.custom : []
  const seen = new Set(messages
    .filter(m => m?.source?.kind === CUSTOM_MSG_KIND && typeof m.source.note === 'string')
    .map(m => m.source.note))
  const out = []
  for (const item of list) {
    if (!item || typeof item !== 'object') continue
    if (typeof item.id !== 'string' || item.id === '' || seen.has(item.id)) continue
    if (item.enabled === false) continue
    if (typeof item.text !== 'string' || item.text === '') continue
    const timing = item.timing ?? 'every'
    if (timing !== 'every' && timing !== 'first') continue
    if (timing === 'first' && typeof step === 'number' && step > 1) continue
    seen.add(item.id)
    out.push({ role: 'user', source: { kind: CUSTOM_MSG_KIND, note: item.id }, content: [{ type: 'text', text: item.text }] })
  }
  return out
}

async function loadState() {
  // 老版本叫 mode-panel.json：先读新名字，没有再回退读旧的，老用户不丢配置。
  const candidates = [stateFile]
  if (stateFile.endsWith('/majia.json')) candidates.push(stateFile.replace(/majia\.json$/, 'mode-panel.json'))
  for (const file of candidates) {
    try {
      const raw = JSON.parse(await readFile(file, 'utf8'))
      if (Array.isArray(raw?.modes)) state.modes = raw.modes
      if (raw?.active && typeof raw.active === 'object') state.active = raw.active
      if (typeof raw?.default === 'string') state.default = raw.default
      return
    } catch { /* 试下一个候选 */ }
  }
}

async function saveState() {
  await mkdir(dirname(stateFile), { recursive: true })
  await writeFile(stateFile, JSON.stringify(state, null, 2), 'utf8')
}

/**
 * 清单缓存。模型要打网络、段落要组装，都不便宜；界面每开一次面板都要取，
 * 所以分项缓存，各自 TTL。工具变化时主动失效。
 */
const cache = { tools: null, sections: null, models: null, skills: null }
const stamp = { tools: 0, sections: 0, models: 0, skills: 0 }
const TTL = { tools: 5_000, sections: 30_000, models: 600_000, skills: 120_000 }

function fresh(key) {
  return cache[key] !== null && Date.now() - stamp[key] < TTL[key]
}

function put(key, value) {
  cache[key] = value
  stamp[key] = Date.now()
  return value
}

let bypassGetAll = 0

function readToolDefs(tools, agent) {
  const fn = typeof tools?.getAll === 'function' ? tools.getAll : tools?.definitions
  if (typeof fn !== 'function') return []
  bypassGetAll++
  try {
    return (agent ? fn.call(tools, agent) : fn.call(tools)) ?? []
  } finally {
    bypassGetAll--
  }
}

/** 工具定义要按会话作用域取：文件/终端这类基础工具注册在 agent 自己的作用域里，只看全局会漏掉。 */
function visibleDefinitions(ctx, agent) {
  try {
    if (agent) {
      const scoped = readToolDefs(ctx.tools, agent)
      if (Array.isArray(scoped) && scoped.length > 0) return scoped
    }
  } catch { /* 作用域取不到就退回全局 */ }
  try {
    return readToolDefs(ctx.tools)
  } catch { return [] }
}

const CORE_MESSAGE_KINDS = [
  { kind: 'agent-instructions', source: 'dsh-agent-instructions' },
  { kind: 'model-selection', source: 'dsh-agent' },
  { kind: 'time-context', source: 'dsh-time-context' },
  { kind: 'plan-mode', source: 'dsh-plan-mode' },
  { kind: 'plan-review', source: 'dsh-plan-mode' },
  { kind: 'goal', source: 'dsh-goal-round-driver' },
  { kind: 'repeat-tool-reminder', source: 'dsh-repeat-tool-reminder' },
  { kind: 'action-cards', source: 'dsh-action-cards' },
  { kind: 'session-reference', source: 'dsh-session-reference' },
]

/** 生效的消息种类：核心默认 + config.messageKinds 扩展（第三方插件的 kind 由用户自己加）。 */
let MESSAGE_KINDS = CORE_MESSAGE_KINDS

/**
 * 诊断组装的上下文：宿主真实组装会带 agent/session（assembleContextFor），
 * 沙箱策略、审批策略、工作目录等上下文靠 context.agent/session 才出文案；
 * 只传 scope 会渲染成空串（面板显示 0 字）。
 */
function diagnosticAssemblyContext(agent) {
  if (!agent) return {}
  return { agent, session: agent.session, scope: agent }
}

/** 用户自定义的段标签（config.sectionLabels），优先于内置规则。 */
let SECTION_LABELS = {}

function sectionSource(name) {
  if (SECTION_LABELS[name]) return SECTION_LABELS[name]
  const s = (key, vars) => t(`ui.section.${key}`, vars)
  if (name === 'tool:pty' || name === 'tool:pty-panel') return s('terminal')
  if (name === 'tool:jobs') return s('jobs')
  if (name === 'tool:goal') return s('goal')
  if (name === 'tool:schedule') return s('schedule')
  if (name === 'mcp-resource-servers') return s('mcp')
  if (name === 'working-directory:current') return s('cwd')
  if (name === 'sandbox:policy') return s('sandbox')
  if (name === 'approval:policy') return s('approval')
  if (name.startsWith('subagent:')) return s('subagent')
  if (name.startsWith('tool:')) return s('builtinTool', { name: name.slice(5) })
  if (name.startsWith('deployment:')) return s('persona')
  if (name.startsWith('ui:')) return s('uiRules')
  if (name.startsWith('app:')) return s('appEnv')
  if (name.startsWith('context:')) return s('contextRules')
  if (name.startsWith('harness:')) return s('harness')
  if (name.startsWith('plan:')) return s('plan')
  if (name.startsWith('team:')) return s('team')
  return s('other')
}

function listTools(ctx) {
  const byName = new Map()
  const push = (defs) => {
    for (const def of defs ?? []) {
      if (!def?.name || byName.has(def.name)) continue
      byName.set(def.name, {
        name: def.name,
        description: String(def.description ?? '').slice(0, 160),
        parameters: def.parameters,
        chars: JSON.stringify({ description: def.description, parameters: def.parameters }).length,
        entry: ENTRY_TOOLS.has(def.name),
      })
    }
  }
  // 汇总所有活动会话与全局作用域的工具，避免只看第 0 个轻量会话时漏掉大量工具。
  for (const agent of liveAgents(ctx)) push(visibleDefinitions(ctx, agent))
  try { push(readToolDefs(ctx.tools)) } catch { /* 忽略全局回退失败 */ }
  return [...byName.values()].sort((a, b) => a.name.localeCompare(b.name))
}

async function listSections(ctx) {
  const byKey = new Map()
  const agents = liveAgents(ctx)
  const scopes = agents.length > 0 ? agents : [null]
  const collect = (kind, list) => {
    for (const part of list ?? []) {
      const text = String(part.text ?? '')
      const key = `${kind}:${part.name}`
      const prev = byKey.get(key)
      if (!prev || (prev.chars === 0 && text.length > 0)) {
        byKey.set(key, {
          name: part.name,
          kind,
          source: sectionSource(part.name),
          chars: text.length,
          text: text.slice(0, 4000),
          ...(part.required === true ? { required: true } : {}),
          ...(part.complete === true ? { complete: true } : {}),
        })
      }
    }
  }
  for (const agent of scopes) {
    try {
      const assembly = await ctx.systemPrompt.assemble(diagnosticAssemblyContext(agent))
      collect('section', assembly.sections)
      collect('context', assembly.contexts)
    } catch { /* 单个会话组装失败不影响其余 */ }
  }
  return [...byKey.values()].sort((a, b) => b.chars - a.chars)
}

async function listModels(ctx) {
  const models = []
  try {
    const llm = ctx.get?.('llm')
    for (const p of llm?.listProviders?.() ?? []) {
      try {
        for (const m of (await llm.listModels(p.id)) ?? []) {
          models.push({ provider: p.id, providerName: p.name || p.id, model: m.id, name: m.name || m.id })
        }
      } catch { /* 单个 provider 失败不影响其余 */ }
    }
  } catch { /* 无 llm 服务 */ }
  return models
}

async function listSkills(ctx) {
  const skills = []
  try {
    for (const s of (await ctx.get?.('skills')?.list?.()) ?? []) {
      if (s?.name) skills.push({ name: s.name, description: String(s.description ?? '').slice(0, 120) })
    }
  } catch { /* 无 skills 服务 */ }
  return skills.sort((a, b) => a.name.localeCompare(b.name))
}

/** 代理调用时要原样透传的内容块类型：DSH 自己就能渲染，且模型能直接消费。 */
const CARRIED_BLOCK = new Set(['image', 'file'])

/** 把子工具结果里的非文本块抽出来透传；不认识的块降级成文本，
 * 避免界面拿到未支持的块类型。文本块不重复透传（已经进了摘要）。
 */
function carryBlocks(raw) {
  const out = []
  for (const block of raw) {
    if (block?.type === 'text') continue
    if (CARRIED_BLOCK.has(block?.type)) out.push(block)
    else out.push({ type: 'text', text: JSON.stringify(block) })
  }
  return out
}

/** 推荐模板：常用编码工具常驻，其余降到大纲；只读模板只留读类工具。 */
const CORE_TOOL = /^(read|write|apply_patch|bash|glob|grep|todo_write|working_directory|read_image)$/
const READONLY_TOOL = /^(read|glob|grep|read_image|working_directory|web_search|web_fetch|tool_list|list_agents)$/

function starterPresets(tools) {
  const dev = {}, chat = {}, review = {}
  for (const tool of tools) {
    if (tool.entry) continue
    const name = tool.name
    dev[name] = CORE_TOOL.test(name) ? 'resident' : 'outline'
    review[name] = READONLY_TOOL.test(name) ? 'resident' : 'hidden'
    chat[name] = READONLY_TOOL.test(name) ? 'outline' : 'hidden'
  }
  const base = (id, nameEn, tiers, fallback, skills) => ({
    id, name: t(`ui.preset.${id}`), nameEn, persona: '',
    tools: { tiers, default: fallback },
    sections: { drop: [] },
    skills,
    model: { provider: '', model: '' },
  })
  return [
    base('lean-dev', 'Lean Dev', dev, 'outline', { catalog: 'all', allow: [] }),
    base('readonly-review', 'Readonly Review', review, 'hidden', { catalog: 'all', allow: [] }),
    base('light-chat', 'Light Chat', chat, 'hidden', { catalog: 'off', allow: [] }),
  ]
}

/** 工具清单：界面勾选和账本都用它。慢的部分走缓存。 */
async function inventory(ctx) {
  if (!fresh('tools')) put('tools', listTools(ctx))
  if (!fresh('sections')) put('sections', await listSections(ctx))
  if (!fresh('skills')) put('skills', await listSkills(ctx))
  if (!fresh('models')) put('models', await listModels(ctx))
  return {
    tools: cache.tools,
    sections: cache.sections,
    messageKinds: MESSAGE_KINDS.map(item => ({ ...item, builtin: CORE_MESSAGE_KINDS.some(c => c.kind === item.kind), desc: item.desc ?? t(`ui.kind.${item.kind}`) })),
    models: cache.models,
    skills: cache.skills,
    scoped: liveAgents(ctx).length > 0,
  }
}

/** 启动后后台预热，界面第一次打开就不用等。 */
function warm(ctx) {
  return inventory(ctx).catch(() => {})
}

function liveAgents(ctx) {
  try {
    return ctx.get?.('agents')?.list?.() ?? []
  } catch { return [] }
}

function findAgent(ctx, sessionId) {
  return liveAgents(ctx).find(agent => agent.id === sessionId)
}

/** 每个会话当前挂着的遮蔽段落。 */
const shadows = new Map()

/**
 * 把一个会话的提示段和人格对齐到它的马甲。
 * 同名段落在会话作用域里覆盖全局的：空文本等于删掉，有人格等于替换部署人格。
 */
async function syncPrompt(ctx, agent) {
  const previous = shadows.get(agent.id)
  if (previous) {
    previous.forEach(dispose => { try { dispose() } catch { /* ignore */ } })
    shadows.delete(agent.id)
  }
  const mode = modeOf(agent)
  if (!mode || !agent.ctx?.systemPrompt) return

  const disposers = []
  const add = (name, text, order) => {
    try { disposers.push(agent.ctx.systemPrompt.section({ name, text, order })) } catch (error) {
      ctx.logger?.warn?.(t('ui.error.sectionScope', { name, error: error?.message ?? error }))
    }
  }

  // 人格：新字段 sections.overrides['deployment:persona-prefix'] 优先；否则沿用 mode.persona。
  const hasPrefixOverride = Boolean(mode.sections?.overrides?.['deployment:persona-prefix']?.text)
  if (mode.persona && !hasPrefixOverride) {
    add('deployment:persona-prefix', mode.persona, ctx.systemPrompt.getSectionOrder('DEPLOYMENT_PERSONA_PREFIX'))
    add('deployment:persona-suffix', '', ctx.systemPrompt.getSectionOrder('DEPLOYMENT_PERSONA_SUFFIX'))
  } else if (mode.persona && hasPrefixOverride) {
    add('deployment:persona-suffix', '', ctx.systemPrompt.getSectionOrder('DEPLOYMENT_PERSONA_SUFFIX'))
  }
  // 收起的 system 段落：手动勾的 + 相关工具全部不常驻的 tool:* 段。
  const drop = new Set(mode.sections?.drop ?? [])
  let capAvailable = true
  try {
    const defs = visibleDefinitions(ctx, agent)
    capAvailable = defs.length === 0 || hasCapabilityInDefs(defs)
    const toolNames = defs.map(def => def.name)
    const sectionNames = (cache.sections ?? await listSections(ctx)).map(part => part.name)
    for (const name of autoDropForMode(mode, toolNames, sectionNames, { capabilityAvailable: capAvailable })) drop.add(name)
  } catch { /* 拿不到清单就只按手动勾的来 */ }
  for (const name of drop) {
    if (name === 'skills:catalog' || name === 'mode:panel-outline') continue
    add(name, '', 0)
  }
  // 收起的 user 运行时上下文：同作用域空文本遮蔽（required: true 核心上下文不允许遮蔽）。
  const requiredCtxNames = new Set((cache.sections ?? []).filter(p => p.kind === 'context' && p.required === true).map(p => p.name))
  for (const name of mode.contexts?.drop ?? []) {
    if (requiredCtxNames.has(name)) continue
    try { disposers.push(agent.ctx.systemPrompt.context({ name, text: '', order: 0 })) } catch (error) {
      ctx.logger?.warn?.(t('ui.error.contextScope', { name, error: error?.message ?? error }))
    }
  }
  // 大纲：仅当当前会话可见 capability 入口时注入，避免模型收到按需说明却无入口可调。
  if (capAvailable) {
    add('mode:panel-outline', outlineText(ctx, agent), ctx.systemPrompt.getSectionOrder('TOOL_BASH') - 1)
  }

  shadows.set(agent.id, disposers)
}

/** 马甲自带模型时把它选上；失败不影响切马甲。 */
function applyModeModel(agent, mode) {
  if (!agent || !mode?.model?.provider || !mode?.model?.model) return
  const selection = { provider: mode.model.provider, model: mode.model.model }
  if (mode.model.reasoningEffort) selection.reasoningEffort = mode.model.reasoningEffort
  try { agent.model?.select?.(selection) } catch { /* 换模型失败不影响切马甲 */ }
}

/** 切马甲：状态、模型、持久化一次做完。传空或 default 显式关掉马甲。 */
async function switchMode(ctx, sessionId, modeId) {
  if (!modeId || modeId === 'default') {
    // 记空串而不是删条目：删了会被默认马甲顶回来。
    state.active[sessionId] = ''
    const agent = findAgent(ctx, sessionId)
    if (agent) await syncPrompt(ctx, agent)
    await saveState()
    return null
  }
  const mode = modeById(modeId)
  if (!mode) throw new Error(t('ui.error.noSuchMode', { id: modeId }))
  state.active[sessionId] = modeId
  const agent = findAgent(ctx, sessionId)
  applyModeModel(agent, mode)
  if (agent) await syncPrompt(ctx, agent)
  await saveState()
  return mode
}

function outlineText(ctx, agent) {
  const lines = []
  const mode = agent ? modeOf(agent) : undefined
  const hints = mode?.tools?.outlineHints ?? {}
  try {
    for (const def of visibleDefinitions(ctx, agent)) {
      if (tierOf(agent, def.name) !== 'outline') continue
      // 大纲单行摘要三级优先级：outlineHints[name] → 覆写后 description 前 60 字 → 原 description 前 60 字。
      const customHint = typeof hints[def.name] === 'string' ? hints[def.name].replace(/\s+/g, ' ').trim() : ''
      let hint = customHint
      if (!hint) {
        const ov = applyToolOverrides(def.name, def.description, def.parameters, mode)
        const brief = String(ov.description ?? '').replace(/\s+/g, ' ').trim()
        hint = brief.length > 60 ? `${brief.slice(0, 60)}…` : brief
      }
      lines.push(hint ? t('msg.outlineLine', { name: def.name, hint }) : t('msg.outlineLineBare', { name: def.name }))
    }
  } catch { /* 拿不到清单就只给说明 */ }
  // 说明块永远给：模型得知道有「收起来的能力」这回事、怎么用 capability 找。
  // 没有大纲档工具时列表为空，但用法说明还在。
  return [
    t('msg.outlineHeader'),
    t('msg.outlineIntro'),
    t('msg.outlineDescribe'),
    t('msg.outlineCall'),
    ...lines.sort(),
  ].join('\n')
}

/** resolve 过滤器的运行统计：面板和 health 接口靠它确认补丁还活着。 */
const stats = { resolves: 0, filtered: 0, reinstalls: 0, lastAt: 0, lastAgent: '', lastMode: '', lastBefore: 0, lastAfter: 0 }
/** assemble 包装器的运行统计。 */
const assembleStats = { overridesApplied: 0 }
/** 当前过滤层的链路状态，只读。 */
let filterState = null

/**
 * 在 ctx.systemPrompt.assemble 上装 ToolSchema 覆写层（方案 C）。
 * - 只改返回副本里的 tools: ToolSchema[]，绝不碰 ToolDefinition 对象引用（保护 ToolStep.declares 的 === 校验）。
 * - 异步重入防护用 context 对象本身作 WeakSet key，绝不用 scope/agent，避免并发请求互相跳过。
 * - 无 context.scope 或解析不到 agent 时直通，避免污染全局发现调用。
 */
function installAssemblePatch(ctx) {
  const sp = ctx.systemPrompt
  if (!sp || typeof sp.assemble !== 'function') return null
  const owner = methodOwner(sp, 'assemble')
  if (!owner) return null
  const desc = Object.getOwnPropertyDescriptor(owner, 'assemble')
  if (desc?.get?.[ASSEMBLE_PATCH_MARK]) return null
  const native = owner.assemble
  if (typeof native !== 'function') return null

  let inner = native
  const stack = []
  const inFlight = new WeakSet()

  const wrapper = async function (context) {
    const tracked = context !== null && typeof context === 'object'
    if (tracked && inFlight.has(context)) return native.call(this, context)
    if (tracked) inFlight.add(context)
    try {
      const result = await inner.call(this, context)
      const scope = context?.scope
      if (!scope || !result) return result
      const agent = scope.id ? scope : findAgent(ctx, scope)
      const mode = agent ? modeOf(agent) : undefined
      if (!mode) return result

      let nextTools = result.tools
      let toolsChanged = false
      if (Array.isArray(result.tools) && mode.tools?.overrides && typeof mode.tools.overrides === 'object') {
        const mapped = result.tools.map(schema => {
          if (!schema?.name) return schema
          const ov = applyToolOverrides(schema.name, schema.description, schema.parameters, mode)
          if (!ov.applied) return schema
          toolsChanged = true
          return { ...schema, description: ov.description, parameters: ov.parameters }
        })
        if (toolsChanged) {
          nextTools = mapped
          assembleStats.overridesApplied += 1
        }
      }
      return toolsChanged ? { ...result, tools: nextTools } : result
    } finally {
      if (tracked) inFlight.delete(context)
    }
  }
  wrapper[ASSEMBLE_PATCH_MARK] = true
  const getter = () => wrapper
  getter[ASSEMBLE_PATCH_MARK] = true

  Object.defineProperty(owner, 'assemble', {
    configurable: true,
    enumerable: desc?.enumerable ?? false,
    get: getter,
    set: (next) => {
      if (typeof next !== 'function') return
      if (next === wrapper) {
        if (stack.length > 0) inner = stack.pop()
        return
      }
      stack.push(inner)
      inner = next
    },
  })

  return {
    owner,
    restore: () => {
      const now = Object.getOwnPropertyDescriptor(owner, 'assemble')
      if (!now?.get?.[ASSEMBLE_PATCH_MARK]) return
      if (desc) Object.defineProperty(owner, 'assemble', desc)
      else delete owner.assemble
    },
  }
}

function isAssemblePatchInstalled(ctx) {
  const sp = ctx.systemPrompt
  if (!sp) return false
  const owner = methodOwner(sp, 'assemble')
  const d = owner ? Object.getOwnPropertyDescriptor(owner, 'assemble') : undefined
  return Boolean(d?.get?.[ASSEMBLE_PATCH_MARK])
}

/** 0.2.2 用 resolve；0.2.3-alpha.3+ 移除 resolve，改用 getAll。 */
function filterMethod(tools) {
  if (typeof tools?.resolve === 'function') return 'resolve'
  if (typeof tools?.getAll === 'function') return 'getAll'
  return null
}

/**
 * 在 tools.resolve 上装过滤层。
 *
 * 别的插件也可能包装 resolve，卸载/重装时会把方法「恢复」成它
 * 安装时抓到的那个函数——若它先于本插件安装，那次恢复会把我们的过滤层整层抹掉，
 * 表现就是：马甲的提示段还在，工具却全量下发。
 *
 * 所以不直接赋值，而是用 getter/setter 占住这个属性：
 *   - 任何人读到的都是我们的包装（永远在最外层）
 *   - 别人赋值 = 它那一层挂到我们的下游；赋回我们的包装 = 它那一层摘掉
 * 链里若有人闭包引用了我们的包装（会成环），用 inFlight 标记绕开。
 */
function installResolveFilter(ctx) {
  const method = filterMethod(ctx.tools)
  if (!method) return null
  const owner = methodOwner(ctx.tools, method)
  if (!owner) return null
  const desc = Object.getOwnPropertyDescriptor(owner, method)
  if (desc?.get?.[PATCH_MARK]) return null
  const native = owner[method]
  if (typeof native !== 'function') return null

  let inner = native
  const stack = []
  const inFlight = new WeakSet()

  const resolveWrapper = async function (input) {
    const tracked = input !== null && typeof input === 'object'
    if (tracked && inFlight.has(input)) return native.call(this, input)
    if (tracked) inFlight.add(input)
    try {
      const set = await inner.call(this, input)
      const agent = input?.agent
      let full = new Map()
      try { full = new Map(set.view(agent)) } catch { /* 取不到就当空 */ }
      const hasCap = full.has('capability')
      if (agent) {
        baseline.set(agent, new Set(full.keys()))
        outlineSkippedMap.set(agent, hasCap ? '' : 'capability-unavailable')
      }
      stats.resolves++
      const mode = modeOf(agent)
      if (!mode || hasOwnToolAllowlist(ctx, agent)) {
        stats.lastAt = Date.now()
        stats.lastAgent = agent?.id ?? ''
        stats.lastMode = ''
        stats.lastBefore = full.size
        stats.lastAfter = full.size
        return set
      }
      const real = set.view.bind(set)
      const out = {
        dispose: () => set.dispose(),
        view: (scope) => {
          const map = new Map(real(scope))
          const scopeHasCap = map.has('capability')
          for (const name of [...map.keys()]) {
            if (effectiveTier(agent, name, scopeHasCap) !== 'resident') map.delete(name)
          }
          return map
        },
      }
      // 内层集合的其它「面」（如 tool-manager 给 PTC 用的 reach 标记）原样转发，
      // 只从中去掉「收起」档：大纲档在 PTC 里仍要有绑定，否则 run_code 里调不到。
      for (const key of Reflect.ownKeys(set)) {
        if (key === 'view' || key === 'dispose') continue
        const d = Object.getOwnPropertyDescriptor(set, key)
        if (!d) continue
        if (typeof d.value === 'function') {
          const fn = d.value
          Object.defineProperty(out, key, {
            ...d,
            value: (scope) => {
              const map = new Map(fn.call(set, scope))
              for (const name of [...map.keys()]) {
                if (tierOf(agent, name) === 'hidden') map.delete(name)
              }
              return map
            },
          })
        } else {
          Object.defineProperty(out, key, d)
        }
      }
      stats.filtered++
      stats.lastAt = Date.now()
      stats.lastAgent = agent?.id ?? ''
      stats.lastMode = mode.id
      stats.lastBefore = full.size
      stats.lastAfter = [...full.keys()].filter(name => effectiveTier(agent, name, hasCap) === 'resident').length
      return Object.freeze(out)
    } finally {
      if (tracked) inFlight.delete(input)
    }
  }
  const getAllWrapper = function (scope) {
    if (bypassGetAll > 0) return inner.call(this, scope)
    const tracked = scope !== null && typeof scope === 'object'
    if (tracked && inFlight.has(scope)) return native.call(this, scope)
    if (tracked) inFlight.add(scope)
    try {
      const list = inner.call(this, scope) ?? []
      const agent = scope?.id ? scope : undefined
      if (!agent) return list
      const hasCap = hasCapabilityInDefs(list)
      baseline.set(agent, new Set(list.map(def => def.name)))
      outlineSkippedMap.set(agent, hasCap ? '' : 'capability-unavailable')
      stats.resolves++
      const mode = modeOf(agent)
      if (!mode || hasOwnToolAllowlist(ctx, agent)) {
        stats.lastAt = Date.now()
        stats.lastAgent = agent.id
        stats.lastMode = ''
        stats.lastBefore = list.length
        stats.lastAfter = list.length
        return list
      }
      const out = list.filter(def => effectiveTier(agent, def.name, hasCap) === 'resident')
      stats.filtered++
      stats.lastAt = Date.now()
      stats.lastAgent = agent.id
      stats.lastMode = mode.id
      stats.lastBefore = list.length
      stats.lastAfter = out.length
      return out
    } finally {
      if (tracked) inFlight.delete(scope)
    }
  }

  const wrapper = method === 'resolve' ? resolveWrapper : getAllWrapper
  wrapper[PATCH_MARK] = true
  // 标记打在 getter 上：幂等检查和 restore 都靠它认出「这一层是我们的」。
  const getter = () => wrapper
  getter[PATCH_MARK] = true
  filterState = { method, innerIsNative: () => inner === native, depth: () => stack.length }

  Object.defineProperty(owner, method, {
    configurable: true,
    enumerable: desc?.enumerable ?? false,
    get: getter,
    set: (next) => {
      if (typeof next !== 'function') return
      if (next === wrapper) {
        if (stack.length > 0) inner = stack.pop()
        return
      }
      stack.push(inner)
      inner = next
    },
  })

  return {
    owner,
    restore: () => {
      const now = Object.getOwnPropertyDescriptor(owner, method)
      if (!now?.get?.[PATCH_MARK]) return
      if (desc) Object.defineProperty(owner, method, desc)
      else delete owner[method]
    },
  }
}

/** 补丁是否还在；被人用 defineProperty 顶掉就重装。 */
function ensureResolveFilter(ctx) {
  const method = filterMethod(ctx.tools)
  if (!method) return false
  const owner = methodOwner(ctx.tools, method)
  if (!owner) return false
  const desc = Object.getOwnPropertyDescriptor(owner, method)
  if (desc?.get?.[PATCH_MARK]) return true
  stats.reinstalls++
  return installResolveFilter(ctx) !== null
}

/** describe 的名字参数：字符串或字符串数组。 */
function toNameList(value) {
  if (Array.isArray(value)) return value.filter(item => typeof item === 'string' && item !== '')
  return typeof value === 'string' && value !== '' ? [value] : []
}

/** call 的目标：calls 数组优先，否则退到单个 name + args。 */
function toCallList(args) {
  if (Array.isArray(args?.calls)) {
    return args.calls
      .filter(item => item && typeof item.name === 'string' && item.name !== '')
      .map(item => ({ name: item.name, args: item.args && typeof item.args === 'object' ? item.args : {} }))
  }
  const inner = args?.args && typeof args.args === 'object' ? args.args : {}
  return toNameList(args?.name).map(name => ({ name, args: inner }))
}

/** 复制马甲时取一个不撞车的 id：<id>-copy、<id>-copy-2… */
function uniqueId(existing, base) {
  const taken = new Set(existing)
  if (!taken.has(`${base}-copy`)) return `${base}-copy`
  for (let n = 2; ; n += 1) {
    const id = `${base}-copy-${n}`
    if (!taken.has(id)) return id
  }
}

/** skill 自由路径开关：config.skillFreePath === false 可关掉。 */
let skillFreePath = true
const SKILL_PATCH = Symbol.for('dsh-majia.skill-free-path')
const SKILL_NAME_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

/**
 * 让内置 skill 工具接受路径。
 * 原地包一层 execute：kebab-case 名字照旧走官方实现（技能目录、调用守卫、<skill_content> 渲染都不动）；
 * 其余一律当路径读文件。定义对象身份不变，所以技能目录段照常注入。
 */
function patchSkillTools(ctx, agent) {
  let defs = []
  try { defs = readToolDefs(ctx.tools, agent) } catch { return 0 }
  let patched = 0
  for (const def of defs ?? []) {
    if (def?.name !== 'skill' || typeof def.execute !== 'function' || def[SKILL_PATCH]) continue
    const original = def.execute
    try {
      const props = def.parameters?.properties
      if (props?.name && typeof props.name === 'object') {
        props.name.description = t('tool.skill.name')
      }
      if (typeof def.description === 'string' && !def.description.includes('SKILL.md')) {
        def.description = `${def.description} ${t('tool.skill.hint')}`
      }
    } catch { /* 描述改不了不影响功能 */ }
    const wrapped = async (args, exec) => {
      const target = typeof args?.name === 'string' ? args.name.trim() : ''
      if (SKILL_NAME_RE.test(target)) return original(args, exec)
      return readSkillFile(ctx, target, exec)
    }
    try {
      def.execute = wrapped
      def[SKILL_PATCH] = true
      patched += 1
    } catch { /* 定义被冻住就放弃 */ }
  }
  return patched
}

/** 按路径读一份技能：目录就找里面的 SKILL.md。返回形状与官方 skill 工具一致。 */
async function readSkillFile(ctx, target, exec) {
  if (!target) throw new Error(t('msg.skillNeedsName'))
  let base = process.cwd()
  try {
    const wd = ctx.get?.('workingDirectory')
    if (wd?.ensure && exec?.agent) base = await wd.ensure(exec.agent, exec.signal) ?? base
  } catch { /* 取不到工作目录就用进程目录 */ }
  const expanded = target.startsWith('~') ? join(process.env.HOME ?? '', target.slice(1)) : target
  let file = isAbsolute(expanded) ? expanded : resolve(base, expanded)
  let info
  try { info = await stat(file) } catch {
    throw new Error(t('msg.skillUnreadable', { target }))
  }
  if (info.isDirectory()) file = join(file, 'SKILL.md')
  let text
  try { text = await readFile(file, 'utf8') } catch (error) {
    throw new Error(t('msg.skillReadFailed', { file, error: error?.message ?? error }))
  }
  if (text.includes('\u0000')) throw new Error(t('msg.skillBinary', { file }))
  const LIMIT = 400_000
  if (text.length > LIMIT) text = `${text.slice(0, LIMIT)}\n\n${t('msg.skillTruncated', { total: text.length })}`
  const dir = dirname(file)
  const fileName = basename(file)
  const name = fileName.toLowerCase() === 'skill.md' ? basename(dir) : fileName.replace(/\.md$/i, '')
  return { name, provider: 'majia', resourceBase: { kind: 'directory', path: dir }, content: text }
}

export async function apply(ctx, config = {}) {
  runtimeCtx = ctx
  let disposed = false
  const agentHooks = new Map()
  const dropAgentHooks = (agent) => {
    const list = agentHooks.get(agent)
    if (!list) return
    agentHooks.delete(agent)
    for (const off of list) { try { off() } catch { /* ignore */ } }
  }
  ctx.effect(() => () => {
    disposed = true
    for (const agent of [...agentHooks.keys()]) dropAgentHooks(agent)
    if (runtimeCtx === ctx) runtimeCtx = null
  })
  locale = resolveLocale(config)
  t = makeT(locale)
  const extraKinds = Array.isArray(config.messageKinds) ? config.messageKinds.filter(k => k?.kind) : []
  MESSAGE_KINDS = extraKinds.length > 0 ? [...CORE_MESSAGE_KINDS, ...extraKinds] : CORE_MESSAGE_KINDS
  SECTION_LABELS = config.sectionLabels && typeof config.sectionLabels === 'object' ? config.sectionLabels : {}
  const home = process.env.DSH_HOME ?? join(process.env.HOME ?? '/tmp', '.dsh')
  stateFile = config.stateFile || join(home, 'majia.json')
  const templateFeature = createTemplateFeature({
    ctx,
    getStateFile: () => stateFile,
    effectiveModeId,
    modeOf,
    getLocale: () => locale,
    config,
    liveAgents: () => liveAgents(ctx),
  })
  ctx.effect(() => () => templateFeature.dispose())
  const zuitiFeature = createZuitiFeature({
    ctx,
    getStateFile: () => stateFile,
    effectiveModeId,
    modeOf,
    getLocale: () => locale,
    config,
    findAgent: (id) => findAgent(ctx, id),
  })
  ctx.effect(() => () => zuitiFeature.dispose())
  ready = loadState().then(() => templateFeature.syncCommands())
  skillFreePath = config.skillFreePath !== false
  if (skillFreePath) patchSkillTools(ctx)

  // tool call arguments JSON 解析失败后的纠偏重试：全局生效，不依赖马甲。
  const toolJsonRepair = createToolJsonRepair(ctx, config)
  ctx.effect(() => () => toolJsonRepair.dispose())

  // 工具准入：只留常驻。
  const installed = installResolveFilter(ctx)
  if (installed) ctx.effect(() => () => installed.restore())
  // ToolSchema 覆写层：仅改 assemble 返回副本里的 tools，不碰 ToolDefinition 引用。
  const assembleInstalled = installAssemblePatch(ctx)
  if (assembleInstalled) ctx.effect(() => () => assembleInstalled.restore())

  // System 提示段与 User 上下文覆写：走 system-prompt/assemble waterfall，用 WeakSet 防双挂重复执行。
  const handledAssemblies = new WeakSet()
  const presentationFilter = async (assembly, context, next) => {
    if (disposed) return next()
    const out = await next()
    if (!out || handledAssemblies.has(out)) return out
    const scope = context?.scope
    if (!scope) return out
    const agent = scope.id ? scope : findAgent(ctx, scope)
    const mode = agent ? modeOf(agent) : undefined
    if (!mode) return out
    handledAssemblies.add(out)
    const defs = visibleDefinitions(ctx, agent)
    const toolNames = defs.map(def => def.name)
    const knownBase = baseline.get(agent)
    const capOk = knownBase ? knownBase.has('capability') : (defs.length === 0 || hasCapabilityInDefs(defs))
    const filteredOut = !capOk && Array.isArray(out.sections)
      ? { ...out, sections: out.sections.filter(s => s?.name !== 'mode:panel-outline') }
      : out
    const sectionNames = (filteredOut.sections ?? []).map(s => s.name)
    return applyPresentationOverrides(filteredOut, mode, toolNames, sectionNames)
  }

  // 用户消息注入拦截：按 source.kind 丢弃/覆写 + 技能目录裁剪 + 追加自定义纸条。
  // prepend: 必须排到最外层。其他插件（如 dsh-tool-skill / dsh-agent 的 model-selection）
  // 是在 next() 返回之后才把自己的消息追加进去的；如果马甲在内层或跨了作用域，剪了等于没剪。
  const messageFilter = async (payload, next) => {
    if (disposed) return next()
    ensureResolveFilter(ctx)
    const decision = await next()
    const mode = payload?.agent ? modeOf(payload.agent) : undefined
    if (!mode) return decision
    const trimSkills = (mode.skills?.catalog ?? 'all') !== 'all'
    const dropKinds = new Set(mode.messages?.drop ?? [])
    const msgOv = mode.messages?.overrides ?? {}
    const hasOv = Object.keys(msgOv).length > 0
    const hasCustom = Array.isArray(mode.messages?.custom) && mode.messages.custom.length > 0
    if (!trimSkills && dropKinds.size === 0 && !hasOv && !hasCustom) return decision
    if (decision?.kind === 'reject' || !Array.isArray(decision?.messages)) return decision
    let messages = decision.messages
    if (dropKinds.size > 0) messages = messages.filter(m => !dropKinds.has(m?.source?.kind))
    if (hasOv) messages = messages.map(m => msgOv[m?.source?.kind] ? applyMessageOverride(m, msgOv[m.source.kind]) : m)
    if (trimSkills) messages = messages.map(m => trimCatalog(m, mode)).filter(Boolean)
    if (hasCustom) {
      const extra = customMessages(mode, messages, payload?.step)
      if (extra.length > 0) messages = [...messages, ...extra]
    }
    return { ...decision, messages }
  }

  // 提示段与人格：在会话自己的作用域里用同名段落遮蔽全局的，卸载/切走自动恢复。
  // 同时给每个新建 agent 的作用域挂上同款消息过滤，压过 agentCtx 自己注册的 pre-step 钩子。
  ctx.on('agent/created', async ({ agent }) => {
    if (disposed) return
    const offs = [
      agent?.ctx?.on?.('agent/pre-step', messageFilter, { prepend: true }),
      agent?.ctx?.on?.('system-prompt/assemble', presentationFilter),
    ].filter(fn => typeof fn === 'function')
    if (agent && offs.length > 0) agentHooks.set(agent, offs)
    await ready
    if (disposed) return
    ensureResolveFilter(ctx)
    if (skillFreePath) patchSkillTools(ctx, agent)
    cache.tools = null
    cache.sections = null
    applyModeModel(agent, modeOf(agent))
    await syncPrompt(ctx, agent)
  })
  ctx.on('agent/disposed', ({ agent }) => dropAgentHooks(agent))

  ctx.on('agent/pre-step', messageFilter, { prepend: true })
  ctx.on('system-prompt/assemble', presentationFilter)

  // 工具树变了就丢掉工具/段落缓存；后台预热一次，界面首开不等。
  ctx.on('tools/change', () => {
    if (disposed) return
    ensureResolveFilter(ctx)
    if (skillFreePath) patchSkillTools(ctx)
    cache.tools = null
    cache.sections = null
    void warm(ctx)
  })
  void warm(ctx)

  // 给 agent 的工具：切马甲、调收起的能力、看账本。
  ctx.tools.register({
    name: 'switch_mode',
    description: t('tool.switchMode.description'),
    parameters: {
      type: 'object',
      properties: {
        mode: { type: 'string', description: t('tool.switchMode.mode') },
        description: { type: 'string', description: t('tool.switchMode.description_required') },
      },
      additionalProperties: false,
    },
    output: {
      schema: { type: 'object', additionalProperties: false, properties: { text: { type: 'string' } } },
      render: (_args, value) => [{ type: 'text', text: value?.text ?? '' }],
    },
    async execute(args, exec) {
      await ready
      const agent = exec?.agent
      if (!agent) return { text: t('msg.switchNoAgent') }
      const ids = state.modes.map(m => `${m.id}${m.name ? `(${m.name})` : ''}`).join(t('ui.listJoin')) || t('ui.none')
      if (!args?.mode) {
        const current = state.active[agent.id] ?? t('ui.defaultLabel')
        return { text: t('msg.switchCurrent', { current, modes: ids }) }
      }
      const mode = await switchMode(ctx, agent.id, args.mode)
      return {
        text: mode
          ? t('msg.switchDone', { id: mode.id, name: mode.name ? `(${mode.name})` : '' })
          : t('msg.switchDefault'),
      }
    },
  })

  ctx.tools.register({
    name: 'capability',
    description: t('tool.capability.description'),
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', description: t('tool.capability.action') },
        name: { type: 'string', description: t('tool.capability.name') },
        names: { type: 'array', items: { type: 'string' }, description: t('tool.capability.names') },
        args: { type: 'object', description: t('tool.capability.args') },
        calls: {
          type: 'array',
          items: { type: 'object', properties: { name: { type: 'string' }, args: { type: 'object' } } },
          description: t('tool.capability.calls'),
        },
        description: { type: 'string', description: t('tool.capability.description_required') },
      },
      required: ['action'],
      additionalProperties: false,
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          text: { type: 'string' },
          content: { type: 'array', items: { type: 'object', additionalProperties: true } },
        },
      },
      // 代理调用必须把子工具产出的非文本块（read_image 的 image、office_render 的 image）
      // 原样交出去，否则模型只拿得到「宽×高、字节数」这类属性文字，看不到图。
      render: (_args, value) => (Array.isArray(value?.content) && value.content.length > 0
        ? value.content
        : [{ type: 'text', text: value?.text ?? '' }]),
    },
    // 调用卡片要一眼看出「调的是哪些能力、干什么」，而不是只显示 capability · call。
    presentCall: (args) => {
      const action = String(args?.action ?? 'list')
      const names = action === 'describe' ? toNameList(args?.names ?? args?.name) : toCallList(args).map(item => item.name)
      const top = typeof args?.description === 'string' ? args.description.trim() : ''
      const inner = args?.args && typeof args.args === 'object' ? args.args : {}
      const desc = top || (typeof inner.description === 'string' ? inner.description.trim() : '')
      const label = names.length > 0 ? names.join(t('ui.listJoin')) : t('ui.notSet')
      if (action === 'list') return { card: 'generic', title: desc || t('tool.capability.cardList'), kind: 'search' }
      if (action === 'describe') return { card: 'generic', title: desc || t('tool.capability.cardDescribe', { names: label }), kind: 'other', rawInput: names }
      return {
        card: 'generic',
        title: desc || t('tool.capability.cardCall', { names: label }),
        kind: 'execute',
        rawInput: action === 'call' && Array.isArray(args?.calls) ? args.calls : inner,
        ...desc ? { content: [{ type: 'text', text: desc }] } : {},
      }
    },
    async execute(args, exec) {
      await ready
      const agent = exec?.agent
      const action = args?.action ?? 'describe'

      // list 已停用：清单本来就在系统提示的「按需能力」段里，再拉一遍只会把全量说明
      // 灌进上下文（实测 19388 字符），还会把 hidden 档一起暴露。
      if (action === 'list') {
        return { text: t('msg.listDisabled') }
      }

      const all = new Map()
      try {
        for (const def of visibleDefinitions(ctx, agent)) all.set(def.name, def)
      } catch { /* 无工具 */ }

      // 一次可以给多个：describe 用 names，call 用 calls；单个仍可用 name / args。
      const wanted = action === 'describe'
        ? toNameList(args?.names ?? args?.name).map(name => ({ name, args: {} }))
        : toCallList(args)
      if (wanted.length === 0) {
        return { text: action === 'describe' ? t('msg.missingTarget') : t('msg.missingCalls') }
      }

      const known = agent ? baseline.get(agent) : undefined
      const blocked = []
      const runnable = []
      for (const item of wanted) {
        const def = all.get(item.name)
        if (!def) { blocked.push(t('msg.unknownCapability', { name: item.name })); continue }
        if (tierOf(agent, item.name) === 'resident') { blocked.push(t('msg.alreadyResident', { name: item.name })); continue }
        if (known && !known.has(item.name)) { blocked.push(t('msg.closedElsewhere', { name: item.name })); continue }
        runnable.push({ ...item, def })
      }

      if (action === 'describe') {
        // 紧凑 JSON：去掉缩进换行，参数、枚举、默认值一条不少；同步应用当前马甲覆写。
        const curMode = agent ? modeOf(agent) : undefined
        const parts = runnable.map(({ name, def }) => {
          const ov = applyToolOverrides(name, def.description, def.parameters, curMode)
          return t('msg.describeBlock', { name, description: ov.description ?? '', schema: JSON.stringify(ov.parameters ?? {}) })
        })
        const text = [...parts, ...blocked].join('\n\n')
        return { text: text || t('msg.describeEmpty') }
      }

      if (runnable.length === 0) return { text: blocked.join('\n') || t('msg.callEmpty') }

      const callPrefix = exec?.callId || randomUUID()
      const batch = await ctx.tools.execute({
        calls: runnable.map((item, index) => ({
          type: 'tool-call',
          id: `${callPrefix}:${item.name}:${index}`,
          name: item.name,
          arguments: JSON.stringify(item.args ?? {}),
        })),
        signal: exec?.signal ?? new AbortController().signal,
        agent,
      })
      const results = batch?.results ?? []
      const carried = []
      let carriedAny = false
      const parts = runnable.map((item, index) => {
        const first = results[index]
        const raw = Array.isArray(first?.result?.content) ? first.result.content.filter(Boolean) : []
        const body = raw.filter(p => p.type === 'text').map(p => p.text).join('\n')
        const text = body || JSON.stringify(first?.result?.value ?? null).slice(0, 4000)
        const failed = first?.isError ? t('msg.callFailed') : ''
        const extra = carryBlocks(raw)
        if (extra.length > 0) carriedAny = true
        if (runnable.length === 1) {
          carried.push({ type: 'text', text }, ...extra)
          return text
        }
        const blockText = t('msg.callBlock', { name: item.name, failed, text })
        carried.push({ type: 'text', text: blockText }, ...extra)
        return blockText
      })
      if (blocked.length > 0) carried.push({ type: 'text', text: blocked.join('\n\n') })
      const text = [...parts, ...blocked].join('\n\n') || t('msg.callEmpty')
      return carriedAny ? { text, content: carried } : { text }
    },
  })

  // 界面接口。
  ctx.effect(() => ctx.webServer.register({
    kind: 'prefix',
    path: '/majia',
    handler: async (req, res) => {
      const send = (status, payload) => {
        res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
        res.end(JSON.stringify(payload))
      }
      try {
        await ready
        const url = new URL(String(req.url ?? '/'), 'http://localhost')
        const action = url.pathname.replace(/\/+$/, '').split('/').pop()
        const session = url.searchParams.get('session') ?? ''

        if (req.method === 'GET' && action === 'health') {
          const method = filterMethod(ctx.tools)
          const owner = method ? methodOwner(ctx.tools, method) : undefined
          const d = owner ? Object.getOwnPropertyDescriptor(owner, method) : undefined
          send(200, {
            ok: true,
            filterMethod: method,
            patchInstalled: Boolean(d?.get?.[PATCH_MARK]),
            assemblePatchInstalled: isAssemblePatchInstalled(ctx),
            overridesApplied: assembleStats.overridesApplied,
            innerIsNative: filterState?.innerIsNative() ?? null,
            outerLayers: filterState?.depth() ?? 0,
            stats,
          })
          return
        }
        // 按需返回单个工具的完整原始 description 与扁平参数路径（无 session 时返回原始基线）。
        if (req.method === 'GET' && action === 'tool-schema') {
          const toolName = url.searchParams.get('name') ?? ''
          if (!toolName) { send(400, { ok: false, error: 'missing name' }); return }
          const agent = session ? findAgent(ctx, session) : undefined
          const defs = agent ? visibleDefinitions(ctx, agent) : readToolDefs(ctx.tools)
          const def = (defs ?? []).find(d => d?.name === toolName)
          if (!def) { send(404, { ok: false, error: `unknown tool: ${toolName}` }); return }
          const parameters = def.parameters ?? {}
          send(200, {
            ok: true,
            name: def.name,
            description: String(def.description ?? ''),
            parameters,
            params: flattenParamPaths(parameters),
          })
          return
        }
        if (req.method === 'GET' && action === 'state') {
          const inv = await inventory(ctx)
          const agent = session ? findAgent(ctx, session) : undefined
          const invFull = {
            ...inv,
            zuitiPromptIds: zuitiFeature.promptIds(),
            zuitiDefaultPromptId: zuitiFeature.defaultPromptId(),
            ...(agent ? { templates: await templateFeature.namesFor(agent) } : {}),
          }
          const toolNames = (inv.tools ?? []).map(tool => tool.name)
          const sectionNames = (inv.sections ?? []).map(part => part.name)
          send(200, {
            locale,
            modes: state.modes,
            active: session ? effectiveModeId(session) : '',
            defaultMode: state.default ?? '',
            sessions: liveAgents(ctx).map(agent => agent.id),
            // 每个马甲下因「相关工具全部不常驻」而被自动隐藏的提示段，给界面标注用。
            autoDrop: Object.fromEntries(state.modes.map(mode =>
              [mode.id, autoDropForMode(mode, toolNames, sectionNames)])),
            // 配置里引用了已不存在的东西，给界面标出来。
            audit: Object.fromEntries(state.modes.map(mode => [mode.id, auditMode(mode, invFull)])),
            // 注册表里已经没有对应工具的 tool:* 提示段（插件被停用后会残留）。
            orphanSections: toolNames.length === 0 ? [] : (inv.sections ?? [])
              .map(part => part.name)
              .filter(name => name.startsWith('tool:'))
              .filter(name => relatedTools(`tool:${name.slice(5).split(':')[0]}`, toolNames).length === 0),
            ...inv,
            tools: (inv.tools ?? []).map(({ parameters: _p, ...rest }) => rest),
          })
          return
        }
        // 这个会话实际会拿到哪些工具（走真实的 resolve 链，含别的插件的过滤）。
        if (req.method === 'GET' && action === 'effective') {
          const agent = findAgent(ctx, session)
          if (!agent) { send(200, { ok: true, mode: '', tools: [], toolSchemas: [], sections: [], contexts: [], note: 'no-agent' }); return }
          const full = url.searchParams.get('full') === '1'
          let tools = []
          if (typeof ctx.tools?.resolve === 'function') {
            // resolve 的上下文要和 agent loop 一致：agent + 当前模型选择 + signal。
            const set = await ctx.tools.resolve({
              agent,
              modelSelection: agent.model?.current?.(),
              signal: new AbortController().signal,
            })
            try { tools = [...set.view(agent).keys()].sort() } finally {
              try { set.dispose() } catch { /* 已释放 */ }
            }
          } else if (typeof ctx.tools?.getAll === 'function') {
            tools = (ctx.tools.getAll(agent) ?? []).map(def => def.name).sort()
          }
          // 提示段、上下文与实际发给模型的 ToolSchema 一并给出；诊断组装也要带 agent/session。
          let sections = []
          let contexts = []
          let toolSchemas = []
          try {
            const assembly = await ctx.systemPrompt.assemble(diagnosticAssemblyContext(agent))
            sections = (assembly.sections ?? []).map(part => ({
              name: part.name,
              chars: (part.text ?? '').length,
              preview: (part.text ?? '').slice(0, 40),
              ...(part.complete === true ? { complete: true } : {}),
              ...(full ? { text: part.text ?? '' } : {}),
            }))
            contexts = (assembly.contexts ?? []).map(part => ({
              name: part.name,
              chars: (part.text ?? '').length,
              preview: (part.text ?? '').slice(0, 40),
              ...(part.required === true ? { required: true } : {}),
              ...(full ? { text: part.text ?? '' } : {}),
            }))
            toolSchemas = Array.isArray(assembly.tools) ? assembly.tools : []
          } catch { /* 组装失败就只给工具 */ }
          const knownBase = baseline.get(agent)
          const capabilityAvailable = knownBase ? knownBase.has('capability') : tools.includes('capability')
          const outlineSkippedReason = outlineSkippedMap.get(agent) || (capabilityAvailable ? '' : 'capability-unavailable')
          send(200, {
            ok: true,
            mode: effectiveModeId(session),
            tools,
            toolSchemas,
            sections,
            contexts,
            capabilityAvailable,
            outlineSkipped: Boolean(outlineSkippedReason),
            ...(outlineSkippedReason ? { outlineSkippedReason } : {}),
          })
          return
        }
        // 诊断：按模型的方式调一个工具，验证「按需加载」链路（注册表路径）。tool 默认 capability。
        if (req.method === 'GET' && action === 'capability-test') {
          const agent = findAgent(ctx, session)
          if (!agent) { send(200, { ok: false, note: 'no-agent' }); return }
          let args = {}
          try { args = JSON.parse(url.searchParams.get('args') ?? '{}') } catch { /* 空参数 */ }
          const toolName = url.searchParams.get('tool') || 'capability'
          const batch = await ctx.tools.execute({
            calls: [{ type: 'tool-call', id: `cap-test:${Date.now()}`, name: toolName, arguments: JSON.stringify(args) }],
            signal: new AbortController().signal,
            agent,
          })
          const first = batch?.results?.[0]
          send(200, {
            ok: true,
            isError: Boolean(first?.isError),
            text: (first?.result?.content ?? []).filter(p => p.type === 'text').map(p => p.text).join('\n').slice(0, 1500),
            error: first?.error ? String(first.error?.message ?? first.error) : undefined,
          })
          return
        }
        if (req.method === 'GET' && action === 'presets') {
          const { tools } = await inventory(ctx)
          send(200, { ok: true, presets: starterPresets(tools) })
          return
        }
        // 列出 DSH 的 agent preset（标准/全能/PTC 等）和它们各自的工具集。
        if (req.method === 'GET' && action === 'dsh-presets') {
          const presets = ctx.get?.('agentPresets')
          if (!presets) { send(200, { ok: true, presets: [], note: 'no-agentPresets' }); return }
          const rows = (await presets.list?.()) ?? []
          const out = []
          for (const row of rows) {
            const id = row.id ?? row.preset?.id ?? row.config?.id
            if (!id) continue
            let names = []
            try {
              const lease = await presets.acquireScope(id)
              try { names = readToolDefs(ctx.tools, lease.key).map(s => s.name).sort() } finally {
                await lease[Symbol.asyncDispose]()
              }
            } catch (error) { names = [`!${String(error?.message ?? error)}`] }
            out.push({ id, name: row.name ?? row.preset?.name ?? id, description: row.description ?? '', tools: names })
          }
          send(200, { ok: true, presets: out })
          return
        }
        if (req.method === 'POST' && action === 'save') {
          const body = JSON.parse(await readBody(req) || '{}')
          const modes = Array.isArray(body.modes) ? body.modes : []
          const requiredCtx = new Set((cache.sections ?? []).filter(p => p.kind === 'context' && p.required === true).map(p => p.name))
          try {
            validateModes(modes, requiredCtx)
          } catch (error) {
            send(400, { ok: false, error: String(error?.message ?? error) })
            return
          }
          const ids = new Set(modes.map(m => m.id))
          state.modes = modes
          for (const [key, value] of Object.entries(state.active)) {
            if (value && !ids.has(value)) delete state.active[key]
          }
          if (state.default && !ids.has(state.default)) state.default = ''
          await saveState()
          cache.tools = null
          cache.sections = null
          for (const agent of liveAgents(ctx)) await syncPrompt(ctx, agent)
          send(200, { ok: true, modes: state.modes })
          return
        }
        if (req.method === 'POST' && action === 'switch') {
          const body = JSON.parse(await readBody(req) || '{}')
          if (!body.session) throw new Error(t('ui.error.missingSession'))
          // mode: null = 清掉这个会话的选择，让它重新跟随默认马甲。
          if (body.mode === null) {
            delete state.active[body.session]
            const agent = findAgent(ctx, body.session)
            if (agent) {
              applyModeModel(agent, modeOf(agent))
              await syncPrompt(ctx, agent)
            }
            await saveState()
            send(200, { ok: true, active: effectiveModeId(body.session) })
            return
          }
          const mode = await switchMode(ctx, body.session, body.mode ?? '')
          send(200, { ok: true, active: mode ? mode.id : '' })
          return
        }
        // 默认马甲：只对从没显式选过马甲的会话生效。
        if (req.method === 'POST' && action === 'default') {
          const body = JSON.parse(await readBody(req) || '{}')
          const id = String(body.mode ?? '')
          if (id && !modeById(id)) throw new Error(t('ui.error.noSuchMode', { id }))
          state.default = id
          await saveState()
          for (const agent of liveAgents(ctx)) {
            if (agent.id in state.active) continue
            applyModeModel(agent, modeOf(agent))
            await syncPrompt(ctx, agent)
          }
          send(200, { ok: true, default: state.default })
          return
        }
        // 清理失效配置：工具/提示段/上下文/技能/消息种类/模型已经不存在了。
        if (req.method === 'POST' && action === 'prune') {
          const body = JSON.parse(await readBody(req) || '{}')
          const inv = await inventory(ctx)
          if (inv.scoped !== true) {
            throw new Error(t('ui.error.noSessionForPrune'))
          }
          const agent = session ? findAgent(ctx, session) : undefined
          const invFull = {
            ...inv,
            zuitiPromptIds: zuitiFeature.promptIds(),
            zuitiDefaultPromptId: zuitiFeature.defaultPromptId(),
            ...(agent ? { templates: await templateFeature.namesFor(agent) } : {}),
          }
          const only = body.mode ? String(body.mode) : ''
          const removed = {}
          for (const mode of state.modes) {
            if (only && mode.id !== only) continue
            const audit = auditMode(mode, invFull)
            if (audit.total === 0) continue
            pruneMode(mode, audit)
            removed[mode.id] = audit
          }
          const ids = new Set(state.modes.map(mode => mode.id))
          for (const [key, value] of Object.entries(state.active)) {
            if (value && !ids.has(value)) delete state.active[key]
          }
          if (state.default && !ids.has(state.default)) state.default = ''
          await saveState()
          for (const agent of liveAgents(ctx)) await syncPrompt(ctx, agent)
          send(200, { ok: true, removed, modes: state.modes })
          return
        }
        // 复制马甲当模板：服务端直接落盘，id 保持可读。
        if (req.method === 'POST' && action === 'duplicate') {
          const body = JSON.parse(await readBody(req) || '{}')
          const src = modeById(String(body.id ?? ''))
          if (!src) throw new Error(t('ui.error.noSuchMode', { id: body.id }))
          const clone = structuredClone(src)
          clone.id = uniqueId(state.modes.map(m => m.id), src.id)
          clone.name = body.name ? String(body.name) : t('ui.error.copySuffix', { name: src.name || src.id })
          const index = state.modes.findIndex(m => m.id === src.id)
          state.modes.splice(index + 1, 0, clone)
          await saveState()
          send(200, { ok: true, mode: clone, modes: state.modes })
          return
        }
        if (await templateFeature.handleApi({ req, action, url, session, agent: session ? findAgent(ctx, session) : undefined, send })) return
        if (await zuitiFeature.handleApi({ req, action, url, session, agent: session ? findAgent(ctx, session) : undefined, send })) return
        send(404, { ok: false, error: 'unknown endpoint' })
      } catch (error) {
        send(500, { ok: false, error: String(error?.message ?? error) })
      }
    },
  }), 'majia: web API')

}

async function readBody(req) {
  const chunks = []
  for await (const chunk of req) chunks.push(chunk)
  return Buffer.concat(chunks).toString('utf8')
}

/** 纯函数导出，给自测脚本用。 */
export const __test = {
  autoDropForMode, auditMode, pruneMode, relatedTools, tierOfMode,
  applyTextOverride, flattenParamPaths, resolveParamNode, applyToolOverrides,
  applyPresentationOverrides, validateModes, applyMessageOverride, customMessages,
}
