# Majia 马甲

**Per-session scoping for DSH Web.** Decide what one session shows the model — tools, prompt sections, persona, model, skill catalog — without YAML, without a restart, and without unloading a plugin.

One session can be a lean coding agent, another a read-only reviewer, a third pure chat. Switch from the composer; it takes effect on the next request.

English | [简体中文](README.zh-CN.md)

## What it saves

Tool schemas are re-sent on **every** request. Profiles commonly run 80–150 tools, and that schema block is the single largest fixed cost of a long session.

| Majia | Resident tools | Tool schema | Outline | Saved |
|---|---|---|---|---|
| *(none)* | every tool | full | — | — |
| Lean Dev | 10–20 | small | everything else | ~90% |
| Readonly Review | ~10 | small | — | ~95% |
| Light Chat | 2–4 | tiny | a few | ~99% |

The exact numbers depend on your profile; the ratio does not. Run `GET effective?session=` to see what a given majia actually yields.

What that buys:

- **Cheaper turns** — the schema is re-sent on every request. Cutting it ~90% cuts the bulk of the fixed cost of a long session.
- **Better tool choice** — the model picks from a dozen relevant tools instead of scanning a hundred. Fewer wrong-tool calls, fewer clarification rounds.
- **Nothing is lost** — non-resident tools stay callable through `capability`; the outline tells the model what exists.
- **Prompt hygiene** — a `tool:*` section whose tools are all withheld (or gone entirely, because the plugin was disabled) is hidden automatically, so the model never reads instructions for tools it cannot call.

## Features

**Scoping**
- Three tool tiers: `resident` (in the schema), `outline` (name + one line, callable via `capability`), `hidden` (callable, unlisted).
- Prompt-section control: shadow any `System` section or `User` runtime context in the session's own scope.
- Persona override per majia; empty keeps the deployment persona.
- Model selection per majia.
- Skill-catalog control: send all / hide entirely (saves tokens) / allowlist.
- Command templates: `/name args` with Pi-style expansion (`$1` / `$@` / `$ARGUMENTS` / `${1:-default}` / `${@:N}` / `${@:N:L}` / quotes); project templates override global ones.

