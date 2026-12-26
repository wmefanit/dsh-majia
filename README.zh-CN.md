# Majia 马甲

**按会话决定模型看到什么。** 工具、提示段、人格、模型、技能目录，都在一个会话里切，不写 YAML、不重启、不卸载插件。

[English](README.md) | 简体中文

同一个进程里，一个会话可以是精简的编码助手，另一个是只读审查，第三个纯聊天。输入框左侧点开就切，下一轮请求生效。

### 省多少

工具声明**每次请求都要重发**。profile 通常装 80–150 个工具，这一块就是长会话里最大的一笔固定开销。

| 马甲 | 常驻工具 | 工具声明 | 大纲 | 省 |
|---|---|---|---|---|
| *（不启用）* | 全部 | 完整 | — | — |
| 精简编码 | 10–20 个 | 小 | 其余全部 | ~90% |
| 只读审查 | ~10 个 | 小 | — | ~95% |
| 纯聊轻量 | 2–4 个 | 极小 | 少量 | ~99% |

具体数字取决于你的 profile，比例不变。想知道某个马甲实际产出什么，调 `GET effective?session=`。

换来的是：

- **更便宜**：工具声明每次请求都重发，砍掉约 90% 就是砍掉长会话里最固定的那部分成本。
- **选得更准**：模型从十几个相关工具里挑，而不是在百来个里翻。错调少、追问少。
- **什么都没丢**：非常驻工具照样能通过 `capability` 调，大纲会告诉模型有哪些。
- **提示词干净**：相关工具全被收起（或插件已停用、工具彻底不存在）的 `tool:*` 段自动隐藏，模型不会读到它调不了的工具的说明。

### 功能

**作用域**
- 三档工具：`resident`（进声明）、`outline`（名字 + 一句提示，可经 `capability` 调）、`hidden`（可调、不列出）。
- 提示段控制：任意 `System` 段与 `User` 运行时上下文，都能在会话自己的作用域里遮蔽。
- 每个马甲独立人格；留空沿用部署人格。
- 每个马甲独立模型。
- 技能目录：全部发送 / 完全隐藏（省 token）/ 仅限白名单。

