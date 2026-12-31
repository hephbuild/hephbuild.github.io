---
title: "Work with coding agents"
description: Set up a heph repo so a coding agent finds the right target, runs it safely, and reads the result without guessing.
---

# Work with coding agents

**Your situation:** You have a heph repo and a coding agent working in it, or
you are that agent.

**Where you end up:** The agent discovers commands from the repo itself,
verifies its own changes, and can't deploy or rewrite the tree by accident.

An agent is a careful new contributor with no memory of your repo. The same
things that help a person help it more: commands it can list, results it can
parse, and rails for the dangerous parts. Most of this guide is ordinary good
practice made explicit.

## Give the agent the knowledge

For Claude Code, install the heph plugin. Run both commands inside Claude
Code:

```text title="Claude Code"
/plugin marketplace add hephbuild/hephbuild.github.io
/plugin install heph-expert@heph-marketplace
```

| Piece | What it does |
| --- | --- |
| Skill `heph` | Activates on its own in a heph workspace. Carries the model, the authoring rules and the CLI. |
| Agent `heph-expert` | A specialist for larger jobs: designing a target graph, diagnosing rebuilds, debugging a sandbox. |
| `/heph-target`, `/heph-debug`, `/heph-explain`, `/heph-ci` | Scaffold a target, debug a failure, explain a rebuild, set up CI. |

Update with `/plugin marketplace update heph-marketplace`, then the install
line again. Remove it with `/plugin uninstall heph-expert@heph-marketplace`.

