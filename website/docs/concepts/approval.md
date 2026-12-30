---
title: "Approval gates"
description: Require explicit user confirmation before a target executes — useful for deploys and other irreversible actions.
---

# Approval gates

An **approval gate** pauses a target until you explicitly approve or reject it.
Use it for targets that have irreversible effects — deploys, infrastructure
changes, database migrations — where an accidental run must be prevented.

## Declaring an approval gate

Add `approval = True` to any target heph builds. An
[entrypoint](/docs/concepts/entrypoints) can't declare it.

```python title="BUILD"
target(
    name = "deploy",
    driver = "bash",
    approval = True,
    cache = False,
    run = ["./deploy.sh"],
)
```

The map form lets you attach a **notice** — content shown to you before you
decide:

```python title="BUILD"
target(
    name = "deploy",
    driver = "bash",
    approval = {"required": True, "notice": ["plan"]},
    deps = {"plan": ["//infra:plan"]},
    run = ["./apply.sh"],
)
```

`notice` is a list of input group names. Before asking for your decision, heph
resolves each named group and displays the contents of its files. In the example
above the output of `//infra:plan` is shown so you can review what will change
before approving.

### `approval` field shape

| Value | Meaning |
|-------|---------|
| `True` | Gate is required; no notice. |
| `False` (default) | No gate. |
| `{"required": True, "notice": ["group", ...]}` | Gate is required; listed input groups are rendered as the notice. |
| `{"required": False, "notice": [...]}` | No gate; the notice isn't shown. |

Unknown keys in the map form are an error, so typos fail loudly instead of
silently disabling the gate.

## Interactive prompt

When you run a gated target in a terminal, heph pauses and waits for your
decision:

- Press `y` to approve and continue execution.
- Press `n` to reject — the target fails immediately with a clear error.

The prompt appears inline on the progress view. With `--no-tui` there is no
prompt, even in a terminal: the run behaves as a
[non-interactive one](#non-interactive-runs).

### Getting notified

In the full TUI, each request that joins the approval queue rings the terminal
bell twice and posts a desktop notification such as
`heph: approval required: //infra:deploy` (with the number pending when there
are several). A burst of requests arriving together rings and notifies once.

The notification works in terminals that support desktop-notification escape
sequences, such as kitty, Ghostty, WezTerm and iTerm2; other terminals just
ring the bell. Inside tmux, the notification reaches the outer terminal only
when tmux has `allow-passthrough on`:

```text title="~/.tmux.conf"
set -g allow-passthrough on
```

Only the terminal running the build alerts — a terminal watching the run with
`heph session attach` stays quiet.

## Non-interactive runs

With no terminal attached, a gated target fails unless you pass `--auto-approve`:

```bash title="terminal"
heph run //infra:deploy --auto-approve
```

`--auto-approve` approves all gated targets in the run without prompting. The
notice still prints to stderr — the decision is automatic but the notice is
never suppressed. It is framed like a target's log, and names the target it is
for:

```text
 INFO approval: what //infra:deploy shows before it runs
    ╭─[plan · 3 lines]
  1 │ + bucket
  2 │ ~ table
  3 │ - queue
    ╰────
 INFO approval: auto-approved //infra:deploy (--auto-approve)
```

The notice is shown in full up to 4 MiB. Past that it is cut, and its last line
says how to see the rest. An empty notice prints `(empty)`.

:::warning
Running without a terminal and without `--auto-approve` fails with a clear
error asking you to pass the flag. This is intentional — a gated target must
never execute silently.
:::

## Cache interaction

A cache hit skips execution entirely — and with it, the approval gate. For
targets that must always prompt (a deploy, for example), disable caching:

```python title="BUILD"
target(
    name = "deploy",
    driver = "bash",
    approval = True,
    cache = False,
    run = ["./deploy.sh"],
)
```

With `cache = False` the target always runs, so the gate always fires.
