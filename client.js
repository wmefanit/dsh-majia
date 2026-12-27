window.__ModuleLoader__.load({
  id: 'dsh-majia',
  factory(require) {
    const React = require('react')
    const ReactDOM = (() => { try { return require('react-dom') } catch { return null } })()
    const h = React.createElement
    const API = '/majia/api'
    const CHANGE_EVENT = 'majia:changed'
    const OPEN_EVENT = 'majia:open'
    const TOAST_EVENT = 'majia:toast'
    const CONFIRM_EVENT = 'majia:confirm'
    const TIERS = ['resident', 'outline', 'hidden']
    let clientCtx = null
    let lastSessionId = ''

    const STR = {
      zh: {
        mode: '马甲', def: '默认', defDesc: '完整工具与部署人格', title: '马甲配置', add: '新建马甲',
        presets: '导入推荐模板', presetsDone: '已导入模板，点保存生效',
        copy: '复制', del: '删除', save: '保存', saved: '已保存', dirty: '有未保存的修改',
        setDefault: '设为默认', unsetDefault: '取消默认', defaultBadge: '默认',
        copyDone: '已复制为新马甲', defaultDone: '已设为默认（新会话自动穿上）',
        staleTitle: '失效配置（引用的东西已不存在）', prune: '清理失效配置', pruneDone: '已清理失效配置',
        staleTools: '工具', staleSections: '提示段', staleContexts: '上下文', staleSkills: '技能', staleMessages: '消息种类', staleTemplates: '命令模板', staleModel: '模型',
        tabModes: '马甲配置', tabTemplates: '命令模板',
        tplLabel: '命令模板', tplHint: '控制本马甲能否用 /模板名 参数；展开后只填入输入框草稿，绝不自动发送',
        tplAll: '全部可用', tplAllow: '仅限白名单', tplOff: '关闭',
        tplReload: '刷新模板', tplNew: '新建全局模板', tplEmpty: '还没有命令模板。点「新建全局模板」创建一个，或在项目 .majia/prompts/ 下放 .md 文件。',
        tplName: '命令名（不含 /）', tplNamePh: '例如：review（仅小写字母/数字/_/-）',
        tplDesc: '说明', tplDescPh: '在 / 补全菜单里显示的一句话说明',
        tplArgHint: '参数提示（可选）', tplArgHintPh: '例如：<文件路径> [关注点]',
        tplBody: '模板正文（支持 $1、$@、${1:-默认}）', tplBodyPh: '请帮我审查 $1，重点关注 ${2:-安全性与边界条件}。',
        tplSave: '保存模板', tplSaved: '模板已保存并刷新命令', tplDel: '删除模板', tplDeleted: '模板已删除',
        tplCopyGlobal: '复制到全局',
        tplSrcProject: '项目', tplSrcGlobal: '全局', tplSrcExtra: 'Pi/外部',
        tplConflict: '与内置命令重名，已跳过注册',
        tplDraftInserted: '已填入草稿，请检查后发送', tplUndo: '撤销回原草稿', tplDismiss: '关闭',
        tplConflictTitle: '草稿在生成期间被修改', tplConflictBody: '输入框里现在有新内容，怎么处理刚展开的结果？',
        tplOverwrite: '覆盖草稿', tplDiscard: '放弃结果', tplCopyResult: '复制结果', tplCopied: '已复制到剪贴板',
        tplPreview: '展开结果预览', tplReadonlyProj: '项目模板只读（同名项目模板覆盖全局）。复制到全局后可编辑，在非本项目生效。',
        tplReadonlyExtra: '外部/Pi 目录模板只读。复制到全局后可编辑。',
        tplCmdUnsupported: '当前宿主不支持注册命令（commands 服务不可用），模板命令不会生效。',
        tplStaleItem: '已失效（点此移除）', tplNotSavedReload: '保存或刷新后同步',
        name: '名称', namePh: '例如：精简编码 / 纯聊', persona: '人格',
        personaHint: '留空沿用部署人格', model: '模型', modelDef: '沿用会话默认',
        modelCustom: '自定义', skills: '技能目录',
        skillsHint: '控制每轮是否把已安装技能的目录（<available_skills>）发给模型；模型据此知道有哪些技能可按需加载',
        all: '全部', skillAll: '全部发送', skillOff: '完全隐藏（省 token）', skillOnly: '仅限指定（白名单）',
        tools: '工具', toolsHint: '常驻＝直接给模型；大纲＝只留一行说明，需要时用 capability 调；收起＝完全隐藏',
        sections: '提示段', sectionsHint: '包含 System 提示段与 User 运行时上下文，按占用排序；勾掉的不会发给模型，点右侧看正文',
        autoTools: '相关工具全部不常驻时，自动隐藏它的提示段',
        autoBadge: '自动',
        secSys: 'System', secCtx: 'User上下文',
        messages: '动态用户消息', messagesHint: '运行中塞进对话的 user 消息：勾掉＝丢弃；点「编辑文案」可替换/前插/后追加；下方可加自定义纸条',
        msgBuiltin: '内置', msgOverrideWarn: '系统核心消息：改文案可能影响运行行为，拿不准就点恢复默认',
        msgDroppedHint: '该种类已被勾掉丢弃，覆写不会生效；先取消勾选',
        msgCustom: '自定义纸条：本马甲自动塞给模型', msgCustomAdd: '＋ 新增纸条',
        msgCustomPh: '要注入的内容，写短一点省 token…', msgTimingEvery: '每次请求', msgTimingFirst: '仅新回合首步',
        msgOn: '启用', msgOff: '停用', msgDel: '删除',
        viewText: '内容', hideText: '收起', emptyText: '（当前为空）',
        resident: '常驻', outline: '大纲', hidden: '收起', entry: '入口',
        empty: '还没有马甲。点下面按钮导入 3 套常用模板，或打开配置面板自定义。',
        filter: '搜工具名或说明…', loading: '加载中…', pick: '左边选一个马甲，或先导入模板',
        bulkAll: '全部常驻', bulkCore: '常用常驻', bulkOutline: '全部大纲', bulkHide: '全部收起',
        skillPh: '额外技能名，逗号分隔', openPanel: '打开配置面板（全屏视图）',
        settingsDesc: '马甲编辑器已移到宽屏独立面板，避免在设置弹窗里挤成一团。',
        saved_pct: '省', noMatch: '没有匹配的工具',
        needSession: '当前没有打开的会话，列表里缺文件/终端这类基础工具。打开任意会话后回来刷新。',
        cardList: 'list 已停用', cardDescribe: '查看 {names} 的参数', cardCall: '调用 {names}',
        cardSwitch: '切到 {mode}', cardQuery: '查询当前马甲',
        statePreparing: '准备中…', stateRunning: '运行中', stateFailed: '失败', stateDone: '完成',
        listJoin: '、',
        ovDefault: '默认', ovReplace: '替换', ovPrepend: '前插', ovAppend: '后追加',
        ovReset: '恢复默认', ovEdit: '编辑文案', ovEdited: '已改文案',
        ovPlaceholder: '输入自定义文案…', ovOutlineHint: '大纲单行摘要（留空用工具说明前 60 字）',
        ovToolDesc: '工具说明', ovParams: '参数说明（仅改文案，结构只读）',
        ovRequired: '必填', ovReadonly: '只读',
        ovRequiredCtxWarn: '核心上下文：仅允许在末尾追加，禁止隐藏或整段替换',
        ovCapWarn: 'capability 是调用收起能力的入口，误改说明可能导致模型不会调用收起工具',
        ovPersonaRedirect: '人格设置统一在上方「人格」框编辑',
        staleToolOv: '工具文案覆写', staleParamOv: '参数文案覆写', staleOutlineHints: '大纲摘要', staleSecOv: '提示段覆写', staleCtxOv: '上下文覆写', staleMsgOv: '消息覆写',
        staleZuiti: '嘴替提示词', zuitiLabel: '嘴替', zuitiOffHint: '当前马甲已关闭嘴替', zuitiGenerate: '生成', zuitiRetry: '重试', zuitiCancel: '取消',
        zuitiRunning: '生成中…', zuitiMore: '更多选项', zuitiModelLabel: '临时模型覆盖', zuitiModelFollow: '跟随当前模型', zuitiEmptyHint: '先输入意图或有对话记录后再用',
        zuitiDraftFilled: '已填入草稿，请检查后发送', zuitiUndo: '撤销回原草稿', zuitiConflictTitle: '草稿在生成期间被修改', zuitiConflictBody: '输入框里有新内容，怎么处理刚生成的嘴替文本？',
        zuitiOverwrite: '覆盖草稿', zuitiDiscard: '放弃结果', zuitiCopyResult: '复制结果', tabZuiti: '嘴替提示词', zuitiNewPrompt: '新建提示词', zuitiPromptName: '名称',
        zuitiPromptText: '正文（提示词指令）', zuitiSaveLib: '保存修改', zuitiLibSaved: '已保存提示词库', zuitiBuiltin: '内置', zuitiDefaultBadge: '默认',
        zuitiSetDefault: '设为全局默认', zuitiDuplicate: '复制为新提示词', zuitiCopySuffix: '副本', zuitiDeletePrompt: '删除',
        zuitiDeletedPrompt: '已删除提示词（引用它的马甲将回退全局默认）', zuitiBuiltinHint: '内置提示词不可删除；可复制为新提示词后修改，或直接改名/编辑正文。', zuitiDirtyHint: '有未保存的修改，保存后生效',
        zuitiEnableLabel: '允许当前马甲使用嘴替', zuitiDefaultGroupLabel: '默认提示词组', zuitiGlobalDefaultOption: '跟随全局默认',
        zuitiStalePromptHint: '引用的提示词已不存在（当前临时回退全局默认；可在「清理失效配置」中回退）', zuitiHint: '嘴替结合完整会话上下文代写回复，只填入草稿不自动发送。',
        zuitiLlmMissing: '宿主未提供 llm 生成服务，嘴替无法运行。', zuitiOpenPanel: '管理提示词库',
      },
      en: {
        mode: 'Majia', def: 'Default', defDesc: 'Full tools & deployment persona', title: 'Majia', add: 'New majia',
        presets: 'Load starter presets', presetsDone: 'Presets loaded — hit Save',
        copy: 'Duplicate', del: 'Delete', save: 'Save', saved: 'Saved', dirty: 'Unsaved changes',
        setDefault: 'Set as default', unsetDefault: 'Unset default', defaultBadge: 'default',
        copyDone: 'Duplicated as a new majia', defaultDone: 'Default for new sessions',
        staleTitle: 'Stale config (references things that no longer exist)', prune: 'Prune stale config', pruneDone: 'Stale config pruned',
        staleTools: 'tools', staleSections: 'sections', staleContexts: 'contexts', staleSkills: 'skills', staleMessages: 'message kinds', staleTemplates: 'templates', staleModel: 'model',
        tabModes: 'Majia', tabTemplates: 'Templates',
        tplLabel: 'Command templates', tplHint: 'Controls /template args in this majia; expanded text fills the draft without auto-sending',
        tplAll: 'All', tplAllow: 'Allowlist', tplOff: 'Off',
        tplReload: 'Reload', tplNew: 'New global template', tplEmpty: 'No templates yet. Create a global template or add .md files under .majia/prompts/.',
        tplName: 'Command name (without /)', tplNamePh: 'e.g. review (lowercase letters, digits, _ or -)',
        tplDesc: 'Description', tplDescPh: 'One-line description shown in / menu',
        tplArgHint: 'Argument hint (optional)', tplArgHintPh: 'e.g. <file> [focus]',
        tplBody: 'Template body ($1, $@, ${1:-default})',
        tplBodyPh: 'Review $1 focusing on ${2:-safety and edge cases}.',
        tplSave: 'Save template', tplSaved: 'Template saved and commands reloaded', tplDel: 'Delete', tplDeleted: 'Template deleted',
        tplCopyGlobal: 'Copy to global',
        tplSrcProject: 'Project', tplSrcGlobal: 'Global', tplSrcExtra: 'Pi/Extra',
        tplConflict: 'Conflicts with built-in command; skipped',
        tplDraftInserted: 'Inserted into draft — review and send', tplUndo: 'Undo', tplDismiss: 'Dismiss',
        tplConflictTitle: 'Draft changed while generating', tplConflictBody: 'The composer now has new text. What to do with the result?',
        tplOverwrite: 'Overwrite draft', tplDiscard: 'Discard result', tplCopyResult: 'Copy result', tplCopied: 'Copied to clipboard',
        tplPreview: 'Result preview', tplReadonlyProj: 'Project template (read-only; overrides global with same name here). Copy to global to edit; applies outside this project.',
        tplReadonlyExtra: 'Extra/Pi directory template (read-only). Copy to global to edit.',
        tplCmdUnsupported: 'commands service is unavailable in this host; template commands cannot run.',
        tplStaleItem: 'Stale (click to remove)', tplNotSavedReload: 'Synced on save or reload',
        name: 'Name', namePh: 'e.g. Lean Dev / Chat', persona: 'Persona',
        personaHint: 'Empty keeps deployment persona', model: 'Model', modelDef: 'Session default',
        modelCustom: 'Custom', skills: 'Skill catalog',
        skillsHint: 'Controls whether the installed skill index (<available_skills>) is sent to the model each turn',
        all: 'All', skillAll: 'Send all', skillOff: 'Hide all (save tokens)', skillOnly: 'Allow list only',
        tools: 'Tools', toolsHint: 'Resident = in schema; Outline = one-line hint, call via capability; Hidden = omitted',
        sections: 'Prompt sections', sectionsHint: 'Includes System sections & User runtime contexts; ticked ones are omitted; expand to inspect text',
        autoTools: 'Auto-hide a tool section when none of its tools is resident',
        autoBadge: 'auto',
        secSys: 'System', secCtx: 'User context',
        messages: 'Dynamic user msgs', messagesHint: 'Runtime user-role messages: tick to drop; Edit text to replace/prepend/append; add custom notes below',
        msgBuiltin: 'core', msgOverrideWarn: 'Core runtime message: editing may change behavior; use Reset if unsure',
        msgDroppedHint: 'Kind is dropped; overrides have no effect until unticked',
        msgCustom: 'Custom notes: injected for this majia', msgCustomAdd: '+ Add note',
        msgCustomPh: 'Text to inject; keep it short to save tokens…', msgTimingEvery: 'Every request', msgTimingFirst: 'First step of turn',
        msgOn: 'on', msgOff: 'off', msgDel: 'Delete',
        viewText: 'Text', hideText: 'Hide', emptyText: '(empty)',
        resident: 'Resident', outline: 'Outline', hidden: 'Hidden', entry: 'entry',
        empty: 'No majia yet. Load the 3 starter presets below, or open the editor.',
        filter: 'Search tools or descriptions…', loading: 'Loading…', pick: 'Pick a majia or load presets',
        bulkAll: 'All resident', bulkCore: 'Core resident', bulkOutline: 'All outline', bulkHide: 'All hidden',
        skillPh: 'Extra skill names, comma-separated', openPanel: 'Open the wide majia editor',
        settingsDesc: 'The majia editor opens in a wide modal instead of the narrow Settings pane.',
        saved_pct: 'saved', noMatch: 'No matching tools',
        needSession: 'No open session, so file/shell tools are missing from this list. Open a session and refresh.',
        cardList: 'list is disabled', cardDescribe: 'Inspect {names}', cardCall: 'Call {names}',
        cardSwitch: 'Switch to {mode}', cardQuery: 'Query current majia',
        statePreparing: 'preparing…', stateRunning: 'running', stateFailed: 'failed', stateDone: 'done',
        listJoin: ', ',
        ovDefault: 'Default', ovReplace: 'Replace', ovPrepend: 'Prepend', ovAppend: 'Append',
        ovReset: 'Reset', ovEdit: 'Edit text', ovEdited: 'edited',
        ovPlaceholder: 'Enter custom text…', ovOutlineHint: 'Outline one-line hint (empty = first 60 chars of description)',
        ovToolDesc: 'Tool description', ovParams: 'Parameter descriptions (text only, schema read-only)',
        ovRequired: 'required', ovReadonly: 'read-only',
        ovRequiredCtxWarn: 'Required context: append only; drop and replace are blocked',
        ovCapWarn: 'capability is the entry for withheld tools; altering its text may confuse the model',
        ovPersonaRedirect: 'Edit persona in the Persona field above',
        staleToolOv: 'tool overrides', staleParamOv: 'param overrides', staleOutlineHints: 'outline hints', staleSecOv: 'section overrides', staleCtxOv: 'context overrides', staleMsgOv: 'message overrides',
        staleZuiti: 'zuiti prompt', zuitiLabel: 'Zuiti', zuitiOffHint: 'Zuiti is disabled for this majia', zuitiGenerate: 'Generate',
        zuitiRetry: 'Retry', zuitiCancel: 'Cancel', zuitiRunning: 'Generating…', zuitiMore: 'More options',
        zuitiModelLabel: 'Temporary model override', zuitiModelFollow: 'Follow current model',
        zuitiEmptyHint: 'Type an intention or start a conversation first', zuitiDraftFilled: 'Inserted into draft — review and send',
        zuitiUndo: 'Undo to original draft', zuitiConflictTitle: 'Draft changed while generating',
        zuitiConflictBody: 'The composer now has new text. What to do with the generated text?', zuitiOverwrite: 'Overwrite draft',
        zuitiDiscard: 'Discard result', zuitiCopyResult: 'Copy result', tabZuiti: 'Zuiti prompts', zuitiNewPrompt: 'New prompt',
        zuitiPromptName: 'Name', zuitiPromptText: 'Prompt text (instructions)', zuitiSaveLib: 'Save changes', zuitiLibSaved: 'Prompt library saved',
        zuitiBuiltin: 'Built-in', zuitiDefaultBadge: 'Default', zuitiSetDefault: 'Set as global default', zuitiDuplicate: 'Copy as new prompt',
        zuitiCopySuffix: 'copy', zuitiDeletePrompt: 'Delete', zuitiDeletedPrompt: 'Prompt deleted (majias using it fall back to global default)',
        zuitiBuiltinHint: 'Built-in prompt cannot be deleted. Copy it to a new prompt or edit directly.',
        zuitiDirtyHint: 'Unsaved changes — save to apply', zuitiEnableLabel: 'Allow Zuiti for this majia',
        zuitiDefaultGroupLabel: 'Default prompt group', zuitiGlobalDefaultOption: 'Follow global default',
        zuitiStalePromptHint: 'Referenced prompt no longer exists (falling back to global default; Prune resets it)',
        zuitiHint: 'Zuiti drafts replies from full conversation context into the composer without auto-sending.',
        zuitiLlmMissing: 'Host llm service is unavailable; Zuiti cannot run.', zuitiOpenPanel: 'Manage prompts',
      },
    }

    // 颜色一律从 currentColor 派生：宿主主题是深是浅都能看清，不依赖具体设计令牌。
    const tok = {
      text: 'currentColor',
      dim: 'color-mix(in srgb, currentColor 62%, transparent)',
      mute: 'color-mix(in srgb, currentColor 40%, transparent)',
      bg: 'color-mix(in srgb, currentColor 5%, transparent)',
      bg2: 'color-mix(in srgb, currentColor 10%, transparent)',
      border: 'color-mix(in srgb, currentColor 20%, transparent)',
      accent: 'var(--dsw-alias-state-business-primary, #4c8dff)',
      accentBg: 'color-mix(in srgb, var(--dsw-alias-state-business-primary, #4c8dff) 16%, transparent)',
    }

    function fmtChars(n) { return n >= 1000 ? `${(n / 1000).toFixed(1)}k` : `${n}` }

    // 马甲显示名：英文界面优先 nameEn，中文界面优先 name。
    function displayName(mode, lang) {
      if (!mode) return ''
      if (lang === 'en') return mode.nameEn || mode.name || mode.id
      return mode.name || mode.nameEn || mode.id
    }

    // 占位符替换：fmt('查看 {names}', { names: 'a、b' })
    function fmt(template, vars) {
      return String(template ?? '').replace(/\{(\w+)\}/g, (whole, key) => (key in vars ? String(vars[key]) : whole))
    }

    // 「常用常驻」批量按钮用；推荐模板本身由后端生成。
    const CORE_TOOL = /^(read|write|apply_patch|bash|glob|grep|todo_write|working_directory|read_image)$/
    function isCoreTool(name) { return CORE_TOOL.test(name) }

    // 推荐模板由后端按真实工具表生成，界面只做本地化。
    async function fetchPresets(lang) {
      const { presets } = await api('presets')
      return (presets ?? []).map(preset => {
        const { nameEn, ...rest } = preset
        return { ...rest, name: lang === 'en' ? (nameEn || preset.name) : preset.name }
      })
    }

    function tierOfTool(mode, tool) {
      if (tool.entry) return 'resident'
      return mode.tools?.tiers?.[tool.name] ?? mode.tools?.default ?? 'resident'
    }

    function summarizeMode(mode, tools) {
      const count = { resident: 0, outline: 0, hidden: 0 }
      let resChars = 0, totalChars = 0, outlineChars = 0
      for (const tool of tools) {
        totalChars += tool.chars || 0
        const tier = tierOfTool(mode, tool)
        count[tier]++
        if (tier === 'resident') resChars += tool.chars || 0
        if (tier === 'outline') {
          // 与后端大纲段的写法一致：名字 + 一句 60 字以内的提示。
          const brief = (tool.description || '').replace(/\s+/g, ' ').trim()
          outlineChars += 3 + tool.name.length + (brief ? Math.min(60, brief.length) + 1 : 0)
        }
      }
      if (count.outline > 0) outlineChars += 120
      const savedPct = totalChars > 0 ? Math.max(0, Math.round((1 - resChars / totalChars) * 100)) : 0
      return { ...count, resChars, totalChars, outlineChars, savedPct }
    }

    // 服务端在 /state 里给 locale，优先用它：界面文案和模型侧文案才能保持一致。
    let serverLocale = ''
    function useLang() {
      if (serverLocale) return /^zh/i.test(serverLocale) ? 'zh' : 'en'
      const lang = (typeof document !== 'undefined' && (document.documentElement.lang || '')) || ''
      return /^zh/i.test(lang) ? 'zh' : 'en'
    }

    async function api(action, body) {
      const options = body
        ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }
        : {}
      const response = await fetch(`${API}/${action}`, options)
      const data = await response.json().catch(() => ({}))
      if (!response.ok || data.ok === false) {
        const err = new Error(data.error ?? `HTTP ${response.status}`)
        err.status = response.status
        throw err
      }
      if (data.locale) serverLocale = data.locale
      return data
    }

    function notifyChanged() {
      if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(CHANGE_EVENT))
    }
    function openEditorModal(tab) {
      const name = typeof tab === 'string' ? tab : ''
      if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(OPEN_EVENT, { detail: name ? { tab: name } : {} }))
    }
    function showToast(detail) {
      if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(TOAST_EVENT, { detail }))
    }
    // 通用确认弹窗：挂在 shell.overlay 顶层，可被草稿冲突/删除确认复用。
    function showConfirm(detail) {
      if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(CONFIRM_EVENT, { detail }))
    }

    // 浮层要 portal 到 body，会脱离主题作用域，所以显式取锚点的实际前景/背景色。
    function readTheme(el) {
      let node = el
      let bg = ''
      while (node && node !== document.documentElement) {
        const c = getComputedStyle(node).backgroundColor
        if (c && c !== 'rgba(0, 0, 0, 0)' && c !== 'transparent') { bg = c; break }
        node = node.parentElement
      }
      if (!bg) bg = getComputedStyle(document.body).backgroundColor || '#ffffff'
      return { color: getComputedStyle(el).color || '#e6e6e6', bg }
    }

    function inputStyle() {
      return {
        width: '100%', boxSizing: 'border-box', padding: '6px 10px', borderRadius: 8,
        border: `1px solid ${tok.border}`, background: tok.bg, color: tok.text, font: 'inherit', fontSize: 13,
      }
    }

    // 选中态只换边框和底色，不换字色：任何主题下文字都读得出来。
    function pill(active, compact) {
      return {
        padding: compact ? '2px 8px' : '4px 10px', borderRadius: 999, cursor: 'pointer',
        font: 'inherit', fontSize: compact ? 11 : 12, whiteSpace: 'nowrap', flexShrink: 0,
        border: `1px solid ${active ? tok.accent : tok.border}`,
        background: active ? tok.accentBg : 'transparent',
        color: tok.text,
        fontWeight: active ? 600 : 400,
      }
    }

    function PopoverPortal(props) {
      const { anchorRef, onClose, children } = props
      const [pos, setPos] = React.useState(null)
      const [theme, setTheme] = React.useState(null)
      const boxRef = React.useRef(null)

      React.useLayoutEffect(() => {
        const el = anchorRef.current
        if (!el) return
        setTheme(readTheme(el))
        const update = () => {
          const r = el.getBoundingClientRect()
          setPos({
            left: Math.max(8, Math.min(r.left, window.innerWidth - 300)),
            bottom: Math.max(8, window.innerHeight - r.top + 8),
          })
        }
        update()
        window.addEventListener('resize', update)
        return () => window.removeEventListener('resize', update)
      }, [anchorRef])

      React.useEffect(() => {
        const onDown = (e) => {
          if (anchorRef.current?.contains(e.target)) return
          if (boxRef.current?.contains(e.target)) return
          onClose()
        }
        const onKey = (e) => { if (e.key === 'Escape') onClose() }
        document.addEventListener('mousedown', onDown)
        document.addEventListener('keydown', onKey)
        return () => {
          document.removeEventListener('mousedown', onDown)
          document.removeEventListener('keydown', onKey)
        }
      }, [anchorRef, onClose])

      if (!pos || !theme) return null
      const box = h('div', {
        ref: boxRef,
        style: {
          position: 'fixed', left: pos.left, bottom: pos.bottom, zIndex: 9999,
          width: 288, maxWidth: 'calc(100vw - 16px)', maxHeight: '60vh', overflowY: 'auto',
          color: theme.color, background: theme.bg,
          border: `1px solid ${tok.border}`, borderRadius: 12, padding: 6,
          boxShadow: '0 10px 30px rgba(0,0,0,.28)',
          display: 'flex', flexDirection: 'column', gap: 2, fontSize: 13,
        },
      }, children)

      return ReactDOM && typeof document !== 'undefined' ? ReactDOM.createPortal(box, document.body) : box
    }

    // 输入框工具栏左侧：当前马甲，点开浮层选择
    function Chip(props) {
      const lang = useLang()
      const t = STR[lang]
      const [state, setState] = React.useState(null)
      const [open, setOpen] = React.useState(false)
      const [busy, setBusy] = React.useState(false)
      const btnRef = React.useRef(null)
      const session = props.sessionId

      const reload = React.useCallback(() => {
        if (!session) return
        api(`state?session=${encodeURIComponent(session)}`).then(setState).catch(() => {})
      }, [session])

      React.useEffect(() => { reload() }, [reload])
      React.useEffect(() => { if (session) lastSessionId = session }, [session])
      React.useEffect(() => {
        window.addEventListener(CHANGE_EVENT, reload)
        return () => window.removeEventListener(CHANGE_EVENT, reload)
      }, [reload])

      if (!session) return null
      const modes = state?.modes ?? []
      const tools = state?.tools ?? []
      const activeId = state?.active ?? ''
      const current = modes.find(m => m.id === activeId)

      const choose = async (id) => {
        setBusy(true)
        try {
          await api('switch', { session, mode: id })
          setState(s => s ? { ...s, active: id } : s)
          setOpen(false)
          notifyChanged()
        } finally { setBusy(false) }
      }

      const loadStarter = async () => {
        setBusy(true)
        try {
          const presets = await fetchPresets(lang)
          await api('save', { modes: presets })
          setState(s => s ? { ...s, modes: presets } : s)
          notifyChanged()
        } finally { setBusy(false) }
      }

      const rowStyle = (isSelected) => ({
        display: 'flex', alignItems: 'center', gap: 8, width: '100%', textAlign: 'left',
        padding: '7px 10px', borderRadius: 8, cursor: busy ? 'default' : 'pointer',
        font: 'inherit', color: tok.text, border: 'none',
        background: isSelected ? tok.bg2 : 'transparent',
      })

      return h('div', { style: { display: 'inline-flex', alignItems: 'center' } },
        h('button', {
          ref: btnRef,
          type: 'button',
          onClick: () => setOpen(v => !v),
          disabled: busy,
          title: t.mode,
          style: {
            display: 'inline-flex', alignItems: 'center', gap: 5, height: 28, padding: '0 10px',
            borderRadius: 999, cursor: 'pointer', font: 'inherit', fontSize: 12,
            whiteSpace: 'nowrap', flexShrink: 0, color: tok.text,
            border: `1px solid ${current ? tok.accent : tok.border}`,
            background: current ? tok.accentBg : 'transparent',
          },
        },
        h('span', { style: { fontSize: 13, lineHeight: 1 } }, '🎭'),
        h('span', null, current ? displayName(current, lang) : t.mode),
        h('span', { style: { opacity: .55, fontSize: 10 } }, open ? '▴' : '▾')),
        open && h(PopoverPortal, { anchorRef: btnRef, onClose: () => setOpen(false) },
          h('button', { type: 'button', disabled: busy, onClick: () => choose(''), style: rowStyle(!current) },
            h('span', { style: { width: 14, color: tok.accent, fontWeight: 700 } }, !current ? '✓' : ''),
            h('div', { style: { flex: 1, minWidth: 0 } },
              h('div', { style: { fontWeight: 500 } }, t.def),
              h('div', { style: { fontSize: 11, color: tok.dim } }, t.defDesc))),
          modes.length > 0 && h('div', { style: { height: 1, background: tok.border, margin: '4px 6px' } }),
          modes.map(mode => {
            const stat = summarizeMode(mode, tools)
            const selected = mode.id === activeId
            return h('button', {
              key: mode.id, type: 'button', disabled: busy,
              onClick: () => choose(mode.id), style: rowStyle(selected),
            },
            h('span', { style: { width: 14, color: tok.accent, fontWeight: 700 } }, selected ? '✓' : ''),
            h('div', { style: { flex: 1, minWidth: 0 } },
              h('div', { style: { display: 'flex', alignItems: 'center', gap: 6 } },
                h('span', { style: { fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, displayName(mode, lang)),
                mode.id === state?.defaultMode && h('span', {
                  style: {
                    fontSize: 10, padding: '1px 5px', borderRadius: 4, flexShrink: 0,
                    border: `1px solid ${tok.accent}`, color: tok.accent,
                  },
                }, t.defaultBadge)),
              h('div', { style: { fontSize: 11, color: tok.dim } },
                `${t.resident} ${stat.resident} · ${t.outline} ${stat.outline} · ${t.hidden} ${stat.hidden} · ${t.saved_pct} ${stat.savedPct}%`)))
          }),
          modes.length === 0 && h('div', { style: { padding: '8px 10px', display: 'flex', flexDirection: 'column', gap: 8 } },
            h('div', { style: { fontSize: 12, color: tok.dim, lineHeight: 1.5 } }, t.empty),
            h('button', {
              type: 'button', disabled: busy, onClick: loadStarter,
              style: { ...pill(false), fontWeight: 500, background: tok.accentBg, borderColor: tok.accent },
            }, `⚡ ${t.presets}`)),
          h('div', { style: { borderTop: `1px solid ${tok.border}`, marginTop: 4, paddingTop: 4 } },
            h('button', {
              type: 'button',
              onClick: () => { setOpen(false); openEditorModal() },
              style: {
                width: '100%', textAlign: 'left', padding: '6px 10px', borderRadius: 8, cursor: 'pointer',
                font: 'inherit', fontSize: 12, fontWeight: 500, border: 'none', background: 'transparent', color: tok.accent,
              },
            }, `⚙ ${t.openPanel}`))))
    }

    function Field(props) {
      return h('div', { style: { display: 'flex', gap: 10, alignItems: 'flex-start' } },
        h('div', { style: { width: 64, flex: '0 0 auto', paddingTop: 6, color: tok.dim, fontSize: 12 } }, props.label),
        h('div', { style: { flex: 1, minWidth: 0 } }, props.children))
    }

    function TierButtons(props) {
      const { tool, tier, onSet, t } = props
      return h('div', { style: { flex: '0 0 auto', display: 'flex', gap: 3 } },
        TIERS.map(value => h('button', {
          key: value, type: 'button', disabled: tool.entry,
          onClick: () => onSet(tool.name, value),
          style: {
            width: 40, padding: '2px 0', borderRadius: 6, font: 'inherit', fontSize: 11,
            whiteSpace: 'nowrap', flexShrink: 0, textAlign: 'center',
            cursor: tool.entry ? 'default' : 'pointer',
            border: `1px solid ${tier === value ? tok.accent : tok.border}`,
            background: tier === value ? tok.accentBg : 'transparent',
            color: tool.entry ? tok.mute : tok.text,
            fontWeight: tier === value ? 600 : 400,
            opacity: tool.entry && value !== 'resident' ? .35 : 1,
          },
        }, t[value])))
    }

    function ToolRow(props) {
      const { tool, tier, onSet, t, mode, patch } = props
      const [open, setOpen] = React.useState(false)
      const [schemaInfo, setSchemaInfo] = React.useState(null)
      const [loading, setLoading] = React.useState(false)
      const ov = mode?.tools?.overrides?.[tool.name]
      const hint = mode?.tools?.outlineHints?.[tool.name]
      const hasOv = Boolean((ov?.mode && (ov?.description || Object.keys(ov?.params ?? {}).length)) || hint)

      const toggleOpen = () => {
        const next = !open
        setOpen(next)
        if (next && !schemaInfo && !loading) {
          setLoading(true)
          api(`tool-schema?name=${encodeURIComponent(tool.name)}`)
            .then(setSchemaInfo)
            .catch(() => setSchemaInfo({ description: tool.description ?? '', params: [] }))
            .finally(() => setLoading(false))
        }
      }

      const updateToolOv = (nextRule) => {
        const all = { ...(mode.tools?.overrides ?? {}) }
        if (!nextRule || (!nextRule.mode && !Object.keys(nextRule.params ?? {}).length)) delete all[tool.name]
        else all[tool.name] = nextRule
        patch({ tools: { ...mode.tools, overrides: all } })
      }
      const updateParamOv = (paramPath, nextParamRule) => {
        const cur = { ...(mode.tools?.overrides?.[tool.name] ?? {}) }
        const params = { ...(cur.params ?? {}) }
        if (!nextParamRule || !nextParamRule.mode) delete params[paramPath]
        else params[paramPath] = nextParamRule
        if (Object.keys(params).length === 0) delete cur.params
        else cur.params = params
        updateToolOv(cur)
      }
      const updateHint = (val) => {
        const all = { ...(mode.tools?.outlineHints ?? {}) }
        if (!val) delete all[tool.name]
        else all[tool.name] = val
        patch({ tools: { ...mode.tools, outlineHints: all } })
      }

      const modes = [['', t.ovDefault], ['replace', t.ovReplace], ['prepend', t.ovPrepend], ['append', t.ovAppend]]
      return h('div', { style: { borderTop: `1px solid ${tok.border}` } },
        h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, padding: '4px 8px' } },
          h('span', {
            title: tool.description ? `${tool.name}\n${tool.description}` : tool.name,
            style: {
              flex: '1 1 0', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
              fontFamily: 'ui-monospace, monospace', fontSize: 12,
              color: tool.entry ? tok.dim : tok.text,
            },
          }, tool.name),
          hasOv && h('span', {
            style: {
              fontSize: 10, padding: '1px 5px', borderRadius: 4, flexShrink: 0,
              border: `1px solid ${tok.accent}`, color: tok.accent,
            },
          }, t.ovEdited),
          h('button', {
            type: 'button', onClick: toggleOpen,
            style: { ...pill(open, true), padding: '1px 6px', fontSize: 10 },
          }, open ? t.hideText : t.ovEdit),
          h('span', {
            style: { flex: '0 0 auto', width: 32, textAlign: 'right', fontSize: 10, color: tok.mute },
          }, fmtChars(tool.chars || 0)),
          h(TierButtons, { tool, tier, onSet, t })),
        open && h('div', {
          style: { padding: '8px 10px', background: tok.bg, borderTop: `1px solid ${tok.border}`, display: 'flex', flexDirection: 'column', gap: 8, fontSize: 12 },
        },
        tool.entry && h('div', { style: { color: '#e5484d', fontSize: 11 } }, `⚠ ${t.ovCapWarn}`),
        tier === 'outline' && h('div', null,
          h('div', { style: { color: tok.dim, fontSize: 11, marginBottom: 4 } }, t.ovOutlineHint),
          h('input', {
            value: hint ?? '', placeholder: t.ovOutlineHint,
            onChange: e => updateHint(e.target.value), style: inputStyle(),
          })),
        h('div', null,
          h('div', { style: { display: 'flex', alignItems: 'center', gap: 6, marginBottom: 4, flexWrap: 'wrap' } },
            h('span', { style: { color: tok.dim, fontSize: 11 } }, t.ovToolDesc),
            modes.map(([k, label]) => h('button', {
              key: k || 'def', type: 'button',
              onClick: () => updateToolOv(k ? { ...(ov ?? {}), mode: k, description: ov?.description ?? '' } : { ...(ov ?? {}), mode: undefined, description: undefined }),
              style: pill((ov?.mode ?? '') === k, true),
            }, label)),
            ov?.mode && h('button', {
              type: 'button', onClick: () => updateToolOv({ ...(ov ?? {}), mode: undefined, description: undefined }),
              style: { ...pill(false, true), fontSize: 10 },
            }, t.ovReset)),
          ov?.mode && h('textarea', {
            rows: 2, value: ov?.description ?? '', placeholder: t.ovPlaceholder,
            onChange: e => updateToolOv({ ...(ov ?? {}), mode: ov.mode, description: e.target.value }),
            style: { ...inputStyle(), resize: 'vertical', fontSize: 12 },
          }),
          h('div', { style: { color: tok.mute, fontSize: 11, marginTop: 4, whiteSpace: 'pre-wrap' } },
            loading ? t.loading : (schemaInfo?.description || tool.description || t.emptyText))),
        schemaInfo?.params?.length > 0 && h('div', { style: { display: 'flex', flexDirection: 'column', gap: 6 } },
          h('div', { style: { color: tok.dim, fontSize: 11 } }, t.ovParams),
          schemaInfo.params.map(p => {
            const pOv = ov?.params?.[p.path]
            return h('div', { key: p.path, style: { padding: '6px 8px', border: `1px solid ${tok.border}`, borderRadius: 6 } },
              h('div', { style: { display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', marginBottom: 4 } },
                h('span', { style: { fontFamily: 'ui-monospace, monospace', fontSize: 11, fontWeight: 600 } }, p.path),
                p.type && h('span', { style: { fontSize: 10, color: tok.dim, background: tok.bg2, padding: '1px 4px', borderRadius: 4 } }, p.type),
                p.required && h('span', { style: { fontSize: 10, color: tok.accent } }, t.ovRequired),
                modes.map(([k, label]) => h('button', {
                  key: k || 'def', type: 'button',
                  onClick: () => updateParamOv(p.path, k ? { mode: k, description: pOv?.description ?? '' } : null),
                  style: { ...pill((pOv?.mode ?? '') === k, true), padding: '1px 6px', fontSize: 10 },
                }, label))),
              pOv?.mode && h('textarea', {
                rows: 2, value: pOv?.description ?? '', placeholder: t.ovPlaceholder,
                onChange: e => updateParamOv(p.path, { mode: pOv.mode, description: e.target.value }),
                style: { ...inputStyle(), resize: 'vertical', fontSize: 11 },
              }),
              h('div', { style: { color: tok.mute, fontSize: 11, marginTop: 2 } }, p.description || t.emptyText))
          }))))
    }

    function ToolGroup(props) {
      const { group, list, t, tierOf, onSet, onSetGroup, mode, patch } = props
      const header = list.length > 1 && h('div', {
        style: {
          display: 'flex', alignItems: 'center', gap: 8, padding: '4px 8px',
          background: tok.bg2, borderTop: `1px solid ${tok.border}`,
        },
      },
      h('span', {
        style: {
          flex: '1 1 0', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
          fontSize: 11, fontWeight: 600, color: tok.dim, fontFamily: 'ui-monospace, monospace',
        },
      }, `${group} · ${list.length}`),
      h('div', { style: { flex: '0 0 auto', display: 'flex', gap: 3 } },
        TIERS.map(value => h('button', {
          key: value, type: 'button', onClick: () => onSetGroup(list, value),
          style: {
            width: 40, padding: '1px 0', borderRadius: 5, fontSize: 10, cursor: 'pointer',
            font: 'inherit', whiteSpace: 'nowrap', flexShrink: 0, textAlign: 'center',
            border: `1px solid ${tok.border}`, background: 'transparent', color: tok.dim,
          },
        }, t[value]))))

      return h('div', null, header, list.map(tool => h(ToolRow, {
        key: tool.name, tool, tier: tierOf(tool.name), onSet, t, mode, patch,
      })))
    }

    function Editor(props) {
      const { mode, patch, tools, sections, messageKinds, models, skillsList, autoDrop, t } = props
      const lang = useLang()
      const [filter, setFilter] = React.useState('')
      const [tierFilter, setTierFilter] = React.useState('all')
      const [expandedSec, setExpandedSec] = React.useState(null)
      const [expandedMsg, setExpandedMsg] = React.useState(null)
      const tiers = mode.tools?.tiers ?? {}
      const tierOf = (name) => {
        const tool = tools.find(x => x.name === name)
        return tool ? tierOfTool(mode, tool) : (tiers[name] ?? mode.tools?.default ?? 'resident')
      }
      const setTier = (name, tier) => patch({ tools: { ...mode.tools, tiers: { ...tiers, [name]: tier } } })
      const setBulk = (resolver, defTier) => {
        const next = {}
        for (const tool of tools) if (!tool.entry) next[tool.name] = resolver(tool.name)
        patch({ tools: { ...mode.tools, tiers: next, default: defTier } })
      }
      const setGroup = (list, tier) => {
        const next = { ...tiers }
        for (const tool of list) if (!tool.entry) next[tool.name] = tier
        patch({ tools: { ...mode.tools, tiers: next } })
      }

      const stat = summarizeMode(mode, tools)
      const q = filter.trim().toLowerCase()
      const visible = tools.filter(tool => {
        if (tierFilter !== 'all' && tierOfTool(mode, tool) !== tierFilter) return false
        if (!q) return true
        return tool.name.toLowerCase().includes(q) || (tool.description || '').toLowerCase().includes(q)
      })
      const groups = new Map()
      for (const tool of visible) {
        const at = tool.name.indexOf('_')
        const key = at > 0 ? `${tool.name.slice(0, at)}_*` : tool.name
        groups.set(key, [...(groups.get(key) ?? []), tool])
      }

      const droppedSec = new Set(mode.sections?.drop ?? [])
      const droppedCtx = new Set(mode.contexts?.drop ?? [])
      const droppedMsg = new Set(mode.messages?.drop ?? [])
      const autoSet = new Set(autoDrop ?? [])
      const skills = mode.skills ?? {}
      const allowSet = new Set(skills.allow ?? [])
      const curModelKey = mode.model?.provider && mode.model?.model ? `${mode.model.provider}/${mode.model.model}` : ''
      const modelKnown = !curModelKey || models.some(m => `${m.provider}/${m.model}` === curModelKey)

      const tierChips = [['all', t.all, tools.length], ...TIERS.map(k => [k, t[k], stat[k]])]

      return h(React.Fragment, null,
        h('div', {
          style: {
            display: 'flex', alignItems: 'center', gap: 10, padding: '8px 12px', borderRadius: 10,
            background: tok.bg2, border: `1px solid ${tok.border}`, fontSize: 12,
          },
        },
        h('span', {
          style: { flex: '1 1 0', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: tok.dim },
        }, `${t.resident} ${stat.resident}（${fmtChars(stat.resChars)}）· ${t.outline} ${stat.outline}（${fmtChars(stat.outlineChars)}）· ${t.hidden} ${stat.hidden}`),
        h('span', { style: { flex: '0 0 auto', color: tok.accent, fontWeight: 600, whiteSpace: 'nowrap' } },
          `${t.saved_pct} ${stat.savedPct}%`)),
        h(Field, { label: t.name }, h('input', {
          value: (lang === 'en' ? mode.nameEn ?? '' : mode.name ?? ''), placeholder: t.namePh,
          onChange: event => patch(lang === 'en' ? { nameEn: event.target.value } : { name: event.target.value }),
          style: inputStyle(),
        })),
        h(Field, { label: t.persona }, h('textarea', {
          value: mode.persona ?? '', rows: 3, placeholder: t.personaHint,
          onChange: event => patch({ persona: event.target.value }),
          style: { ...inputStyle(), resize: 'vertical' },
        })),
        h(Field, { label: t.model }, h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap' } },
          models.length > 0 && h('select', {
            value: modelKnown ? curModelKey : '__custom__',
            onChange: event => {
              const v = event.target.value
              if (!v) patch({ model: { provider: '', model: '' } })
              else if (v !== '__custom__') {
                const [provider, ...rest] = v.split('/')
                patch({ model: { provider, model: rest.join('/') } })
              }
            },
            style: { ...inputStyle(), flex: 1, minWidth: 180 },
          },
          h('option', { value: '' }, t.modelDef),
          models.map(m => h('option', { key: `${m.provider}/${m.model}`, value: `${m.provider}/${m.model}` },
            `${m.providerName} / ${m.name}`)),
          !modelKnown && h('option', { value: '__custom__' }, `${t.modelCustom} (${curModelKey})`)),
          (models.length === 0 || !modelKnown) && h('div', { style: { display: 'flex', gap: 8, flex: 1, minWidth: 180 } },
            h('input', {
              value: mode.model?.provider ?? '', placeholder: 'provider',
              onChange: event => patch({ model: { ...mode.model, provider: event.target.value } }),
              style: inputStyle(),
            }),
            h('input', {
              value: mode.model?.model ?? '', placeholder: 'model',
              onChange: event => patch({ model: { ...mode.model, model: event.target.value } }),
              style: inputStyle(),
            })))),
        h(ZuitiModeField, { mode, patch, t }),
        h(Field, { label: t.skills }, h('div', { style: { display: 'flex', flexDirection: 'column', gap: 8 } },
          h('div', { style: { color: tok.dim, fontSize: 12, lineHeight: 1.5 } }, t.skillsHint),
          h('div', { style: { display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' } },
            ['all', 'off', 'only'].map(rule => h('button', {
              key: rule, type: 'button',
              onClick: () => patch({ skills: { ...skills, catalog: rule } }),
              style: pill((skills.catalog ?? 'all') === rule),
            }, t[rule === 'all' ? 'skillAll' : rule === 'off' ? 'skillOff' : 'skillOnly']))),
          skills.catalog === 'only' && h('div', { style: { display: 'flex', flexDirection: 'column', gap: 6 } },
            skillsList.length > 0 && h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 6 } },
              skillsList.map(s => h('button', {
                key: s.name, type: 'button', title: s.description || s.name,
                onClick: () => {
                  const next = new Set(allowSet)
                  if (allowSet.has(s.name)) next.delete(s.name); else next.add(s.name)
                  patch({ skills: { ...skills, allow: [...next] } })
                },
                style: pill(allowSet.has(s.name), true),
              }, s.name))),
            h('input', {
              value: (skills.allow ?? []).join(', '), placeholder: t.skillPh,
              onChange: event => patch({
                skills: { ...skills, allow: event.target.value.split(',').map(v => v.trim()).filter(Boolean) },
              }),
              style: inputStyle(),
            })))),
        h(TemplatesAllowField, { mode, patch, t }),
        h(Field, { label: t.tools }, h('div', null,
          h('div', { style: { color: tok.dim, marginBottom: 6, fontSize: 12, lineHeight: 1.5 } }, t.toolsHint),
          h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 6 } },
            tierChips.map(([key, label, count]) => h('button', {
              key, type: 'button', onClick: () => setTierFilter(key),
              style: pill(tierFilter === key, true),
            }, `${label} ${count}`))),
          h('input', {
            value: filter, placeholder: t.filter,
            onChange: event => setFilter(event.target.value),
            style: { ...inputStyle(), marginBottom: 6 },
          }),
          h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 8 } },
            h('button', { type: 'button', onClick: () => setBulk(() => 'resident', 'resident'), style: pill(false, true) }, t.bulkAll),
            h('button', { type: 'button', onClick: () => setBulk(n => isCoreTool(n) ? 'resident' : 'outline', 'outline'), style: pill(false, true) }, t.bulkCore),
            h('button', { type: 'button', onClick: () => setBulk(() => 'outline', 'outline'), style: pill(false, true) }, t.bulkOutline),
            h('button', { type: 'button', onClick: () => setBulk(() => 'hidden', 'hidden'), style: pill(false, true) }, t.bulkHide)),
          h('div', { style: { maxHeight: 320, overflow: 'auto', border: `1px solid ${tok.border}`, borderRadius: 8 } },
            visible.length === 0 && h('div', { style: { padding: 12, color: tok.dim, fontSize: 12 } }, t.noMatch),
            [...groups.entries()].map(([group, list]) => h(ToolGroup, {
              key: group, group, list, t, tierOf, onSet: setTier, onSetGroup: setGroup, mode, patch,
            }))))),
        sections.length > 0 && h(Field, { label: t.sections }, h('div', null,
          h('div', { style: { color: tok.dim, marginBottom: 6, fontSize: 12, lineHeight: 1.5 } }, t.sectionsHint),
          h('label', {
            style: {
              display: 'flex', alignItems: 'center', gap: 6, marginBottom: 6, fontSize: 12,
              cursor: 'pointer', color: tok.text,
            },
          },
          h('input', {
            type: 'checkbox',
            checked: mode.sections?.autoTools !== false,
            onChange: event => patch({ sections: { ...(mode.sections ?? {}), autoTools: event.target.checked } }),
          }),
          h('span', null, t.autoTools)),
          h('div', { style: { border: `1px solid ${tok.border}`, borderRadius: 8, maxHeight: 280, overflow: 'auto' } },
            sections.map((part, idx) => {
              const isCtx = part.kind === 'context'
              const key = `${part.kind || 'section'}:${part.name}`
              const auto = !isCtx && autoSet.has(part.name)
              const isReq = isCtx && part.required === true
              const isComplete = !isCtx && part.complete === true
              const isPersonaPrefix = !isCtx && part.name === 'deployment:persona-prefix'
              const isDropped = auto || (!isReq && (isCtx ? droppedCtx : droppedSec).has(part.name))
              const ovMap = isCtx ? (mode.contexts?.overrides ?? {}) : (mode.sections?.overrides ?? {})
              const ovRule = ovMap[part.name]
              const setPartOv = (nextRule) => {
                const nextMap = { ...ovMap }
                if (!nextRule || !nextRule.mode) delete nextMap[part.name]
                else nextMap[part.name] = nextRule
                patch(isCtx
                  ? { contexts: { ...(mode.contexts ?? {}), overrides: nextMap } }
                  : { sections: { ...(mode.sections ?? {}), overrides: nextMap } })
              }
              const open = expandedSec === key
              const ovModes = isReq
                ? [['', t.ovDefault], ['append', t.ovAppend]]
                : [['', t.ovDefault], ['replace', t.ovReplace], ['prepend', t.ovPrepend], ['append', t.ovAppend]]
              return h('div', { key, style: { borderTop: idx ? `1px solid ${tok.border}` : 'none' } },
                h('div', {
                  style: {
                    display: 'flex', alignItems: 'center', gap: 8, padding: '5px 8px',
                    background: isDropped ? tok.accentBg : 'transparent',
                  },
                },
                h('input', {
                  type: 'checkbox',
                  checked: isDropped,
                  disabled: auto || isReq,
                  title: auto ? t.autoTools : (isReq ? t.ovRequiredCtxWarn : ''),
                  onChange: event => {
                    const base = isCtx ? droppedCtx : droppedSec
                    const next = new Set(base)
                    if (event.target.checked) next.add(part.name)
                    else next.delete(part.name)
                    patch(isCtx
                      ? { contexts: { ...(mode.contexts ?? {}), drop: [...next] } }
                      : { sections: { ...(mode.sections ?? {}), drop: [...next] } })
                  },
                }),
                h('span', {
                  style: {
                    fontSize: 10, padding: '1px 5px', borderRadius: 4, flexShrink: 0,
                    border: `1px solid ${isCtx ? tok.accent : tok.border}`,
                    color: isCtx ? tok.accent : tok.dim,
                  },
                }, isCtx ? t.secCtx : t.secSys),
                h('span', { style: { fontFamily: 'ui-monospace, monospace', fontSize: 12, flexShrink: 0 } }, part.name),
                auto && h('span', {
                  style: {
                    fontSize: 10, padding: '1px 5px', borderRadius: 4, flexShrink: 0,
                    border: `1px solid ${tok.accent}`, color: tok.accent,
                  },
                }, t.autoBadge),
                ovRule?.mode && h('span', {
                  style: {
                    fontSize: 10, padding: '1px 5px', borderRadius: 4, flexShrink: 0,
                    border: `1px solid ${tok.accent}`, color: tok.accent,
                  },
                }, t.ovEdited),
                isComplete && h('span', { style: { fontSize: 10, color: tok.mute, flexShrink: 0 } }, t.ovReadonly),
                isReq && h('span', { style: { fontSize: 10, color: '#e5484d', flexShrink: 0 }, title: t.ovRequiredCtxWarn }, `⚠ ${t.ovRequired}`),
                part.source && h('span', {
                  style: {
                    fontSize: 11, color: tok.dim, background: tok.bg2, padding: '1px 6px', borderRadius: 4,
                    overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: 200,
                  },
                }, part.source),
                h('span', { style: { flex: 1 } }),
                h('span', { style: { fontSize: 11, color: tok.mute, flexShrink: 0 } }, fmtChars(part.chars || 0)),
                h('button', {
                  type: 'button',
                  onClick: () => setExpandedSec(open ? null : key),
                  style: { ...pill(open, true), padding: '1px 7px', fontSize: 11 },
                }, open ? `${t.hideText} ▴` : `${t.viewText} ▾`)),
                open && h('div', { style: { borderTop: `1px solid ${tok.border}`, background: tok.bg } },
                  isReq && h('div', { style: { padding: '6px 10px 0', fontSize: 11, color: '#e5484d' } }, `⚠ ${t.ovRequiredCtxWarn}`),
                  isPersonaPrefix
                    ? h('div', { style: { padding: '6px 10px', fontSize: 11, color: tok.dim } }, t.ovPersonaRedirect)
                    : (!isComplete && h('div', { style: { padding: '6px 10px', display: 'flex', flexDirection: 'column', gap: 6 } },
                      h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' } },
                        ovModes.map(([k, label]) => h('button', {
                          key: k || 'def', type: 'button', disabled: isDropped,
                          onClick: () => setPartOv(k ? { mode: k, text: ovRule?.text ?? '' } : null),
                          style: { ...pill((ovRule?.mode ?? '') === k, true), opacity: isDropped ? .5 : 1 },
                        }, label)),
                        ovRule?.mode && h('button', {
                          type: 'button', disabled: isDropped, onClick: () => setPartOv(null),
                          style: { ...pill(false, true), fontSize: 10, opacity: isDropped ? .5 : 1 },
                        }, t.ovReset)),
                      ovRule?.mode && h('textarea', {
                        rows: 3, disabled: isDropped, value: ovRule?.text ?? '', placeholder: t.ovPlaceholder,
                        onChange: e => setPartOv({ mode: ovRule.mode, text: e.target.value }),
                        style: { ...inputStyle(), resize: 'vertical', fontSize: 12, opacity: isDropped ? .5 : 1 },
                      }))),
                  h('pre', {
                    style: {
                      margin: 0, padding: '8px 10px', fontSize: 11, lineHeight: 1.5,
                      fontFamily: 'ui-monospace, monospace', whiteSpace: 'pre-wrap', wordBreak: 'break-word',
                      color: tok.dim, borderTop: `1px solid ${tok.border}`,
                      maxHeight: 180, overflow: 'auto',
                    },
                  }, part.text || t.emptyText)))
            })))),
        h(Field, { label: t.messages }, h('div', null,
          h('div', { style: { color: tok.dim, marginBottom: 6, fontSize: 12, lineHeight: 1.5 } }, t.messagesHint),
          messageKinds.length > 0 && h('div', { style: { border: `1px solid ${tok.border}`, borderRadius: 8, maxHeight: 260, overflow: 'auto' } },
            messageKinds.map((item, idx) => {
              const isDropped = droppedMsg.has(item.kind)
              const msgOvRule = mode.messages?.overrides?.[item.kind]
              const open = expandedMsg === item.kind
              const setMsgOv = (rule) => {
                const overrides = { ...(mode.messages?.overrides ?? {}) }
                if (rule) overrides[item.kind] = rule
                else delete overrides[item.kind]
                patch({ messages: { ...mode.messages, overrides } })
              }
              return h('div', {
                key: item.kind,
                style: { borderTop: idx ? `1px solid ${tok.border}` : 'none', background: isDropped ? tok.accentBg : 'transparent' },
              },
              h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, padding: '5px 8px' } },
                h('input', {
                  type: 'checkbox', checked: isDropped,
                  onChange: event => {
                    const next = new Set(droppedMsg)
                    if (event.target.checked) next.add(item.kind)
                    else next.delete(item.kind)
                    patch({ messages: { ...mode.messages, drop: [...next] } })
                  },
                }),
                h('span', { style: { fontFamily: 'ui-monospace, monospace', fontSize: 12, flexShrink: 0 } }, item.kind),
                item.builtin && h('span', {
                  style: { fontSize: 10, padding: '1px 5px', borderRadius: 4, flexShrink: 0, border: `1px solid ${tok.border}`, color: tok.dim },
                }, t.msgBuiltin),
                msgOvRule?.mode && h('span', {
                  style: { fontSize: 10, padding: '1px 5px', borderRadius: 4, flexShrink: 0, border: `1px solid ${tok.accent}`, color: tok.accent },
                }, t.ovEdited),
                h('span', { style: { fontSize: 12, color: tok.dim, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, item.desc),
                h('span', { style: { flex: 1 } }),
                h('button', {
                  type: 'button', onClick: () => setExpandedMsg(open ? null : item.kind),
                  style: { ...pill(open, true), padding: '1px 7px', fontSize: 11 },
                }, open ? `${t.hideText} ▴` : `${t.ovEdit} ▾`)),
              open && h('div', { style: { borderTop: `1px solid ${tok.border}`, padding: '6px 10px', display: 'flex', flexDirection: 'column', gap: 6, background: tok.bg } },
                item.builtin && h('div', { style: { fontSize: 11, color: '#e5484d' } }, `⚠ ${t.msgOverrideWarn}`),
                isDropped && h('div', { style: { fontSize: 11, color: tok.dim } }, t.msgDroppedHint),
                h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' } },
                  [['', t.ovDefault], ['replace', t.ovReplace], ['prepend', t.ovPrepend], ['append', t.ovAppend]].map(([k, label]) => h('button', {
                    key: k || 'def', type: 'button', disabled: isDropped,
                    onClick: () => setMsgOv(k ? { mode: k, text: msgOvRule?.text ?? '' } : null),
                    style: { ...pill((msgOvRule?.mode ?? '') === k, true), opacity: isDropped ? .5 : 1 },
                  }, label)),
                  msgOvRule?.mode && h('button', {
                    type: 'button', disabled: isDropped, onClick: () => setMsgOv(null),
                    style: { ...pill(false, true), fontSize: 10, opacity: isDropped ? .5 : 1 },
                  }, t.ovReset)),
                msgOvRule?.mode && h('textarea', {
                  rows: 3, disabled: isDropped, value: msgOvRule.text ?? '', placeholder: t.ovPlaceholder,
                  onChange: e => setMsgOv({ mode: msgOvRule.mode, text: e.target.value }),
                  style: { ...inputStyle(), resize: 'vertical', fontSize: 12, opacity: isDropped ? .5 : 1 },
                })))
            })),
          h('div', { style: { marginTop: 10, display: 'flex', alignItems: 'center', gap: 8 } },
            h('span', { style: { fontSize: 12, color: tok.dim } }, t.msgCustom),
            h('span', { style: { flex: 1 } }),
            h('button', {
              type: 'button',
              onClick: () => {
                const list = [...(mode.messages?.custom ?? [])]
                let n = list.length + 1
                while (list.some(item => item.id === `note-${n}`)) n += 1
                list.push({ id: `note-${n}`, text: '', enabled: true, timing: 'every' })
                patch({ messages: { ...mode.messages, custom: list } })
              },
              style: { ...pill(false, true), fontSize: 11 },
            }, t.msgCustomAdd)),
          (mode.messages?.custom ?? []).map((item, idx) => {
            const setItem = (next) => {
              const list = (mode.messages?.custom ?? []).map((row, i) => i === idx ? { ...row, ...next } : row)
              patch({ messages: { ...mode.messages, custom: list } })
            }
            return h('div', {
              key: item.id,
              style: { border: `1px solid ${tok.border}`, borderRadius: 8, padding: '6px 10px', marginTop: 6, display: 'flex', flexDirection: 'column', gap: 6 },
            },
            h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, fontSize: 11 } },
              h('label', { style: { display: 'flex', alignItems: 'center', gap: 4, cursor: 'pointer', color: tok.dim } },
                h('input', { type: 'checkbox', checked: item.enabled !== false, onChange: e => setItem({ enabled: e.target.checked }) }),
                item.enabled !== false ? t.msgOn : t.msgOff),
              h('select', {
                value: item.timing ?? 'every',
                onChange: e => setItem({ timing: e.target.value }),
                style: { ...inputStyle(), width: 'auto', padding: '2px 6px', fontSize: 11 },
              },
              h('option', { value: 'every' }, t.msgTimingEvery),
              h('option', { value: 'first' }, t.msgTimingFirst)),
              h('span', { style: { fontFamily: 'ui-monospace, monospace', color: tok.mute } }, item.id),
              h('span', { style: { flex: 1 } }),
              h('button', {
                type: 'button',
                onClick: () => patch({ messages: { ...mode.messages, custom: (mode.messages?.custom ?? []).filter((_, i) => i !== idx) } }),
                style: { ...pill(false, true), fontSize: 10 },
              }, t.msgDel)),
            h('textarea', {
              rows: 2, value: item.text ?? '', placeholder: t.msgCustomPh,
              onChange: e => setItem({ text: e.target.value }),
              style: { ...inputStyle(), resize: 'vertical', fontSize: 12, opacity: item.enabled === false ? .5 : 1 },
            }))
          }))))
    }

    // 设置页：管理马甲
    function Panel() {
      const lang = useLang()
      const t = STR[lang]
      const [state, setState] = React.useState(null)
      const [modes, setModes] = React.useState([])
      const [selected, setSelected] = React.useState(0)
      const [dirty, setDirty] = React.useState(false)
      const [message, setMessage] = React.useState('')

      const reload = React.useCallback(() => api(`state${lastSessionId ? `?session=${encodeURIComponent(lastSessionId)}` : ''}`).then(next => {
        setState(next)
        setModes(next.modes ?? [])
        setDirty(false)
      }).catch(error => setMessage(String(error.message ?? error))), [])

      React.useEffect(() => { void reload() }, [reload])

      if (!state) return h('div', { style: { padding: 16, color: tok.dim, fontSize: 13 } }, message || t.loading)

      const tools = state.tools ?? []
      const mode = modes[selected]
      const patch = (next) => {
        setModes(list => list.map((item, index) => index === selected ? { ...item, ...next } : item))
        setDirty(true)
        setMessage('')
      }
      const save = async () => {
        setMessage('')
        try {
          await api('save', { modes })
          setDirty(false)
          setMessage(t.saved)
          notifyChanged()
        } catch (error) { setMessage(String(error.message ?? error)) }
      }
      const add = () => {
        const id = `mode-${Date.now().toString(36)}`
        const next = [...modes, {
          id, name: '', persona: '',
          tools: { tiers: {}, default: 'resident' }, sections: { drop: [] },
          skills: { catalog: 'all', allow: [] }, model: { provider: '', model: '' },
        }]
        setModes(next)
        setSelected(next.length - 1)
        setDirty(true)
      }
      const duplicate = async () => {
        if (!mode) return
        setMessage('')
        try {
          // 有未保存的修改先落盘，复制的就是当前编辑的这一版。
          if (dirty) await api('save', { modes })
          const result = await api('duplicate', { id: mode.id })
          const next = result.modes ?? [...modes, result.mode]
          setModes(next)
          setSelected(Math.max(0, next.findIndex(item => item.id === result.mode?.id)))
          setDirty(false)
          setMessage(t.copyDone)
          notifyChanged()
        } catch (error) { setMessage(String(error.message ?? error)) }
      }
      const toggleDefault = async () => {
        if (!mode) return
        setMessage('')
        try {
          const next = state.defaultMode === mode.id ? '' : mode.id
          await api('default', { mode: next })
          setState(s => s ? { ...s, defaultMode: next } : s)
          setMessage(next ? t.defaultDone : t.unsetDefault)
          notifyChanged()
        } catch (error) { setMessage(String(error.message ?? error)) }
      }
      const audit = mode ? state.audit?.[mode.id] : null
      const staleText = (item) => {
        if (!item) return ''
        const parts = []
        if (item.tools?.length) parts.push(`${t.staleTools}: ${item.tools.join(', ')}`)
        if (item.sections?.length) parts.push(`${t.staleSections}: ${item.sections.join(', ')}`)
        if (item.contexts?.length) parts.push(`${t.staleContexts}: ${item.contexts.join(', ')}`)
        if (item.skills?.length) parts.push(`${t.staleSkills}: ${item.skills.join(', ')}`)
        if (item.messages?.length) parts.push(`${t.staleMessages}: ${item.messages.join(', ')}`)
        if (item.templates?.length) parts.push(`${t.staleTemplates}: ${item.templates.join(', ')}`)
        if (item.model) parts.push(`${t.staleModel}: ${item.model}`)
        if (item.zuiti) parts.push(`${t.staleZuiti}: ${item.zuiti}`)
        if (item.staleToolOverrides?.length) parts.push(`${t.staleToolOv}: ${item.staleToolOverrides.join(', ')}`)
        if (item.staleParamOverrides?.length) parts.push(`${t.staleParamOv}: ${item.staleParamOverrides.join(', ')}`)
        if (item.staleOutlineHints?.length) parts.push(`${t.staleOutlineHints}: ${item.staleOutlineHints.join(', ')}`)
        if (item.staleSectionOverrides?.length) parts.push(`${t.staleSecOv}: ${item.staleSectionOverrides.join(', ')}`)
        if (item.staleContextOverrides?.length) parts.push(`${t.staleCtxOv}: ${item.staleContextOverrides.join(', ')}`)
        if (item.staleMessageOverrides?.length) parts.push(`${t.staleMsgOv}: ${item.staleMessageOverrides.join(', ')}`)
        return parts.join('；')
      }
      const prune = async () => {
        if (!mode) return
        setMessage('')
        try {
          if (dirty) await api('save', { modes })
          await api(`prune${lastSessionId ? `?session=${encodeURIComponent(lastSessionId)}` : ''}`, { mode: mode.id })
          await reload()
          setMessage(t.pruneDone)
          notifyChanged()
        } catch (error) { setMessage(String(error.message ?? error)) }
      }
      const importPresets = async () => {
        setMessage('')
        try {
          const presets = await fetchPresets(lang)
          const existing = new Set(modes.map(m => m.id))
          const added = presets.filter(p => !existing.has(p.id))
          if (added.length === 0) return
          const next = [...modes, ...added]
          setModes(next)
          setSelected(modes.length)
          setDirty(true)
          setMessage(t.presetsDone)
        } catch (error) { setMessage(String(error.message ?? error)) }
      }
      const remove = () => {
        const next = modes.filter((_, index) => index !== selected)
        setModes(next)
        setSelected(Math.max(0, Math.min(selected, next.length - 1)))
        setDirty(true)
      }

      const sidebar = h('div', { style: { width: 168, flex: '0 0 auto', display: 'flex', flexDirection: 'column', gap: 6 } },
        h('div', { style: { fontWeight: 600, fontSize: 15, marginBottom: 4 } }, t.title),
        modes.map((item, index) => {
          const stat = summarizeMode(item, tools)
          return h('button', {
            key: item.id, type: 'button',
            onClick: () => { setSelected(index); setMessage('') },
            style: {
              textAlign: 'left', padding: '7px 10px', borderRadius: 8, cursor: 'pointer', font: 'inherit',
              border: `1px solid ${index === selected ? tok.accent : tok.border}`,
              background: index === selected ? tok.accentBg : 'transparent', color: tok.text,
            },
          },
          h('div', { style: { display: 'flex', alignItems: 'center', gap: 6 } },
            h('span', { style: { fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, displayName(item, lang)),
            item.id === state.defaultMode && h('span', {
              style: {
                fontSize: 10, padding: '1px 5px', borderRadius: 4, flexShrink: 0,
                border: `1px solid ${tok.accent}`, color: tok.accent,
              },
            }, t.defaultBadge),
            (state.audit?.[item.id]?.total ?? 0) > 0 && h('span', {
              title: staleText(state.audit?.[item.id]),
              style: { fontSize: 10, color: '#e5484d', flexShrink: 0 },
            }, `⚠ ${state.audit[item.id].total}`)),
          h('div', { style: { fontSize: 11, color: tok.dim } }, `${t.resident} ${stat.resident} · ${t.saved_pct} ${stat.savedPct}%`))
        }),
        h('button', {
          type: 'button', onClick: add,
          style: {
            marginTop: 4, padding: '7px 10px', borderRadius: 8, cursor: 'pointer', font: 'inherit',
            border: `1px dashed ${tok.border}`, background: 'transparent', color: tok.text,
          },
        }, `+ ${t.add}`),
        h('button', {
          type: 'button', onClick: importPresets,
          style: { ...pill(false), padding: '7px 10px' },
        }, `⚡ ${t.presets}`))

      const body = h('div', { style: { flex: 1, minWidth: 0, overflowY: 'auto', paddingRight: 4, display: 'flex', flexDirection: 'column', gap: 12 } },
        state.scoped === false && h('div', {
          style: {
            padding: '8px 10px', borderRadius: 8, fontSize: 12, lineHeight: 1.5,
            border: `1px solid ${tok.border}`, background: tok.bg2, color: tok.dim,
          },
        }, t.needSession),
        audit && audit.total > 0 && h('div', {
          style: {
            display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap',
            padding: '8px 10px', borderRadius: 8, fontSize: 12, lineHeight: 1.6,
            border: '1px solid #e5484d', background: tok.bg2, color: tok.text,
          },
        },
        h('span', { style: { flex: 1, minWidth: 0 } }, `⚠ ${t.staleTitle}：${staleText(audit)}`),
        h('button', {
          type: 'button', onClick: prune, disabled: state.scoped === false,
          title: state.scoped === false ? t.needSession : '',
          style: { ...pill(false), opacity: state.scoped === false ? .5 : 1 },
        }, t.prune)),
        !mode && h('div', { style: { color: tok.dim, paddingTop: 8 } }, t.pick),
        mode && h(Editor, {
          mode, patch, t, tools,
          sections: state.sections ?? [],
          messageKinds: state.messageKinds ?? [],
          models: state.models ?? [],
          skillsList: state.skills ?? [],
          autoDrop: state.autoDrop?.[mode.id] ?? [],
        }),
        (mode || dirty) && h('div', { style: { display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', paddingTop: 4 } },
          h('button', {
            type: 'button', onClick: save, disabled: !dirty,
            style: {
              padding: '7px 18px', borderRadius: 8, font: 'inherit', fontWeight: 500,
              border: `1px solid ${dirty ? tok.accent : tok.border}`,
              cursor: dirty ? 'pointer' : 'default',
              background: dirty ? tok.accentBg : 'transparent', color: dirty ? tok.text : tok.dim,
            },
          }, t.save),
          mode && h('button', { type: 'button', onClick: duplicate, style: pill(false) }, t.copy),
          mode && h('button', {
            type: 'button', onClick: toggleDefault, style: pill(state.defaultMode === mode.id),
          }, state.defaultMode === mode.id ? t.unsetDefault : t.setDefault),
          mode && h('button', { type: 'button', onClick: remove, style: pill(false) }, t.del),
          (message || (dirty ? t.dirty : '')) && h('span', { style: { fontSize: 12, color: tok.dim } }, message || t.dirty)))

      return h('div', {
        style: { display: 'flex', gap: 16, padding: 16, color: tok.text, fontSize: 13, flex: 1, minHeight: 0, overflow: 'hidden' },
      }, sidebar, body)
    }

    // 工具调用行：自己从参数里拼标签，不靠模型填 description（DSH 不校验 required）。
    function ModeToolRow(props) {
      const { toolName, block } = props
      const phase = props.phase || (block && block.phase) || (block && block.kind !== undefined ? 'result' : 'start')
      const call = (block && block.call) || block || {}
      const argsRaw = typeof call.argsRaw === 'string' ? call.argsRaw : ''
      let parsed = null
      try { parsed = argsRaw ? JSON.parse(argsRaw) : null } catch { parsed = null }

      let label = ''
      let detail = ''
      if (toolName === 'capability') {
        const action = parsed && typeof parsed.action === 'string' ? parsed.action : ''
        const strList = (value) => Array.isArray(value)
          ? value.filter(item => typeof item === 'string' && item !== '')
          : (typeof value === 'string' && value !== '' ? [value] : [])
        const inner = parsed && parsed.args && typeof parsed.args === 'object' ? parsed.args : {}
        const callItems = Array.isArray(parsed && parsed.calls)
          ? parsed.calls
            .filter(item => item && typeof item.name === 'string' && item.name !== '')
            .map(item => ({ name: item.name, args: item.args && typeof item.args === 'object' ? item.args : {} }))
          : strList(parsed && parsed.name).map(name => ({ name, args: inner }))
        const names = action === 'describe'
          ? strList((parsed && parsed.names) || (parsed && parsed.name))
          : callItems.map(item => item.name)
        const tr = STR[useLang()]
      const joined = names.length > 0 ? names.join(tr.listJoin) : '?'
        const innerDesc = callItems.length === 1 && typeof callItems[0].args.description === 'string'
          ? callItems[0].args.description.trim()
          : ''
        const desc = (parsed && typeof parsed.description === 'string' && parsed.description.trim()) || innerDesc
        if (action === 'list') label = tr.cardList
        else if (action === 'describe') label = fmt(tr.cardDescribe, { names: joined })
        else if (action === 'call') label = `${fmt(tr.cardCall, { names: joined })}${desc ? ` · ${desc}` : ''}`
        else label = desc || (phase === 'preparing' ? tr.statePreparing : 'capability')
        if (action === 'call' && !desc) {
          try { detail = JSON.stringify(Array.isArray(parsed && parsed.calls) ? parsed.calls : inner).slice(0, 200) } catch { detail = '' }
        }
      } else if (toolName === 'switch_mode') {
        const mode = parsed && typeof parsed.mode === 'string' ? parsed.mode : ''
        label = mode ? fmt(STR[useLang()].cardSwitch, { mode }) : STR[useLang()].cardQuery
      }

      const settled = phase === 'result'
      const output = settled && block && Array.isArray(block.content)
        ? block.content.filter(part => part && part.type === 'text').map(part => part.text).join('\n')
        : ''
      const failed = settled && Boolean(block && (block.isError || block.error))
      const tr2 = STR[useLang()]
      const stateText = phase === 'preparing' ? '…' : phase === 'start' ? tr2.stateRunning : failed ? tr2.stateFailed : tr2.stateDone

      return h('div', {
        style: {
          padding: '6px 10px', borderRadius: 8, border: `1px solid ${tok.border}`,
          background: tok.bg, fontSize: 12, lineHeight: 1.6,
        },
      },
      h('div', { style: { display: 'flex', alignItems: 'center', gap: 8 } },
        h('span', { style: { fontFamily: 'ui-monospace, monospace', color: tok.dim, flexShrink: 0 } }, toolName),
        h('span', {
          style: {
            fontWeight: 500, flex: 1, minWidth: 0, overflow: 'hidden',
            textOverflow: 'ellipsis', whiteSpace: 'nowrap',
          },
        }, label),
        h('span', { style: { flexShrink: 0, fontSize: 11, color: failed ? '#e5484d' : tok.mute } }, stateText)),
      detail && h('div', {
        style: {
          marginTop: 4, color: tok.dim, fontFamily: 'ui-monospace, monospace', fontSize: 11,
          overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
        },
      }, detail),
      output && h('pre', {
        style: {
          margin: '6px 0 0', padding: 8, borderRadius: 6, background: tok.bg2, color: tok.dim,
          fontFamily: 'ui-monospace, monospace', fontSize: 11, lineHeight: 1.5,
          whiteSpace: 'pre-wrap', wordBreak: 'break-word', maxHeight: 180, overflow: 'auto',
        },
      }, output))
    }

    // 从外部（命令模板展开 / 嘴替）填入草稿：不自动发送。
    // 仅当当前草稿非空（结果返回前用户又输入了新内容）时弹确认：覆盖 / 放弃 / 复制。
    function getInputFor(sessionId) {
      try {
        const ctx = clientCtx
        const actx = ctx?.sessions?.scope?.(sessionId)
        return actx ? ctx.conversation?.input?.for?.(actx) : null
      } catch { return null }
    }

    function readDraft(input) {
      try { return input?.state?.getSnapshot?.()?.draft ?? '' } catch { return '' }
    }

    function doFillDraft(input, text, prevDraft, toastText) {
      input.setDraft(text)
      input.focus?.()
      const t = STR[useLang()]
      showToast({
        text: toastText || t.tplDraftInserted,
        undoLabel: t.zuitiUndo,
        undo: () => { input.setDraft(prevDraft); input.focus?.() },
      })
    }

    async function copyText(text) {
      try { await navigator.clipboard.writeText(text); return true } catch { return false }
    }

    function fillDraftFromExternal(sessionId, text, toastText) {
      const input = getInputFor(sessionId)
      if (!input?.setDraft) return
      const prevDraft = readDraft(input)
      const t = STR[useLang()]
      if (prevDraft.trim() !== '') {
        showConfirm({
          title: t.tplConflictTitle,
          body: t.tplConflictBody,
          preview: text,
          buttons: [
            { label: t.tplOverwrite, primary: true, onClick: () => doFillDraft(input, text, prevDraft, toastText) },
            { label: t.tplDiscard },
            { label: t.tplCopyResult, onClick: async () => { await copyText(text) } },
          ],
        })
        return
      }
      doFillDraft(input, text, prevDraft, toastText)
    }

    // 嘴替结果只填草稿：草稿未被改过时直接替换并给撤销；生成期间改过才弹确认（覆盖/放弃/复制）。
    function fillZuitiResult(sessionId, text, requestDraft) {
      const input = getInputFor(sessionId)
      if (!input?.setDraft) return false
      const currentDraft = readDraft(input)
      const t = STR[useLang()]
      if (currentDraft === requestDraft) {
        doFillDraft(input, text, requestDraft, t.zuitiDraftFilled)
        return true
      }
      showConfirm({
        title: t.zuitiConflictTitle,
        body: t.zuitiConflictBody,
        preview: text,
        buttons: [
          { label: t.zuitiOverwrite, primary: true, onClick: () => doFillDraft(input, text, currentDraft, t.zuitiDraftFilled) },
          { label: t.zuitiDiscard },
          { label: t.zuitiCopyResult, onClick: async () => { await copyText(text) } },
        ],
      })
      return false
    }

    function modelDisplayLabel(info, modelOverride) {
      const models = info?.models ?? []
      const fmtOne = (provider, modelId) => {
        const hit = models.find(m => m.provider === provider && m.model === modelId)
        return hit ? `${hit.providerName || hit.provider}/${hit.name || hit.model}` : `${provider}/${modelId}`
      }
      if (modelOverride) {
        const at = modelOverride.indexOf('/')
        const p = at > 0 ? modelOverride.slice(0, at) : ''
        const m = at > 0 ? modelOverride.slice(at + 1) : modelOverride
        return fmtOne(p, m)
      }
      if (info?.model?.provider && info?.model?.model) return fmtOne(info.model.provider, info.model.model)
      return '—'
    }

    // 输入框左侧「🗣 嘴替」胶囊 + 弹层（order 25，紧挨马甲胶囊右侧）。
    function ZuitiChip(props) {
      const lang = useLang()
      const t = STR[lang]
      const session = props.sessionId
      const [info, setInfo] = React.useState(null)
      const [open, setOpen] = React.useState(false)
      const [selectedPromptId, setSelectedPromptId] = React.useState('')
      const [modelOverride, setModelOverride] = React.useState('')
      const [moreOpen, setMoreOpen] = React.useState(false)
      const [gen, setGen] = React.useState({ status: 'idle', error: '' })
      const [draftRev, setDraftRev] = React.useState(0)
      const anchorRef = React.useRef(null)
      const genBtnRef = React.useRef(null)
      const cancelBtnRef = React.useRef(null)
      const abortRef = React.useRef(null)
      const requestRef = React.useRef(null)
      const sessionRef = React.useRef(session)
      sessionRef.current = session

      const load = React.useCallback(() => {
        if (!session) return Promise.resolve()
        return api(`zuiti?session=${encodeURIComponent(session)}`)
          .then(data => setInfo(data))
          .catch(() => {})
      }, [session])

      React.useEffect(() => { void load() }, [load])
      React.useEffect(() => {
        if (session) lastSessionId = session
        setSelectedPromptId('')
        setModelOverride('')
        setOpen(false)
        setGen({ status: 'idle', error: '' })
      }, [session])
      React.useEffect(() => () => {
        try { abortRef.current?.abort() } catch { /* ignore */ }
      }, [session])
      React.useEffect(() => {
        const onChange = () => { void load() }
        window.addEventListener(CHANGE_EVENT, onChange)
        return () => window.removeEventListener(CHANGE_EVENT, onChange)
      }, [load])
      React.useEffect(() => {
        setSelectedPromptId(info?.promptId || '')
      }, [info?.promptId, info?.active, session])
      React.useEffect(() => {
        if (info?.enabled === false) setOpen(false)
      }, [info?.enabled])
      React.useEffect(() => {
        if (!open) return undefined
        const input = getInputFor(session)
        const unsub = input?.state?.subscribe?.(() => setDraftRev(n => n + 1))
        return typeof unsub === 'function' ? unsub : undefined
      }, [open, session])
      // 打开浮层即聚焦主按钮「生成」（生成中聚焦取消按钮）
      React.useEffect(() => {
        if (!open) return undefined
        const timer = setTimeout(() => {
          const target = gen.state === 'running' ? cancelBtnRef.current : genBtnRef.current
          target?.focus?.()
        }, 0)
        return () => clearTimeout(timer)
      }, [open])

      if (!session) return null
      const enabled = info?.enabled !== false
      const running = gen.status === 'running'
      const effectivePromptId = selectedPromptId || info?.promptId || ''
      const promptList = info?.prompts ?? []
      const currentPrompt = promptList.find(p => p.id === effectivePromptId) || promptList[0]
      const promptName = currentPrompt?.name || info?.promptName || ''
      const curDraft = readDraft(getInputFor(session))
      const hasContent = Boolean(info?.hasContext) || curDraft.trim() !== ''
      const canGenerate = enabled && Boolean(info) && info?.llmSupported !== false && hasContent && !running

      const cancelGenerate = () => {
        try { abortRef.current?.abort() } catch { /* ignore */ }
        const rid = requestRef.current?.requestId
        if (rid) api('zuiti-cancel', { requestId: rid }).catch(() => {})
        setGen({ status: 'idle', error: '' })
      }

      const startGenerate = async () => {
        if (!enabled) {
          showToast({ text: t.zuitiOffHint })
          return
        }
        const input = getInputFor(session)
        const requestDraft = readDraft(input)
        if (!info?.hasContext && requestDraft.trim() === '') {
          setGen({ status: 'error', error: t.zuitiEmptyHint })
          return
        }
        try { abortRef.current?.abort() } catch { /* ignore */ }
        const controller = new AbortController()
        abortRef.current = controller
        const requestId = `zt-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
        requestRef.current = { requestId, requestDraft, sessionId: session }
        setGen({ status: 'running', error: '' })

        let model
        const ov = modelOverride
        if (ov) {
          const at = ov.indexOf('/')
          if (at > 0) model = { provider: ov.slice(0, at), model: ov.slice(at + 1) }
        }

        try {
          const response = await fetch(`${API}/zuiti-generate`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ session, promptId: effectivePromptId || undefined, model, draft: requestDraft, requestId }),
            signal: controller.signal,
          })
          const data = await response.json().catch(() => ({}))
          if (!response.ok || data.ok === false) {
            const err = new Error(data.error || `HTTP ${response.status}`)
            err.aborted = Boolean(data.aborted)
            throw err
          }
          if (controller.signal.aborted || sessionRef.current !== session) return
          setGen({ status: 'idle', error: '' })
          setOpen(false)
          fillZuitiResult(session, data.text || '', requestDraft)
        } catch (error) {
          if (controller.signal.aborted || error?.aborted || error?.name === 'AbortError') {
            if (sessionRef.current === session) setGen({ status: 'idle', error: '' })
            return
          }
          if (sessionRef.current !== session) return
          setGen({ status: 'error', error: String(error?.message ?? error) })
          setOpen(true)
        }
      }

      const chipBase = {
        display: 'inline-flex', alignItems: 'center', gap: 5, height: 28, padding: '0 10px',
        borderRadius: 999, cursor: enabled ? 'pointer' : 'not-allowed', font: 'inherit', fontSize: 12,
        whiteSpace: 'nowrap', flexShrink: 0, color: tok.text,
        border: `1px solid ${running ? tok.accent : tok.border}`,
        background: 'transparent', opacity: enabled ? 1 : .45,
      }
      const badgeStyle = { fontSize: 10, padding: '1px 5px', borderRadius: 4, border: `1px solid ${tok.border}`, color: tok.dim, flexShrink: 0 }

      const popoverBody = h('div', { style: { display: 'flex', flexDirection: 'column', gap: 8, padding: 6 } },
        gen.status === 'error' && gen.error && h('div', {
          style: {
            padding: '8px 10px', borderRadius: 8, border: '1px solid #e5484d',
            color: '#e5484d', fontSize: 12, lineHeight: 1.5, display: 'flex', flexDirection: 'column', gap: 6,
          },
        },
        h('div', { style: { overflowWrap: 'anywhere' } }, `⚠ ${gen.error}`),
        h('div', { style: { display: 'flex', gap: 8 } },
          h('button', { type: 'button', onClick: () => startGenerate(), style: pill(true, true) }, t.zuitiRetry))),
        running && h('div', {
          style: {
            padding: '6px 8px', borderRadius: 8, border: `1px solid ${tok.border}`,
            fontSize: 12, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8,
          },
        },
        h('span', null, t.zuitiRunning),
        h('button', { ref: cancelBtnRef, type: 'button', onClick: cancelGenerate, style: pill(false, true) }, t.zuitiCancel)),
        h('button', {
          ref: genBtnRef, type: 'button',
          disabled: !canGenerate,
          onClick: () => startGenerate(),
          title: !hasContent ? t.zuitiEmptyHint : (!enabled ? t.zuitiOffHint : undefined),
          style: { ...pill(true), width: '100%', padding: '8px 12px', fontSize: 13, opacity: canGenerate ? 1 : .5 },
        }, running ? t.zuitiRunning : t.zuitiGenerate),
        !enabled && h('div', { style: { fontSize: 11, color: tok.dim } }, t.zuitiOffHint),
        enabled && !hasContent && h('div', { style: { fontSize: 11, color: tok.dim } }, t.zuitiEmptyHint),
        info?.llmSupported === false && h('div', { style: { fontSize: 11, color: '#e5484d' } }, t.zuitiLlmMissing),
        h('div', { style: { fontSize: 11, color: tok.dim, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } },
          `${promptName || '—'} · ${modelDisplayLabel(info, modelOverride)}`),
        h('div', { style: { display: 'flex', flexDirection: 'column', gap: 2, maxHeight: '26vh', overflowY: 'auto' } },
          promptList.map(p => {
            const checked = (currentPrompt?.id ?? effectivePromptId) === p.id
            return h('label', {
              key: p.id,
              style: {
                display: 'flex', alignItems: 'center', gap: 7, padding: '5px 6px',
                borderRadius: 8, cursor: 'pointer', fontSize: 12,
                background: checked ? tok.accentBg : 'transparent',
              },
            },
            h('input', {
              type: 'radio', name: `zuiti-prompt-${session}`, checked,
              onChange: () => setSelectedPromptId(p.id),
            }),
            h('span', { style: { flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, p.name),
            p.builtin && h('span', { style: badgeStyle }, t.zuitiBuiltin))
          })),
        h('button', {
          type: 'button', onClick: () => setMoreOpen(v => !v),
          style: {
            background: 'transparent', border: 'none', color: tok.dim, cursor: 'pointer',
            font: 'inherit', fontSize: 11, textAlign: 'left', padding: '4px 6px',
          },
        }, `${t.zuitiMore} ${moreOpen ? '▴' : '▾'}`),
        moreOpen && h('div', { style: { display: 'flex', flexDirection: 'column', gap: 6, padding: '0 6px 2px' } },
          h('div', { style: { fontSize: 11, color: tok.dim } }, t.zuitiModelLabel),
          h('select', {
            value: modelOverride,
            onChange: e => setModelOverride(e.target.value),
            style: inputStyle(),
          },
          h('option', { value: '' }, `${t.zuitiModelFollow}（${modelDisplayLabel(info, '')}）`),
          (info?.models ?? []).map(m => h('option', { key: `${m.provider}/${m.model}`, value: `${m.provider}/${m.model}` },
            `${m.providerName || m.provider} / ${m.name || m.model}`)),
          modelOverride && !(info?.models ?? []).some(m => `${m.provider}/${m.model}` === modelOverride)
            && h('option', { value: modelOverride }, modelOverride)),
          h('div', { style: { display: 'flex', justifyContent: 'flex-end' } },
            h('button', {
              type: 'button',
              onClick: () => { setOpen(false); openEditorModal('zuiti') },
              style: pill(false, true),
            }, t.zuitiOpenPanel))))

      return h('div', { ref: anchorRef, style: { display: 'inline-flex', alignItems: 'center' } },
        running
          ? h('div', { style: { ...chipBase, gap: 0, padding: 0, cursor: 'default', opacity: 1 } },
            h('button', {
              type: 'button', onClick: () => setOpen(v => !v),
              title: t.zuitiLabel,
              style: {
                background: 'transparent', border: 'none', color: tok.text, font: 'inherit', fontSize: 12,
                height: 26, padding: '0 4px 0 10px', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 4,
              },
            }, h('span', { style: { fontSize: 13, lineHeight: 1 } }, '🗣'), h('span', null, t.zuitiRunning)),
            h('button', {
              type: 'button', onClick: (e) => { e.stopPropagation(); cancelGenerate() },
              title: t.zuitiCancel,
              style: {
                background: 'transparent', border: 'none', color: tok.text, font: 'inherit', fontSize: 12,
                width: 26, height: 26, cursor: 'pointer', borderLeft: `1px solid ${tok.border}`,
              },
            }, '✕'))
          : h('button', {
            type: 'button', onClick: () => {
              if (!enabled) { showToast({ text: t.zuitiOffHint }); return }
              setOpen(v => !v)
            },
            title: enabled ? t.zuitiLabel : t.zuitiOffHint,
            'aria-disabled': !enabled,
            style: chipBase,
          },
          h('span', { style: { fontSize: 13, lineHeight: 1 } }, '🗣'),
          h('span', null, t.zuitiLabel),
          h('span', { style: { opacity: .55, fontSize: 10 } }, open ? '▴' : '▾')),
        open && h(PopoverPortal, { anchorRef, onClose: () => setOpen(false) }, popoverBody))
    }

    // 马甲表单里的嘴替默认值与开关。
    function ZuitiModeField({ mode, patch, t }) {
      const [prompts, setPrompts] = React.useState([])
      const [defaultPromptId, setDefaultPromptId] = React.useState('zt-classic')
      React.useEffect(() => {
        api('zuiti').then(res => {
          setPrompts(res.prompts ?? [])
          setDefaultPromptId(res.defaultPromptId || 'zt-classic')
        }).catch(() => {})
      }, [])
      const z = mode.zuiti ?? {}
      const enabled = z.enabled !== false
      const pid = z.promptId ?? ''
      const stale = pid !== '' && prompts.length > 0 && !prompts.some(p => p.id === pid)
      const defPrompt = prompts.find(p => p.id === defaultPromptId)
      return h(Field, { label: t.zuitiLabel }, h('div', { style: { display: 'flex', flexDirection: 'column', gap: 8 } },
        h('div', { style: { color: tok.dim, fontSize: 12, lineHeight: 1.5 } }, t.zuitiHint),
        h('label', { style: { display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, cursor: 'pointer' } },
          h('input', {
            type: 'checkbox', checked: enabled,
            onChange: e => {
              const next = { enabled: e.target.checked }
              if (z.promptId !== undefined) next.promptId = z.promptId
              patch({ zuiti: next })
            },
          }),
          t.zuitiEnableLabel),
        h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' } },
          h('span', { style: { fontSize: 12, color: tok.dim } }, t.zuitiDefaultGroupLabel),
          h('select', {
            value: pid,
            onChange: e => {
              const next = { enabled }
              if (e.target.value) next.promptId = e.target.value
              patch({ zuiti: next })
            },
            style: { ...inputStyle(), flex: 1, minWidth: 180 },
          },
          h('option', { value: '' }, `${t.zuitiGlobalDefaultOption}（${defPrompt?.name || defaultPromptId}）`),
          prompts.map(p => h('option', { key: p.id, value: p.id }, p.name)))),
        stale && h('div', { style: { fontSize: 11, color: '#e5484d' } }, `⚠ ${t.zuitiStalePromptHint}`)))
    }

    // 嘴替提示词库管理页签：内置 zt-classic 标内置、可复制不可删；可新建/改名/编辑/删除/设全局默认。
    function ZuitiPromptsPanel() {
      const lang = useLang()
      const t = STR[lang]
      const [lib, setLib] = React.useState(null)
      const [selectedId, setSelectedId] = React.useState('')
      const [dirty, setDirty] = React.useState(false)
      const [busy, setBusy] = React.useState(false)
      const [msg, setMsg] = React.useState('')
      const [err, setErr] = React.useState('')

      const applyResult = React.useCallback((res, keepSelected) => {
        const next = {
          prompts: (res.prompts ?? []).map(p => ({ id: p.id, name: p.name, text: p.text, builtin: Boolean(p.builtin || p.id === 'zt-classic') })),
          defaultPromptId: res.defaultPromptId || 'zt-classic',
        }
        setLib(next)
        setSelectedId(prev => {
          const want = keepSelected || prev
          return next.prompts.some(p => p.id === want) ? want : (next.prompts[0]?.id || '')
        })
        setDirty(false)
      }, [])

      const load = React.useCallback(async () => {
        setBusy(true)
        setErr('')
        try {
          const res = await api('zuiti')
          applyResult(res)
        } catch (error) {
          setErr(String(error?.message ?? error))
        } finally { setBusy(false) }
      }, [applyResult])
      React.useEffect(() => { void load() }, [load])

      if (!lib) return h('div', { style: { padding: 16, color: tok.dim, fontSize: 13 } }, err || t.loading)

      const sel = lib.prompts.find(p => p.id === selectedId) || lib.prompts[0]
      const newId = () => `p-${Math.random().toString(36).slice(2, 10)}`

      const mutateSel = (patchObj) => {
        if (!sel) return
        setLib(l => ({ ...l, prompts: l.prompts.map(p => p.id === sel.id ? { ...p, ...patchObj } : p) }))
        setDirty(true)
        setMsg('')
      }
      const addNew = () => {
        const item = { id: newId(), name: `${t.zuitiNewPrompt}`, text: '你是用户的嘴替。结合完整上下文，以用户身份直接回复 AI。', builtin: false }
        setLib(l => ({ ...l, prompts: [...l.prompts, item] }))
        setSelectedId(item.id)
        setDirty(true)
        setMsg('')
        setErr('')
      }
      const duplicate = () => {
        if (!sel) return
        const item = { id: newId(), name: `${sel.name} · ${t.zuitiCopySuffix}`, text: sel.text, builtin: false }
        setLib(l => {
          const at = l.prompts.findIndex(p => p.id === sel.id)
          const next = [...l.prompts]
          next.splice(at + 1, 0, item)
          return { ...l, prompts: next }
        })
        setSelectedId(item.id)
        setDirty(true)
        setMsg('')
        setErr('')
      }
      const saveLib = async (override) => {
        setBusy(true)
        setErr('')
        try {
          const target = override || lib
          const res = await api('zuiti-save', {
            prompts: target.prompts.map(({ id, name, text }) => ({ id, name, text })),
            defaultPromptId: target.defaultPromptId,
          })
          applyResult(res, sel?.id)
          setMsg(t.zuitiLibSaved)
          notifyChanged()
        } catch (error) {
          setErr(String(error?.message ?? error))
        } finally { setBusy(false) }
      }
      const setDefault = async () => {
        if (!sel) return
        await saveLib({ ...lib, defaultPromptId: sel.id })
      }
      const removeSel = () => {
        if (!sel || sel.builtin) return
        showConfirm({
          title: t.zuitiDeletePrompt,
          body: sel.name,
          buttons: [
            { label: t.zuitiDeletePrompt, primary: true, onClick: async () => {
              setBusy(true)
              setErr('')
              try {
                const nextPrompts = lib.prompts.filter(p => p.id !== sel.id)
                const nextDefault = lib.defaultPromptId === sel.id ? 'zt-classic' : lib.defaultPromptId
                const res = await api('zuiti-save', {
                  prompts: nextPrompts.map(({ id, name, text }) => ({ id, name, text })),
                  defaultPromptId: nextDefault,
                })
                applyResult(res, '')
                setMsg(t.zuitiDeletedPrompt)
                notifyChanged()
              } catch (error) { setErr(String(error?.message ?? error)) } finally { setBusy(false) }
            } },
            { label: t.zuitiDiscard },
          ],
        })
      }

      const badge = { fontSize: 10, padding: '1px 5px', borderRadius: 4, border: `1px solid ${tok.border}`, color: tok.dim, flexShrink: 0 }
      return h('div', { style: { display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 } },
        h('div', { style: { display: 'flex', flex: 1, minHeight: 0, padding: 16, gap: 16 } },
          h('div', { style: { width: 250, flexShrink: 0, display: 'flex', flexDirection: 'column', gap: 6, overflowY: 'auto' } },
            h('button', { type: 'button', onClick: addNew, style: { ...pill(true, true), marginBottom: 4 } }, `+ ${t.zuitiNewPrompt}`),
            lib.prompts.map(p => h('button', {
              key: p.id, type: 'button', onClick: () => { setSelectedId(p.id); setMsg(''); setErr('') },
              style: {
                textAlign: 'left', padding: '8px 10px', borderRadius: 8, cursor: 'pointer', font: 'inherit',
                border: `1px solid ${sel?.id === p.id ? tok.accent : tok.border}`,
                background: sel?.id === p.id ? tok.accentBg : 'transparent', color: tok.text,
              },
            },
            h('div', { style: { display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' } },
              h('span', { style: { fontWeight: 500, flex: 1, minWidth: 0 } }, p.name || p.id),
              p.builtin && h('span', { style: badge }, t.zuitiBuiltin),
              lib.defaultPromptId === p.id && h('span', { style: badge }, t.zuitiDefaultBadge))))),
          h('div', { style: { flex: 1, minWidth: 0, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 10 } },
            err && h('div', { style: { fontSize: 12, color: '#e5484d', lineHeight: 1.5 } }, `⚠ ${err}`),
            msg && h('div', { style: { fontSize: 12, color: tok.accent } }, msg),
            dirty && h('div', { style: { fontSize: 11, color: tok.dim } }, t.zuitiDirtyHint),
            sel && h(React.Fragment, null,
              sel.builtin && h('div', {
                style: { padding: '8px 10px', borderRadius: 8, border: `1px solid ${tok.border}`, background: tok.bg2, fontSize: 12, color: tok.dim },
              }, t.zuitiBuiltinHint),
              h(Field, { label: t.zuitiPromptName }, h('input', {
                value: sel.name, placeholder: t.zuitiPromptName,
                onChange: e => mutateSel({ name: e.target.value }),
                style: inputStyle(),
              })),
              h(Field, { label: t.zuitiPromptText }, h('textarea', {
                rows: 14, value: sel.text, placeholder: t.zuitiPromptText,
                onChange: e => mutateSel({ text: e.target.value }),
                style: { ...inputStyle(), resize: 'vertical', fontFamily: 'ui-monospace, monospace', fontSize: 12 },
              })),
              h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' } },
                h('button', { type: 'button', disabled: busy || !dirty, onClick: () => saveLib(), style: { ...pill(dirty), opacity: dirty ? 1 : .6 } }, t.zuitiSaveLib),
                h('button', { type: 'button', disabled: busy, onClick: setDefault, style: pill(false, true) }, t.zuitiSetDefault),
                h('button', { type: 'button', disabled: busy, onClick: duplicate, style: pill(false, true) }, t.zuitiDuplicate),
                !sel.builtin && h('button', { type: 'button', disabled: busy, onClick: removeSel, style: pill(false, true) }, t.zuitiDeletePrompt))))))
    }

    // 马甲表单内「命令模板」范围与白名单：冲突置灰不可选，失效项标红点击移除。
    function TemplatesAllowField({ mode, patch, t }) {
      const [list, setList] = React.useState([])
      const scope = mode.templates?.scope ?? 'all'
      const allow = mode.templates?.allow ?? []

      const load = React.useCallback(() => {
        const q = lastSessionId ? `?session=${encodeURIComponent(lastSessionId)}` : ''
        api(`templates${q}`).then(res => setList(res.templates ?? [])).catch(() => {})
      }, [])
      React.useEffect(() => { load() }, [load])

      const known = new Set(list.map(item => item.name))
      const stale = allow.filter(name => !known.has(name))
      const toggle = (name) => {
        const next = new Set(allow)
        if (next.has(name)) next.delete(name); else next.add(name)
        patch({ templates: { ...(mode.templates ?? {}), scope: 'allow', allow: [...next] } })
      }

      return h(Field, { label: t.tplLabel }, h('div', { style: { display: 'flex', flexDirection: 'column', gap: 8 } },
        h('div', { style: { color: tok.dim, fontSize: 12, lineHeight: 1.5 } }, t.tplHint),
        h('div', { style: { display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' } },
          ['all', 'allow', 'off'].map(sc => h('button', {
            key: sc, type: 'button',
            onClick: () => patch({ templates: { ...(mode.templates ?? {}), scope: sc } }),
            style: pill(scope === sc),
          }, t[sc === 'all' ? 'tplAll' : sc === 'allow' ? 'tplAllow' : 'tplOff']))),
        scope === 'allow' && h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' } },
          list.length === 0 && stale.length === 0 && h('span', { style: { fontSize: 12, color: tok.dim } }, t.emptyText),
          list.map(tpl => {
            const active = allow.includes(tpl.name)
            return h('button', {
              key: tpl.name, type: 'button', disabled: Boolean(tpl.conflict),
              title: tpl.conflict ? t.tplConflict : (tpl.description || tpl.name),
              onClick: () => toggle(tpl.name),
              style: { ...pill(active, true), opacity: tpl.conflict ? .45 : 1 },
            }, `/${tpl.name}`)
          }),
          stale.map(name => h('button', {
            key: `stale-${name}`, type: 'button',
            title: t.tplStaleItem,
            onClick: () => {
              const next = allow.filter(x => x !== name)
              patch({ templates: { ...(mode.templates ?? {}), scope: 'allow', allow: next } })
            },
            style: { ...pill(false, true), color: '#e5484d', borderColor: '#e5484d' },
          }, `/${name} ✕`))),
        scope === 'allow' && stale.length > 0 && h('div', { style: { fontSize: 11, color: '#e5484d' } }, `⚠ ${t.staleTitle}: ${stale.map(n => '/' + n).join(', ')}`)))
    }

    // 命令模板管理页签：列所有来源模板，全局模板支持新建/编辑/删除并即时重注册，项目/Pi模板只读并可复制到全局。
    function TemplatesPanel() {
      const lang = useLang()
      const t = STR[lang]
      const [list, setList] = React.useState([])
      const [supported, setSupported] = React.useState(true)
      const [selected, setSelected] = React.useState('')
      const [creating, setCreating] = React.useState(false)
      const [draft, setDraft] = React.useState({ name: '', description: '', argumentHint: '', body: '' })
      const [busy, setBusy] = React.useState(false)
      const [msg, setMsg] = React.useState('')

      const load = React.useCallback(async (pickName) => {
        setBusy(true)
        try {
          const q = lastSessionId ? `?session=${encodeURIComponent(lastSessionId)}` : ''
          const res = await api(`templates${q}`)
          const next = res.templates ?? []
          setSupported(res.commandsSupported !== false)
          setList(next)
          const target = pickName
            ? next.find(item => item.name === pickName)
            : (next.find(item => item.name === selected) ?? next[0])
          if (target) {
            setCreating(false)
            setSelected(target.name)
            setDraft({ name: target.name, description: target.description || '', argumentHint: target.argumentHint || '', body: target.body || '' })
          } else {
            setSelected('')
          }
        } catch (error) {
          setMsg(String(error?.message ?? error))
        } finally { setBusy(false) }
      }, [selected])

      React.useEffect(() => { void load() }, [])

      const current = creating ? null : list.find(item => item.name === selected)
      const isGlobal = creating || current?.source === 'global'
      const srcLabel = (src) => src === 'project' ? t.tplSrcProject : src === 'global' ? t.tplSrcGlobal : t.tplSrcExtra

      const startNew = () => {
        setCreating(true)
        setSelected('')
        setMsg('')
        setDraft({ name: '', description: '', argumentHint: '', body: '' })
      }
      const pick = (item) => {
        setCreating(false)
        setSelected(item.name)
        setMsg('')
        setDraft({ name: item.name, description: item.description || '', argumentHint: item.argumentHint || '', body: item.body || '' })
      }
      const doSave = async (payload) => {
        setBusy(true)
        setMsg('')
        try {
          await api(`template-save${lastSessionId ? `?session=${encodeURIComponent(lastSessionId)}` : ''}`, payload)
          await load(payload.name.trim())
          setMsg(t.tplSaved)
          notifyChanged()
        } catch (error) {
          setMsg(String(error?.message ?? error))
        } finally { setBusy(false) }
      }
      const save = () => doSave(draft)
      const remove = () => {
        if (!current) return
        showConfirm({
          title: t.tplDel,
          body: `/${current.name}`,
          buttons: [
            { label: t.tplDel, primary: true, onClick: async () => {
              setBusy(true)
              try {
                await api(`template-delete${lastSessionId ? `?session=${encodeURIComponent(lastSessionId)}` : ''}`, { name: current.name })
                setSelected('')
                await load()
                setMsg(t.tplDeleted)
                notifyChanged()
              } catch (error) { setMsg(String(error?.message ?? error)) } finally { setBusy(false) }
            } },
            { label: t.tplDiscard },
          ],
        })
      }
      const reloadDisk = async () => {
        setBusy(true)
        setMsg('')
        try {
          const q = lastSessionId ? `?session=${encodeURIComponent(lastSessionId)}` : ''
          const res = await api(`templates-reload${q}`, {})
          setList(res.templates ?? [])
          setMsg(t.tplNotSavedReload)
          await load(draft.name)
          notifyChanged()
        } catch (error) {
          setMsg(String(error?.message ?? error))
        } finally { setBusy(false) }
      }
      const copyToGlobal = async () => {
        if (!current) return
        const alreadyGlobal = list.some(item => item.name === current.name && item.source === 'global')
        const doCopy = () => doSave({ name: current.name, description: current.description || '', argumentHint: current.argumentHint || '', body: current.body || '' })
        if (alreadyGlobal) {
          showConfirm({
            title: t.tplCopyGlobal,
            body: `/${current.name}`,
            buttons: [
              { label: t.tplCopyGlobal, primary: true, onClick: doCopy },
              { label: t.tplDiscard },
            ],
          })
        } else {
          await doCopy()
        }
      }

      return h('div', { style: { display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 } },
        !supported && h('div', { style: { margin: '8px 16px 0', padding: '8px 10px', borderRadius: 8, border: '1px solid #e5484d', fontSize: 12, color: '#e5484d' } }, t.tplCmdUnsupported),
        h('div', { style: { display: 'flex', flex: 1, minHeight: 0, padding: 16, gap: 16 } },
        h('div', { style: { width: 250, flexShrink: 0, display: 'flex', flexDirection: 'column', gap: 6, overflowY: 'auto' } },
          h('div', { style: { display: 'flex', gap: 6, marginBottom: 4 } },
            h('button', { type: 'button', onClick: startNew, style: { ...pill(true, true), flex: 1 } }, `+ ${t.tplNew}`),
            h('button', { type: 'button', onClick: reloadDisk, disabled: busy, style: pill(false, true) }, t.tplReload)),
          list.length === 0 && h('div', { style: { fontSize: 12, color: tok.dim, lineHeight: 1.5, padding: 8 } }, t.tplEmpty),
          list.map(item => h('button', {
            key: item.name, type: 'button', onClick: () => pick(item),
            style: {
              textAlign: 'left', padding: '7px 10px', borderRadius: 8, cursor: 'pointer', font: 'inherit',
              border: `1px solid ${!creating && item.name === selected ? tok.accent : tok.border}`,
              background: !creating && item.name === selected ? tok.accentBg : 'transparent', color: tok.text,
            },
          },
          h('div', { style: { display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' } },
            h('span', { style: { fontFamily: 'ui-monospace, monospace', fontWeight: 500 } }, `/${item.name}`),
            h('span', { style: { fontSize: 10, padding: '1px 5px', borderRadius: 4, border: `1px solid ${tok.border}`, color: tok.dim } }, srcLabel(item.source)),
            item.conflict && h('span', { title: t.tplConflict, style: { fontSize: 10, color: '#e5484d' } }, '⚠')),
          h('div', { style: { fontSize: 11, color: tok.dim, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', marginTop: 2 } },
            item.conflict ? t.tplConflict : (item.description || item.path))))),
        h('div', { style: { flex: 1, minWidth: 0, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 10 } },
          msg && h('div', { style: { fontSize: 12, color: tok.accent } }, msg),
          (!creating && !current) && h('div', { style: { color: tok.dim, fontSize: 13 } }, t.tplEmpty),
          (creating || current) && h(React.Fragment, null,
            current?.conflict && h('div', { style: { padding: '8px 10px', borderRadius: 8, border: '1px solid #e5484d', fontSize: 12, color: '#e5484d' } }, `⚠ ${t.tplConflict}`),
            current?.error && h('div', { style: { padding: '8px 10px', borderRadius: 8, border: '1px solid #e5484d', fontSize: 12, color: '#e5484d' } }, current.error),
            !isGlobal && current && h('div', { style: { padding: '8px 10px', borderRadius: 8, border: `1px solid ${tok.border}`, background: tok.bg2, fontSize: 12, color: tok.dim, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 } },
              h('div', { style: { minWidth: 0, overflowWrap: 'anywhere' } },
                `${current.source === 'project' ? t.tplReadonlyProj : t.tplReadonlyExtra} (${current.path})`),
              h('button', { type: 'button', onClick: copyToGlobal, disabled: busy, style: { ...pill(true, true), flexShrink: 0 } }, t.tplCopyGlobal)),
            h(Field, { label: t.tplName }, h('input', {
              value: draft.name, disabled: !creating, placeholder: t.tplNamePh,
              onChange: e => setDraft(d => ({ ...d, name: e.target.value })),
              style: { ...inputStyle(), opacity: creating ? 1 : .7 },
            })),
            h(Field, { label: t.tplDesc }, h('input', {
              value: draft.description, disabled: !isGlobal, placeholder: t.tplDescPh,
              onChange: e => setDraft(d => ({ ...d, description: e.target.value })),
              style: inputStyle(),
            })),
            h(Field, { label: t.tplArgHint }, h('input', {
              value: draft.argumentHint, disabled: !isGlobal, placeholder: t.tplArgHintPh,
              onChange: e => setDraft(d => ({ ...d, argumentHint: e.target.value })),
              style: inputStyle(),
            })),
            h(Field, { label: t.tplBody }, h('textarea', {
              rows: 10, value: draft.body, disabled: !isGlobal, placeholder: t.tplBodyPh,
              onChange: e => setDraft(d => ({ ...d, body: e.target.value })),
              style: { ...inputStyle(), resize: 'vertical', fontFamily: 'ui-monospace, monospace', fontSize: 12 },
            })),
            isGlobal && h('div', { style: { display: 'flex', gap: 8, alignItems: 'center' } },
              h('button', { type: 'button', onClick: save, disabled: busy, style: pill(true) }, t.tplSave),
              !creating && h('button', { type: 'button', onClick: remove, disabled: busy, style: pill(false) }, t.tplDel))))))
    }

    // 宽屏独立浮层：挂在 shell.overlay，含页签、非阻塞草稿撤回提示与通用确认框。
    function ModeModal() {
      const lang = useLang()
      const t = STR[lang]
      const [open, setOpen] = React.useState(false)
      const [tab, setTab] = React.useState('modes')
      const [toast, setToast] = React.useState(null)
      const [confirm, setConfirm] = React.useState(null)
      const [theme, setTheme] = React.useState({ color: '#e6e6e6', bg: '#18181b' })
      const timerRef = React.useRef(null)

      React.useEffect(() => {
        const onOpen = (e) => {
          setTheme(readTheme(document.body))
          setTab(e?.detail?.tab || 'modes')
          setOpen(true)
        }
        const onToast = (e) => {
          if (timerRef.current) clearTimeout(timerRef.current)
          setTheme(readTheme(document.body))
          setToast(e.detail || null)
          timerRef.current = setTimeout(() => setToast(null), 6500)
        }
        const onConfirm = (e) => {
          setTheme(readTheme(document.body))
          setConfirm(e.detail || null)
        }
        const onKey = (e) => {
          if (e.key === 'Escape') {
            if (confirm) setConfirm(null)
            else setOpen(false)
          }
        }
        window.addEventListener(OPEN_EVENT, onOpen)
        window.addEventListener(TOAST_EVENT, onToast)
        window.addEventListener(CONFIRM_EVENT, onConfirm)
        document.addEventListener('keydown', onKey)
        return () => {
          if (timerRef.current) clearTimeout(timerRef.current)
          window.removeEventListener(OPEN_EVENT, onOpen)
          window.removeEventListener(TOAST_EVENT, onToast)
          window.removeEventListener(CONFIRM_EVENT, onConfirm)
          document.removeEventListener('keydown', onKey)
        }
      }, [confirm])

      const toastBar = toast && h('div', {
        style: {
          position: 'fixed', bottom: 20, right: 20, zIndex: 9999,
          display: 'flex', alignItems: 'center', gap: 10, padding: '8px 12px', borderRadius: 10,
          background: theme.bg, color: theme.color, border: `1px solid ${tok.border}`,
          boxShadow: '0 10px 30px rgba(0,0,0,.35)', fontSize: 12, maxWidth: 'min(560px, 90vw)',
        },
      },
      h('span', null, toast.text),
      typeof toast.undo === 'function' && h('button', {
        type: 'button',
        onClick: () => { try { toast.undo() } finally { setToast(null) } },
        style: { ...pill(true, true), whiteSpace: 'nowrap' },
      }, toast.undoLabel || t.tplUndo),
      h('button', {
        type: 'button', onClick: () => setToast(null),
        style: { background: 'transparent', border: 'none', color: tok.dim, cursor: 'pointer', fontSize: 14 },
      }, '×'))

      const confirmBox = confirm && h('div', {
        onClick: (e) => { if (e.target === e.currentTarget) setConfirm(null) },
        style: {
          position: 'fixed', inset: 0, zIndex: 10000, background: 'rgba(0,0,0,.55)',
          display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20,
        },
      },
      h('div', {
        style: {
          width: 'min(520px, 92vw)', maxHeight: '80vh', overflowY: 'auto',
          background: theme.bg, color: theme.color, border: `1px solid ${tok.border}`,
          borderRadius: 12, padding: 16, display: 'flex', flexDirection: 'column', gap: 10,
        },
      },
      h('div', { style: { fontWeight: 600, fontSize: 14 } }, confirm.title || ''),
      confirm.body && h('div', { style: { fontSize: 12, color: tok.dim, lineHeight: 1.6 } }, confirm.body),
      confirm.preview && h('pre', {
        style: {
          margin: 0, maxHeight: 200, overflow: 'auto', padding: 10, borderRadius: 8,
          border: `1px solid ${tok.border}`, background: tok.bg2 || 'transparent',
          fontSize: 12, whiteSpace: 'pre-wrap', wordBreak: 'break-word',
        },
      }, confirm.preview),
      h('div', { style: { display: 'flex', gap: 8, justifyContent: 'flex-end', flexWrap: 'wrap' } },
        (confirm.buttons ?? []).map((b, i) => h('button', {
          key: i, type: 'button',
          onClick: async () => {
            const fn = b.onClick
            setConfirm(null)
            try { if (fn) await fn() } catch { /* ignore */ }
          },
          style: b.primary ? pill(true) : pill(false),
        }, b.label)))))

      const editorBox = open && h('div', {
        onClick: (e) => { if (e.target === e.currentTarget) setOpen(false) },
        style: {
          position: 'fixed', inset: 0, zIndex: 9998, background: 'rgba(0,0,0,.52)',
          display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20,
        },
      },
      h('div', {
        style: {
          width: 'min(1080px, 94vw)', height: 'min(84vh, 780px)',
          background: theme.bg, color: theme.color,
          border: `1px solid ${tok.border}`, borderRadius: 14,
          boxShadow: '0 20px 60px rgba(0,0,0,.45)',
          display: 'flex', flexDirection: 'column', overflow: 'hidden',
        },
      },
      h('div', {
        style: {
          display: 'flex', alignItems: 'center', justifyContent: 'space-between',
          padding: '12px 16px', borderBottom: `1px solid ${tok.border}`, flexShrink: 0, gap: 12,
        },
      },
      h('div', { style: { display: 'flex', alignItems: 'center', gap: 10 } },
        h('span', { style: { fontWeight: 600, fontSize: 15 } }, `🎭 ${t.title}`),
        h('div', { style: { display: 'flex', gap: 6 } },
          h('button', { type: 'button', onClick: () => setTab('modes'), style: pill(tab === 'modes', true) }, t.tabModes),
          h('button', { type: 'button', onClick: () => setTab('zuiti'), style: pill(tab === 'zuiti', true) }, t.tabZuiti),
          h('button', { type: 'button', onClick: () => setTab('templates'), style: pill(tab === 'templates', true) }, t.tabTemplates))),
      h('button', {
        type: 'button', onClick: () => setOpen(false),
        style: {
          width: 28, height: 28, borderRadius: 8, border: `1px solid ${tok.border}`,
          background: 'transparent', color: tok.text, cursor: 'pointer', fontSize: 16, lineHeight: 1,
        },
      }, '×')),
      tab === 'zuiti' ? h(ZuitiPromptsPanel, null) : tab === 'templates' ? h(TemplatesPanel, null) : h(Panel, null)))

      if (!open && !toast && !confirm) return null
      return h(React.Fragment, null, toastBar, editorBox, confirmBox)
    }

    // 设置页里只留一个入口按钮，点开走宽屏浮层。
    function SettingsLauncher() {
      const lang = useLang()
      const t = STR[lang]
      return h('div', { style: { padding: 16, display: 'flex', flexDirection: 'column', gap: 12, color: tok.text, fontSize: 13 } },
        h('div', { style: { fontWeight: 600, fontSize: 15 } }, t.title),
        h('div', { style: { color: tok.dim, lineHeight: 1.6 } }, t.settingsDesc),
        h('div', null,
          h('button', {
            type: 'button', onClick: () => openEditorModal('modes'),
            style: { ...pill(true), padding: '8px 16px', fontSize: 13 },
          }, `🎭 ${t.openPanel}`)))
    }

    return {
      inject: ['slots', 'locale', 'conversation', 'sessions'],
      apply(ctx) {
        clientCtx = ctx
        ctx.on?.('command/executed', async (sessionId, cmdName, result) => {
          if (!result || !sessionId || !cmdName) return
          if (result.kind === 'error') {
            // DSH 客户端对带 input 命令的 error 结果不弹提示；模板作用域拒绝在这里用非阻塞 toast 明确告知原因。
            const msg = String(result.text || '')
            if (msg === '当前马甲已关闭模板命令' || msg === 'Templates are disabled for this majia'
              || /^当前马甲不允许模板 \//.test(msg) || /^Template \/.+ is not allowed for this majia$/.test(msg)) {
              showToast({ text: msg })
            }
            return
          }
          if (result.kind !== 'success') return
          lastSessionId = sessionId
          try {
            const data = await api('template-take', { session: sessionId, name: cmdName })
            if (typeof data?.text !== 'string') return
            const t = STR[useLang()]
            fillDraftFromExternal(sessionId, data.text, t.tplDraftInserted)
          } catch (error) {
            // 非模板命令或待取已消费（404）静默忽略
          }
        })
        ctx.slots.inject('conversation.input.left', () => ctx.slots.register({
          name: 'conversation.input.left', id: 'majia-chip', order: 20,
        }, Chip))
        ctx.slots.inject('conversation.input.left', () => ctx.slots.register({
          name: 'conversation.input.left', id: 'majia-zuiti-chip', order: 25,
        }, ZuitiChip))
        ctx.slots.inject('shell.overlay', () => ctx.slots.register({
          name: 'shell.overlay', id: 'majia-overlay',
        }, ModeModal))
        ctx.slots.inject('settings.section', () => ctx.slots.register({
          name: 'settings.section', id: 'majia', order: 16, label: () => STR[useLang()].title,
        }, SettingsLauncher))
        // 自己渲染入口工具的调用行，避免默认行只显示「capability · call」。
        for (const key of ['capability', 'switch_mode']) {
          ctx.slots.inject('tool.call.toolview', () => ctx.slots.register({
            name: 'tool.call.toolview', key,
          }, ModeToolRow))
        }
      },
    }
  },
})
