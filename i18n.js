/**
 * 文案。分三类：
 * - `ui`：宿主界面里显示的字（提示段来源、动态消息说明、接口报错）。
 * - `tool`：发给模型的工具声明（描述、参数说明）。
 * - `msg`：工具返回给模型的正文（大纲段、错误、结果分段）。
 *
 * 模型侧文案跟界面语言走同一个 locale：中文环境发中文，其余发英文。
 * 想固定就用 config.locale = 'zh' | 'en'，或环境变量 DSH_MAJIA_LOCALE。
 */

export const LOCALES = ['zh', 'en']

const zh = {
  ui: {
    section: {
      terminal: '终端工具 (dsh-tool-terminal)',
      memoryHints: '记忆提示 (dsh-mnemon)',
      jobs: '后台任务 (dsh-tool-terminal)',
      goal: '目标管理 (dsh-tool-goal)',
      schedule: '定时任务 (dsh-schedule)',
      mcp: 'MCP 资源服务',
      cwd: '工作目录 (dsh-working-directory)',
      sandbox: '沙箱策略 (dsh-sandbox-policy)',
      approval: '审批策略 (dsh-user-approval)',
      memorySettings: '记忆/设置 (dsh-mneme)',
      subagent: '子代理上下文 (dsh-subagent)',
      builtinTool: '内置工具 ({name})',
      memoryPlugin: '记忆插件 (dsh-mnemon)',
      fastMode: '极速模式 (dsh-fast-mode)',
      freeSearch: '联网搜索 (dsh-free-search)',
      persona: '部署人格',
      uiRules: '界面/交付规范',
      appEnv: '应用环境说明',
      contextRules: '上下文规则',
      harness: '运行时基础',
      plan: '计划模式',
      team: '多代理团队',
      other: '系统/插件',
    },
    kind: {
      'agent-instructions': 'AGENTS.md / 项目指令',
      'model-selection': '模型切换通知 ([model changed: ...])',
      'time-context': '当前时间快照',
      'plan-mode': '计划模式状态提示',
      'plan-review': '计划评审提示',
      goal: '目标轮次驱动提示',
      'repeat-tool-reminder': '重复调工具提醒',
      'action-cards': '交互卡片说明',
      'session-reference': '会话引用上下文',
      'memory-bodies': '记忆插件召回正文',
      'plugin:dsh-vision-router': '视觉路由提示',
    },
    error: {
      noSuchMode: '没有这个马甲：{id}',
      missingModeId: '马甲 id 缺失或重复',
      missingSession: '缺少 session',
      noSessionForPrune: '当前没有打开的会话，注册表视图不完整，无法判断哪些配置失效；先打开任意会话再清理。',
      copySuffix: '{name} 副本',
      sectionScope: '[mode-panel] 段落 {name} 无法在该会话作用域注册：{error}',
      contextScope: '[mode-panel] 上下文 {name} 无法在该会话作用域注册：{error}',
    },
    preset: {
      'lean-dev': '精简编码',
      'readonly-review': '只读审查',
      'light-chat': '纯聊轻量',
    },
    defaultLabel: '(默认)',
    listJoin: '、',
    none: '无',
    notSet: '未设置',
  },
  tool: {
    switchMode: {
      description: '切换当前会话的马甲。不传参数则报当前马甲与可选清单。',
      mode: '马甲 id；省略则查询',
      description_required: '一句话说明这次在做什么，界面调用行会显示它',
      cardQuery: '查询当前马甲',
      cardSwitch: '切到 {mode}',
    },
    capability: {
      description: '查看并调用不在工具列表里的能力。describe 看参数（一次可查多个，用 names 数组）；call 执行（一次可调多个，用 calls 数组）。',
      action: 'describe / call',
      name: '单个能力名（工具名）',
      names: 'describe 一次查多个时用',
      args: 'call 单个时的参数对象',
      calls: 'call 一次调多个时用：[{name, args}]',
      description_required: '一句话说明这次在做什么，界面调用行会显示它',
      cardList: 'list 已停用',
      cardDescribe: '查看 {names} 的参数',
      cardCall: '调用 {names}',
    },
    contextReport: {
      description: '按来源统计当前上下文占用。',
      card: '统计上下文占用',
    },
    skill: {
      name: '技能名（会话技能目录里的 kebab-case 名字），或 SKILL.md 的路径：绝对路径、~/ 路径，或相对工作目录的路径。给路径时直接读该文件。',
      hint: '也可以直接给 SKILL.md 的路径（绝对路径、~/ 或相对工作目录），此时读取该文件。',
    },
  },
  msg: {
    outlineHeader: '## 按需能力',
    outlineIntro: '这些能力不在工具列表里。需要时用 capability。',
    outlineLine: '- {name}：{hint}',
    outlineLineBare: '- {name}',
    outlineDescribe: '- 看参数：`capability({action:"describe",names:["<名字>","<名字2>"],description:"看参数"})`，一次可查多个。',
    outlineCall: '- 调用：`capability({action:"call",calls:[{name:"<名字>",args:{...}},{name:"<名字2>",args:{...}}],description:"<一句话说明在做什么>"})`，一次可调多个。',
    skillsOff: '<system-reminder>\n当前马甲不使用技能目录。\n</system-reminder>',
    listDisabled: 'list 已停用：能力清单在系统提示的「按需能力」段里，直接 describe 你要用的那几个。',
    missingTarget: '缺少 name 或 names',
    missingCalls: '缺少 name 或 calls',
    unknownCapability: '没有这个能力：{name}',
    alreadyResident: '{name} 本来就在工具列表里，直接调用即可。',
    closedElsewhere: '{name} 已被其他策略关闭，这里不代为调用。',
    describeBlock: '## {name}\n{description}\n参数：{schema}',
    describeEmpty: '没有可描述的能力。',
    callEmpty: '没有可调用的能力。',
    callBlock: '## {name}{failed}\n{text}',
    callFailed: '（失败）',
    switchNoAgent: '没有会话，无法切马甲。',
    switchCurrent: '当前马甲：{current}\n可选：{modes}',
    switchDone: '已切到 {id}{name}。下一轮请求生效。',
    switchDefault: '已切回默认（不启用马甲）。下一轮请求生效。',
    reportMode: '马甲：{mode}',
    reportTotal: '上下文合计约 {total} 字符',
    skillNeedsName: 'skill 需要 name：技能名或 SKILL.md 路径',
    skillUnreadable: '既不是技能名（要 kebab-case），也读不到这个路径：{target}',
    skillReadFailed: '读不到 {file}：{error}',
    skillBinary: '{file} 不是文本文件',
    skillTruncated: '…（已截断，原文件 {total} 字符）',
  },
}