**Management**
- Switch from the composer chip, or let the model do it with `switch_mode` (see [the two tools the plugin adds](#the-two-tools-the-plugin-adds)).
- One-click starter presets generated from your real tool table.
- Duplicate any majia as a template.
- Default majia for sessions that never chose one.
- Bulk tier buttons: all resident / core resident / all outline / all hidden.
- Stale-config audit: every majia is checked against the live registry, with a one-click prune.
- Templates tab: source badges (project / global / Pi), conflict status; global templates can be created, edited and deleted with immediate effect; project and Pi templates are read-only and can be copied to global.

**Diagnostics**
- `GET effective?session=` shows what a session *actually* gets, resolved through the real `tools.resolve` chain.
- `GET health` reports whether the filter layer is still outermost and how many calls it filtered.

**Ergonomics**
- Custom call cards for `capability` / `switch_mode`, so a call reads `capability · call <tool> · <what it does>` instead of `capability · call`.
- Batch `describe` / `call` — inspect or run several capabilities in one turn.
- `zh` / `en` UI, and the model-facing text follows the same locale.
- Optional: let the built-in `skill` tool accept a path (absolute, `~/`, or relative to the working directory), so skills outside the configured roots are readable.

## Install

```bash
git clone https://github.com/wmefanit/dsh-majia.git
cd dsh-majia
bash install.sh web      # link into the profile + register the bundle
bash restart.sh          # syntax check, restart dsh web, wait for readiness
```

`install.sh` uses the bundle mechanism: the plugin's own `cordis.patch.yml` is applied automatically. Do **not** also add a line to the profile's `cordis.patch.yml` — you would get a duplicate plugin entry.

Uninstall: `bash uninstall.sh web` (restores the backed-up `package.json`).

Tested on DSH `0.2.2-rc.5` and `0.2.3-alpha.4` (supports both `tools.resolve` and `tools.getAll`). Requires Node `>= 24.9`.

## Use

1. **Switch** — the `🎭 Majia` chip left of the composer. The first entry is *Default* (no majia).
2. **Configure** — chip → *Open the majia editor*, or Settings → Majia. Wide dual-pane editor: majia list on the left, everything else on the right.
3. **Create** — `+ New majia`, or `Duplicate` an existing one as a template, or `⚡ Load starter presets`.

### Tool tiers

| Tier | In the tool schema | In the outline | How the model calls it |
|---|---|---|---|
| `resident` | yes | — | directly |
| `outline` | no | one line (name + 60-char hint) | `capability` |
| `hidden` | no | no | `capability` |

Non-resident tools cost nothing in the schema but still execute through the real pipeline — sandbox, approval and guards are unchanged.

The `## On-demand capabilities` prompt section is always injected. It carries the `capability` usage instructions plus one line per `outline` tool, so the model always knows withheld capabilities exist and how to reach them — even in a majia whose withheld tools are all `hidden` and the list is empty. That block costs about 70 tokens per request; the per-tool lines are what scale.

`hidden` tools are never listed. The model can only call one if it already knows the name — that is the difference between the two tiers.

### Command templates `/name args`

Markdown templates become slash commands. Expansion happens entirely on the host — **no model call, no auto-send**: after the command runs, the expanded text is placed in the composer draft and you edit and send it yourself.

Template directories (project overrides global on the same name):

1. Project: `<projectRoot>/.majia/prompts/*.md` (`projectRoot` is the nearest `.git` above the session cwd);
2. Global: `$DSH_HOME/majia-prompts/*.md`;
3. Optional `templateDirs` entries (for example `~/.pi/agent/prompts`).

```markdown
---
description: Code review
argument-hint: "[focus]"
---
Review the current diff, focusing on: ${1:-correctness, regressions and test gaps}
Extra requirements: ${@:2}
```

- The file name without `.md` is the command name (lowercase letters, digits, `_`, `-`, starting with a letter): `/review`, `/commit`.
- Supports `$1`, `$2`, `$@`, `$ARGUMENTS`, `${1:-default}`, `${@:-default}`, `${@:N}`, `${@:N:L}` and shell-style quotes; argument values are not expanded again.
- `argument-hint` is optional; without it the command still declares a default input hint ("参数" / "Arguments"), so `/name any args` always expands as arguments instead of being sent as a normal message.
- Templates whose names collide with built-in commands are skipped and flagged as conflicts; built-ins are never shadowed.
- Each majia picks a template scope: all / allowlist only / off; a disallowed template command returns an error, shows a non-blocking hint above the composer, and leaves the draft alone.
- Expanded text goes through a one-shot pending queue keyed by session + command name (60s TTL, cleared on plugin reload) and never enters `CommandResult.text` or the session log; the command itself sets `recordInput: false`.
- The composer is focused after filling; the submit flow normally clears the draft, so the text is filled directly with an undo toast — a confirmation (overwrite / discard / copy) appears only when you typed new content before the result arrived.

### The two tools the plugin adds

| Tool | What it does | Tier |
|---|---|---|
| `capability` | The way into the `outline` / `hidden` tiers: `describe` returns a withheld tool's full description and schema, `call` runs it. | **always resident** |
| `switch_mode` | Lets the model switch this session's majia itself. Called with no arguments it just reports the current majia and the list of available ones. | the majia decides |

`capability` is the mechanism the two withheld tiers run on, so no majia can withhold it — if it could, every `outline` / `hidden` tool in that majia would be unreachable and the tiers would mean nothing. Its tier buttons are locked in the editor.

`switch_mode` is an ordinary tool. A majia that withholds it simply means the model cannot change its own majia; you still can, from the composer chip.

### Calling withheld tools

```js
// inspect one or several
capability({ action: 'describe', names: ['deploy_status', 'search_docs'], description: 'inspect params' })

// run one or several
capability({ action: 'call', calls: [{ name: 'deploy_status', args: {} }], description: 'check the deploy' })
```

`describe` returns the full description and the complete JSON schema. `call` runs through the normal tool pipeline.

## API

Served under `/majia/api`:

| Endpoint | Purpose |
|---|---|
| `GET state[?session=]` | majia definitions, this session's selection, default majia, tool/section/model/skill inventory, `audit`, `autoDrop`, `orphanSections`, `locale` |
| `GET presets` | the three starter presets, built from the live tool table |
| `GET effective?session=` | what this session **actually** gets, resolved through the real chain |
| `GET health` | filter-layer diagnostics (`patchInstalled`, `innerIsNative`, `outerLayers`, counters) |
| `POST save` | replace majia definitions |
| `POST switch` | switch one session (`mode: ''` = off, `mode: null` = follow the default) |
| `POST default` | set the default majia for sessions that never chose one |
| `POST duplicate` | clone a majia as a template |
| `POST prune` | drop stale references |
| `GET templates[?session=]` | template list (source, description, conflict, body) and the current majia's scope; `commandsSupported` reports whether the host provides the commands service |
| `POST template-save` | create/edit a global template `{name, description, argumentHint, body}`, re-registered immediately |
| `POST template-delete` | delete a global template `{name}` |
| `POST template-take` | `{session, name}` → `{text}`: take the expanded text once (60s TTL) |
| `POST templates-reload` | rescan template directories and re-register |

## Configuration

```yaml
- id: majia
  name: 'dsh-majia'
  config:
    locale: zh            # zh | en; default: DSH_MAJIA_LOCALE, else $LANG
    stateFile: ~/.dsh/majia.json
    skillFreePath: true   # false disables the path-accepting skill tool

    # Optional. Extra template directories (e.g. to reuse Pi prompts).
    templateDirs:
      - ~/.pi/agent/prompts

    # Optional. Label sections contributed by plugins this build does not know.
    sectionLabels:
      "tool:my_plugin": "My plugin"

    # Optional. Extra dynamic user-message kinds you want to be able to drop.
    messageKinds:
      - kind: my-plugin-context
        source: dsh-my-plugin
        desc: My plugin context
```

State lives in `$DSH_HOME/majia.json` (older installs are read from `mode-panel.json` automatically). `locale` drives both the UI and the model-facing text.

The built-in section labels and message-kind list cover DSH's own plugins only. Third-party plugins are labelled generically (`Built-in tool (name)` / `System / plugin`) until you add them above — that keeps the plugin free of assumptions about which extras you run.

## How it works

- **Tools** — wraps `tools.resolve` and drops non-resident entries from the admitted set. The wrapper is installed through a getter/setter on the method owner, so it stays outermost no matter what other plugins assign later. Other plugins that wrap the same method by plain assignment would otherwise overwrite this layer on dispose.
- **Subagents** — inherit their parent session's majia by default (precedence: explicit entry for the subagent session in `active` > parent session majia > global default). Majia skips tool filtering only when the subagent's own scope sets a dedicated allowlist via `restrict({ allow: … })`. DSH deny lists and execution restrictions still apply.
- **Sections & persona** — registers same-named sections in the session's own prompt scope; empty text removes them, non-empty replaces the deployment persona. Disposing restores the original.
- **Skill catalog** — `agent/pre-step` drops the whole `<available_skills>` message or trims it to an allowlist.
- **Model** — `agent.model.select()`.
- **Command templates** — global directories and `templateDirs` register as global commands; the project directory registers through `agent.ctx.get('commands')` as agent-scoped commands that shadow global templates of the same name (project wins). Name collisions (built-ins or other plugins) are skipped. Expanded text stays in an in-memory host queue; the client takes it after a successful `command/executed` event and fills the draft.
- **Caching** — tools 5s, sections 30s, skills 2min, models 10min; invalidated on `tools/change` and `agent/created`.

## Contributing

Issues and pull requests are welcome — **feature requests especially**. If a DSH capability is hard to scope, or a plugin's prompt sections leak through, open an issue with the majia definition and the `GET effective` output; that pair usually explains the whole problem.

Good places to start:

- More tiers or finer rules (per-tool `when` conditions, regex groups).
- Import/export of majia definitions for sharing between machines.
- Additional locales — `i18n.js` is a flat dictionary; adding one is a single object.

Please keep patches small and explain the failure mode they fix. Code style is "match the file you are editing"; there is no build step.

## Limitations

- A majia controls a session's **tools and prompt**, not which plugins are loaded.
- The outline gives a name plus one line; full parameters come from `capability({action:"describe"})`.
- Skill-catalog trimming depends on the `<available_skills>` text format; if that format changes, trimming is skipped.
- The stale-config audit refuses to run with no open session — the scoped registry view is incomplete then, and pruning against it would delete valid entries.
- Command templates require the host `commands` service; without it the templates tab says commands will not run and everything else keeps working.
- Template directories are rescanned on startup, new session, save/delete or manual refresh — there is no file watcher; hit Refresh in the tab after editing files on disk.

---

## License

MIT