**管理**
- 输入框工具栏切换，也能让模型自己调 `switch_mode`（见[插件自带的两个工具](#插件自带的两个工具)）。
- 按你真实的工具表一键生成 3 套模板。
- 复制任意马甲当模板。
- 默认马甲：没显式选过的会话自动穿上。
- 批量档位按钮：全部常驻 / 常用常驻 / 全部大纲 / 全部收起。
- 失效配置审计：每个马甲对着实时注册表查，一键清理。

**诊断**
- `GET effective?session=` 给出会话**实际**拿到的工具，走真实 `tools.resolve` 链。
- `GET health` 报过滤层是否仍在最外层、过滤了多少次。

**手感**
- `capability` / `switch_mode` 有自己的调用卡片，显示成 `capability · 调用 <工具名> · <做什么>`，而不是 `capability · call`。
- 批量 `describe` / `call`，一轮里查或调多个能力。
- 中英文界面，模型侧文案跟随同一 locale。
- 可选：让内置 `skill` 工具接受路径（绝对路径、`~/`、相对工作目录），配置根目录之外的技能也能读。

### 安装

```bash
git clone https://github.com/wmefanit/dsh-majia.git
cd dsh-majia
bash install.sh web      # 链接进 profile 并注册 bundle
bash restart.sh          # 语法检查 + 重启 dsh web 并等就绪
```

走 bundle 机制，插件自带的 `cordis.patch.yml` 会自动应用。**不要**再往 profile 的 `cordis.patch.yml` 里手插一行，否则会出现重复的插件条目。

卸载：`bash uninstall.sh web`。

已在 DSH `0.2.2-rc.5` 和 `0.2.3-alpha.4` 实测通过（同时兼容 `tools.resolve` 与 `tools.getAll`）。要求 Node `>= 24.9`。

### 使用

1. **切换**：输入框左侧的 `🎭 马甲`，第一项是「默认」（不启用马甲）。
2. **配置**：点它 →「打开配置面板」，或设置 → 马甲。宽屏双栏：左边马甲列表，右边全部配置。
3. **新建**：`+ 新建马甲`，或 `复制` 一个现成的当模板，或 `⚡ 导入推荐模板`。

#### 三档工具

| 档 | 进工具声明 | 进大纲 | 模型怎么调 |
|---|---|---|---|
| `resident` 常驻 | 是 | — | 直接调 |
| `outline` 大纲 | 否 | 一行（名字 + 60 字提示） | `capability` |
| `hidden` 收起 | 否 | 否 | `capability` |

非常驻工具不占声明 token，但调用仍走完整管线——沙箱、审批、guard 都不变。

`## 按需能力` 这一段永远注入。它带着 `capability` 的用法说明，加上每个大纲档工具一行，所以模型始终知道「有被收起来的能力」以及怎么去够——哪怕这个马甲收起的工具全是「收起」档、清单是空的。这段固定开销约 70 tokens/请求，随工具数增长的是那些行。

「收起」档的工具永远不列出。模型只有在已经知道名字的情况下才调得到——这就是两档的区别。

#### 插件自带的两个工具

| 工具 | 干什么 | 档位 |
|---|---|---|
| `capability` | 进「大纲」「收起」两档的唯一通路：`describe` 返回被收起工具的完整说明和 schema，`call` 执行它。 | **永远常驻** |
| `switch_mode` | 让模型自己切当前会话的马甲。不传参数就只报当前马甲和可选清单。 | 马甲自己定 |

`capability` 是那两个收起档的运行机制，任何马甲都收不起来——能收的话，那个马甲里所有「大纲」「收起」的工具都调不到，三档就没意义了。配置面板里它的档位按钮是锁住的。

`switch_mode` 是普通工具。马甲把它收起来，只是说模型不能自己换马甲；你自己还是随时能从输入框工具栏切。

#### 调用收起的工具

```js
// 查参数，可一次查多个
capability({ action: 'describe', names: ['deploy_status', 'search_docs'], description: '看参数' })

// 调用，可一次调多个
capability({ action: 'call', calls: [{ name: 'deploy_status', args: {} }], description: '查一下部署状态' })
```

`describe` 返回完整说明和完整 JSON schema；`call` 走正常工具管线。

### 接口

宿主在 `/majia/api` 下开：

| 接口 | 作用 |
|---|---|
| `GET state[?session=]` | 马甲定义、当前会话的选择、默认马甲、工具/段落/模型/技能清单、`audit`、`autoDrop`、`orphanSections`、`locale` |
| `GET presets` | 按当前真实工具表生成 3 套模板 |
| `GET effective?session=` | 这个会话**实际**会拿到的工具（走真实 resolve 链） |
| `GET health` | 过滤层诊断（`patchInstalled`、`innerIsNative`、`outerLayers`、计数） |
| `POST save` | 保存马甲定义 |
| `POST switch` | 切换会话的马甲（`mode: ''` = 关掉，`mode: null` = 跟随默认） |
| `POST default` | 设置默认马甲 |
| `POST duplicate` | 复制马甲当模板 |
| `POST prune` | 清理失效引用 |

### 配置

```yaml
- id: majia
  name: 'dsh-majia'
  config:
    locale: zh            # zh | en；默认取 DSH_MAJIA_LOCALE，其次 $LANG
    stateFile: ~/.dsh/majia.json
    skillFreePath: true   # false 关闭 skill 工具的路径支持

    # 可选：给本插件不认识的插件段加标签
    sectionLabels:
      "tool:my_plugin": "我的插件"

    # 可选：额外的动态用户消息种类，加进来才能勾选丢弃
    messageKinds:
      - kind: my-plugin-context
        source: dsh-my-plugin
        desc: 我的插件上下文

    # 可选：tool call arguments JSON 解析失败时的纠偏重试（全局生效，不依赖马甲）
    toolJsonRepair:
      enabled: true       # false 关闭
      maxRetries: 2       # 纠偏重试上限；达上限直接结束本轮，不再盲重试
      delayMs: 100        # 重试前短延迟（毫秒）
```

状态存在 `$DSH_HOME/majia.json`（老安装会自动读 `mode-panel.json`）。`locale` 同时决定界面和模型侧文案。

内置的段标签与消息种类只覆盖 DSH 自带插件。第三方插件的段会显示成通用标签（`内置工具 (名字)` / `系统/插件`），在上面补一条就有名字了——这样插件本身不必假设你装了哪些扩展。

`toolJsonRepair`：模型发出的 tool call arguments 不是合法 JSON（`INVALID_TOOL_ARGUMENTS`）时，插件在 `agent/request-error` 最外层拦截（排在 `dsh-llm-retry` 之前），把工具名、解析错误与出错点前后片段经 runtime-context 回传给模型并重试（默认 2 次、短延迟）；重试成功、进入下一步、达上限或 agent 销毁即清空，不写进持久对话历史。达上限直接结束本轮，不交给 `dsh-llm-retry` 盲重试。若全局 `cordis.patch.yml` 的 provider `retryableCodes` 里仍列了 `INVALID_TOOL_ARGUMENTS`，建议移除（插件启用时该 code 不会落到 `dsh-llm-retry`；移除可避免插件关闭时回到盲重试）。

### 实现方式

- **工具**：包装 `tools.resolve`，从准入集合里删掉非常驻项。包装通过方法属主上的 getter/setter 安装，无论别的插件之后怎么赋值，它都保持最外层；按普通赋值包装同一方法的插件，会在 dispose 时把这一层覆盖掉。
- **子代理**：默认沿父会话继承马甲（优先级：子代理自己在 `active` 里的覆盖 > 父会话马甲 > 全局默认）。仅当子代理自己的作用域通过 `restrict({ allow: … })` 设置了专用工具白名单时，才跳过马甲的工具裁剪；DSH 的黑名单和执行限制仍生效。
- **提示段与人格**：在会话自己的作用域注册同名段落，空文本＝删除，有内容＝替换部署人格，dispose 即恢复。
- **技能目录**：`agent/pre-step` 里整条丢弃或按白名单裁剪。
- **模型**：`agent.model.select()`。
- **缓存**：工具 5s、段落 30s、技能 2min、模型 10min；`tools/change` 与 `agent/created` 主动失效。

### 贡献

欢迎提 issue 和 PR，**尤其欢迎提需求**。如果某个 DSH 能力不好收敛，或者某插件的提示段漏进来了，开 issue 时带上马甲定义和 `GET effective` 的输出——这两样基本能把问题说清。

容易上手的方向：

- 更多档位或更细的规则（按 `when` 条件、正则分组）。
- 马甲定义的导入/导出，方便跨机器共享。
- 更多语言——`i18n.js` 就是一个扁平字典，加一种语言等于加一个对象。

改动请保持小而聚焦，并说明它修的是什么故障。风格就跟着被改的文件走，没有构建步骤。

### 已知限制

- 马甲管的是会话的**工具和提示**，不管插件装载。
- 大纲只给名字加一句提示，完整参数靠 `capability({action:"describe"})` 查。
- 技能目录裁剪依赖 `<available_skills>` 的文本格式，格式变了会自动跳过。
- 没有打开的会话时审计会拒绝执行——那时作用域视图不完整，按它清理会误删正常配置。

## License

MIT