const en = {
  ui: {
    section: {
      terminal: 'Terminal (dsh-tool-terminal)',
      memoryHints: 'Memory hints (dsh-mnemon)',
      jobs: 'Background jobs (dsh-tool-terminal)',
      goal: 'Goals (dsh-tool-goal)',
      schedule: 'Scheduling (dsh-schedule)',
      mcp: 'MCP resource servers',
      cwd: 'Working directory (dsh-working-directory)',
      sandbox: 'Sandbox policy (dsh-sandbox-policy)',
      approval: 'Approval policy (dsh-user-approval)',
      memorySettings: 'Memory & settings (dsh-mneme)',
      subagent: 'Subagent context (dsh-subagent)',
      builtinTool: 'Built-in tool ({name})',
      memoryPlugin: 'Memory plugin (dsh-mnemon)',
      fastMode: 'Fast mode (dsh-fast-mode)',
      freeSearch: 'Web search (dsh-free-search)',
      persona: 'Deployment persona',
      uiRules: 'UI & deliverable rules',
      appEnv: 'App environment',
      contextRules: 'Context rules',
      harness: 'Harness baseline',
      plan: 'Plan mode',
      team: 'Multi-agent team',
      other: 'System / plugin',
    },
    kind: {
      'agent-instructions': 'AGENTS.md / project instructions',
      'model-selection': 'Model change notice ([model changed: ...])',
      'time-context': 'Current time snapshot',
      'plan-mode': 'Plan mode status',
      'plan-review': 'Plan review prompt',
      goal: 'Goal round driver',
      'repeat-tool-reminder': 'Repeated tool call reminder',
      'action-cards': 'Action card guidance',
      'session-reference': 'Session reference context',
      'memory-bodies': 'Recalled memory bodies',
      'plugin:dsh-vision-router': 'Vision routing hint',
    },
    error: {
      noSuchMode: 'No such majia: {id}',
      missingModeId: 'Majia id missing or duplicated',
      missingSession: 'Missing session',
      noSessionForPrune: 'No open session, so the registry view is incomplete and staleness cannot be judged. Open a session first.',
      copySuffix: '{name} copy',
      sectionScope: '[majia] section {name} could not be scoped to this session: {error}',
      contextScope: '[majia] context {name} could not be scoped to this session: {error}',
    },
    preset: {
      'lean-dev': 'Lean Dev',
      'readonly-review': 'Readonly Review',
      'light-chat': 'Light Chat',
    },
    defaultLabel: '(default)',
    listJoin: ', ',
    none: 'none',
    notSet: 'not set',
  },
  tool: {
    switchMode: {
      description: 'Switch the majia of the current session. Call without arguments to report the current majia and the available list.',
      mode: 'Majia id; omit to query',
      description_required: 'One line saying what this call does; shown on the call row',
      cardQuery: 'Query current majia',
      cardSwitch: 'Switch to {mode}',
    },
    capability: {
      description: 'Inspect and call capabilities that are not in the tool list. describe shows parameters (pass several via names); call executes (pass several via calls).',
      action: 'describe / call',
      name: 'Single capability name (tool name)',
      names: 'Several names for one describe',
      args: 'Argument object for a single call',
      calls: 'Several targets for one call: [{name, args}]',
      description_required: 'One line saying what this call does; shown on the call row',
      cardList: 'list is disabled',
      cardDescribe: 'Inspect {names}',
      cardCall: 'Call {names}',
    },
    contextReport: {
      description: 'Report context usage grouped by source.',
      card: 'Measure context usage',
    },
    skill: {
      name: 'Skill name (kebab-case, from the session skill catalog), or a path to a SKILL.md: absolute, ~/, or relative to the working directory. A path is read directly.',
      hint: 'You may also pass a path to a SKILL.md (absolute, ~/, or relative to the working directory); that file is read instead.',
    },
  },
  msg: {
    outlineHeader: '## On-demand capabilities',
    outlineIntro: 'These capabilities are not in the tool list. Use capability when you need one.',
    outlineLine: '- {name}: {hint}',
    outlineLineBare: '- {name}',
    outlineDescribe: '- Inspect: `capability({action:"describe",names:["<name>","<name2>"],description:"inspect params"})` — several at once.',
    outlineCall: '- Call: `capability({action:"call",calls:[{name:"<name>",args:{...}},{name:"<name2>",args:{...}}],description:"<what you are doing>"})` — several at once.',
    skillsOff: '<system-reminder>\nThis majia does not use the skill catalog.\n</system-reminder>',
    listDisabled: 'list is disabled: the capability index is already in the "On-demand capabilities" section of the system prompt. Just describe the ones you need.',
    missingTarget: 'Missing name or names',
    missingCalls: 'Missing name or calls',
    unknownCapability: 'No such capability: {name}',
    alreadyResident: '{name} is already in the tool list; call it directly.',
    closedElsewhere: '{name} was disabled by another policy; not calling it on your behalf.',
    describeBlock: '## {name}\n{description}\nParameters: {schema}',
    describeEmpty: 'Nothing to describe.',
    callEmpty: 'Nothing to call.',
    callBlock: '## {name}{failed}\n{text}',
    callFailed: ' (failed)',
    switchNoAgent: 'No session, cannot switch majia.',
    switchCurrent: 'Current majia: {current}\nAvailable: {modes}',
    switchDone: 'Switched to {id}{name}. Takes effect on the next request.',
    switchDefault: 'Switched back to default (no majia). Takes effect on the next request.',
    reportMode: 'Majia: {mode}',
    reportTotal: 'Context total ≈ {total} characters',
    skillNeedsName: 'skill needs name: a skill name or a SKILL.md path',
    skillUnreadable: 'Neither a skill name (kebab-case) nor a readable path: {target}',
    skillReadFailed: 'Cannot read {file}: {error}',
    skillBinary: '{file} is not a text file',
    skillTruncated: '… (truncated; original was {total} characters)',
  },
}

export const DICT = { zh, en }

/** 从配置/环境变量/系统语言里挑一个 locale。 */
export function resolveLocale(config = {}) {
  const explicit = config.locale ?? process.env.DSH_MAJIA_LOCALE ?? ''
  const lowered = String(explicit).toLowerCase()
  if (lowered.startsWith('zh')) return 'zh'
  if (lowered.startsWith('en')) return 'en'
  if (lowered) return 'en'
  const env = process.env.LC_ALL || process.env.LC_MESSAGES || process.env.LANG || ''
  return String(env).toLowerCase().startsWith('zh') ? 'zh' : 'en'
}

/** 取文案：t('msg.listDisabled')，占位符用 {name}。 */
export function makeT(locale) {
  const dict = DICT[locale] ?? DICT.en
  const lookup = (path) => path.split('.').reduce((node, key) => (node == null ? undefined : node[key]), dict)
  return function t(path, vars) {
    const raw = lookup(path)
    if (typeof raw !== 'string') return path
    if (!vars) return raw
    return raw.replace(/\{(\w+)\}/g, (whole, key) => (key in vars ? String(vars[key]) : whole))
  }
}