Any other agent can read the same documentation as plain Markdown: every page
is listed in [llms.txt](https://hephbuild.github.io/llms.txt).

## Make the repo describe itself

An agent should never need to read every `BUILD` file to learn what it can
run. Four habits make the repo answer for itself:

- **Label by kind of work**: `build`, `test`, `lint-check`, `format-check`,
  `format`, `fix`. "Run the tests under `payments/`" is then one command.
- **Write `doc` on anything a person runs.** It is shown wherever the target
  is listed.
- **Make dev commands entrypoints**, and
  [attach](/docs/concepts/attached-targets) them to the files they act on.
- **Keep targets small**, so a failure names the thing that broke.

What the agent then asks:

```bash title="terminal"
heph inspect labels                             # the kinds of work this repo has
heph query -e 'label(test) && //payments/...'   # the targets of one kind, in one place
heph query test //... --fields addr,doc         # addresses with their one-line docs, as JSON
heph inspect file lib/greet/greet_test.go --json   # what can I run for this file?
heph tool plugin list                               # which drivers and functions exist here
```

`heph inspect file --json` returns ready-to-run rows: each has an `argv` and a
`cwd`. Run those; don't rebuild the command from the title.

## Tell the agent the house rules

Put the repo's own conventions where your agent reads instructions
(`CLAUDE.md`, `AGENTS.md`). Keep it to what the repo can't say for itself:

```text title="CLAUDE.md"
## Build and test

This repo uses heph. Never call compilers, test runners or formatters directly.

- Test what you changed: `heph run test //<dir>/...`
- Before finishing: `heph validate`, then
  `heph run -e 'label(lint-check) || label(format-check)'`
- Fix formatting and regenerate: `heph run -e 'label(fix) || label(format) || label(gen)'`
- New target: copy the nearest similar one in the same BUILD file. Declare every
  input in `deps` and every program in `tools`.
- Never pass `--auto-approve` or `--dangerously-allow-all`. Never run a target
  under `//infra`. Ask instead.
```

## The loop an agent should follow

1. **Find** the targets for the files it touched: `heph inspect file <path>`,
   or `heph query` with a label and a directory.
2. **Edit** code or `BUILD` files.
3. **Check the workspace**: `heph validate`. It reports every broken reference
   at once and builds nothing.
4. **Run** the narrowest selection that covers the change, then widen:
   `heph run test //payments/...`, later `heph run test //...`.
5. **Read the result** from the exit code and `--json`, not from scrolling
   text.
6. **Fix** with `heph run -e 'label(fix)'` and run again.

## Read results as data

```bash title="terminal"
$ heph run test //... --jq '.[] | {addr, outcome, cache}'
{"addr":"//:test","outcome":"cached","cache":"local"}
```

| Need | Command |
| --- | --- |
| What ran and how it ended | `heph run … --json`, or `--jq '<filter>'` |
| A failed target's log | `heph log //pkg:name` |
| Where a failure's log and kept files are | `heph inspect failure //pkg:name --json` |
| Why a target ran again | `heph inspect hashin --inputs //pkg:name`, before and after |
| Is a run still going, and on what | `heph session list --json`, `heph session show <id> --json` |
| Which heph, and which output format | `heph version --json` |

Exit code `0` is success, `1` a failure, `2` a usage error before anything
ran, `130` a cancel. Each record's `outcome` is one of `ran`, `cached`,
`failed`, `skipped` or `cancelled`. The fields are listed in
[Exit codes and JSON output](/docs/reference/output).

:::tip
A failure prints a box with the last lines of the log, the path of the full
log, and the files `failure_out` kept. Declare test reports in
[`failure_out`](/docs/concepts/failures#keeping-diagnostics-with-failure_out)
and the agent can read the report, not just the last lines of the log.
:::

## Long runs

Every `heph run` is recorded as a **session**. An agent that started a long
build can check on it, or on yours, without stopping it:

```bash title="terminal"
heph session list
heph session show <id> --json     # progress, and what it is blocked on
heph session attach <id>          # follow it live
```

Two runs in one workspace are safe: a target is built once, and the second run
waits for it. See [Sessions](/docs/concepts/sessions).

## Rails

| Risk | The rail | What to do |
| --- | --- | --- |
| The agent deploys | An [approval gate](/docs/concepts/approval) refuses without a terminal. | Put `approval` on every target with an outside effect. Keep `--auto-approve` in CI only. |
| The agent rewrites half the tree | Selecting every target is refused without `--dangerously-allow-all`. | Give fixers the `fix` and `format` labels, so there is a narrow, safe command. |
| The agent reads a secret | [Credentials](/docs/concepts/credentials) are redacted from logs and never part of a target's inputs. | Never put a secret in `env` or `pass_env`. |
| A "passing" run tested nothing | A selection that matches nothing fails. A partly loaded selection says "selection incomplete". | Have the agent check the exit code, not the last line. |
| Works for the agent, fails in CI | The [sandbox](/docs/concepts/sandbox) hides undeclared files and programs on every machine. | Don't add host directories to `PATH` to make an agent's run pass. |

## Mistakes agents make, and the fix

| The mistake | The fix |
| --- | --- |
| Runs `go test`, `npm test` or `make` directly | Run the target. The result is cached and is what CI checks. |
| Adds a missing program with an absolute path or `pass_env = ["PATH"]` | Add it to `tools`. See [Choose the right feature](/docs/guides/choose-the-right-feature). |
| Lists a generated file with `file()` | Depend on the target that generates it. |
| Sets `cache = False` to make a stale result go away | Find the undeclared input: `heph inspect hashin --inputs`. |
| Uses `--force` in a script to be safe | Remove it. A cache hit is a correct result. |
| Wraps three steps in one `bash` target | One target per step, so each caches and fails on its own. |
| Parses the progress line | Use `--json`. |
| Pastes a snippet that isn't formatted | Run `heph run -e 'label(fix)'` before finishing. |

## If you are the agent

- Prefer `heph query` and `heph inspect` to reading `BUILD` files in bulk.
- Check a field or a flag against the page for that plugin before you use it.
  `heph tool plugin list` and `heph inspect functions` say what this workspace
  really has.
- Start from [By example](/docs/by-example/hello-world) for a pattern
  that is known to run, and
  [Choose the right feature](/docs/guides/choose-the-right-feature) before you
  pick a field.
- Stop and ask before anything gated, anything under a deploy package, and any
  flag with `dangerously` in its name.
