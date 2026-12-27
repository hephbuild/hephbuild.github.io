---
title: "Set up a repo"
description: The baseline every heph repo shares - a pinned config, a first package, labels, and the checks that keep it healthy.
---

# Set up a repo

**Your situation:** You have a repo, new or not, with no heph in it yet.

**Where you end up:** A workspace anyone can clone and run, with one command
per kind of work.

This is the baseline. Every other guide starts from it. It takes about ten
minutes, and most of it is deciding names.

If you have never written a target, read the first six pages of
[heph by example](/docs/by-example/hello-world) first.

## 1. Pin heph and choose plugins

A **workspace** is the directory tree under a `.hephconfig` file. Put one at
the root of the repo:

```yaml title=".hephconfig"
version: <HEPH_VERSION>
plugins:
  - builtin: buildfile
  - builtin: bash
  - builtin: exec
```

- `version` makes every machine run the same heph. A different heph downloads
  the pinned one and hands over to it.
- `buildfile` reads `BUILD` files. `bash` and `exec` run commands. Other
  plugins go in the same list: see [Plugins](/docs/plugins).

List what is loaded, with every driver and function by its full name:

```bash title="terminal"
heph tool plugins
```

:::note
`.heph/` is heph's home in the workspace: cache, sandboxes, failure logs. It
ignores itself, so there is nothing to add to `.gitignore`.
:::

## 2. Write the first package

A **package** is a directory with a `BUILD` file. Keep each `BUILD` file next
to the files its targets read, and keep targets small: one command, its
inputs, its output.

```python title="app/BUILD"
target(
    name = "build",
    driver = "bash",
    labels = ["build"],
    deps = [glob("src/**/*")],
    run = "tar -cf $OUT src",
    out = "app.tar",
)

target(
    name = "test",
    driver = "bash",
    labels = ["test"],
    deps = [":build"],
    run = "tar -tf $SRC | grep -q src/ && echo ok > $OUT",
    out = "test.txt",
)
```

```bash title="terminal"
heph run //app:test
```

Two rules do most of the work from here on:

- **Declare everything a command reads.** Files go in `deps`, programs in
  `tools`. An undeclared file is not in the [sandbox](/docs/concepts/sandbox),
  and an undeclared program is not on `PATH`.
- **Declare what it produces.** Outputs go in `out`. Nothing else leaves the
  sandbox.

## 3. Agree on labels

A **label** names a kind of target. People, agents and CI then run a kind of
work, not a list of addresses. Use the names heph's own targets already carry,
so one command covers yours and theirs:

| Label | Meaning | Carried by |
| --- | --- | --- |
| `build` | Produces something you ship. | Your targets. |
| `test` | Verifies behaviour. Passes or fails. | Your targets, Go test targets. |
| `lint-check`, `format-check` | Read-only checks. | Your targets, every package's `BUILD` checks, Go lint. |
| `format`, `fix` | Rewrite files in place. | Your formatters, every package's `BUILD` formatter. |

```bash title="terminal"
heph run test //...                 # every test in the repo
heph run test //app/...             # every test under app/
heph query -e 'label(build)'        # list, run nothing
```

:::warning
`//...` on its own selects every target of every package, formatters included.
heph refuses it unless you pass `--dangerously-allow-all`. Select by label.
:::

## 4. Declare the tools

A target's `PATH` holds its `tools` and heph's
[builtin utilities](/docs/concepts/builtin-tools) (`cp`, `sed`, `tar`, …). The
machine's own programs are not on it.

Start by naming host programs explicitly, then pin them when you are ready:

```python title="app/BUILD"
target(
    name = "version",
    driver = "bash",
    tools = ["//@heph/bin:git"], # the git on this machine's PATH
    run = "git --version > $OUT",
    out = "version.txt",
)
```

[Pin your tools](/docs/guides/pin-your-tools) replaces `//@heph/bin` with a
version the repo decides.

## 5. Check the workspace

Two read-only commands tell you the workspace is sound. Neither builds your
code:

```bash title="terminal"
heph validate
heph run -e 'label(lint-check) || label(format-check)'
```

`heph validate` resolves every target and reports every broken reference at
once. The second line typechecks and format-checks every `BUILD` file. Fix
formatting with:

```bash title="terminal"
heph run -e 'label(fix)'
```

## 6. Set up your editor

Install the [editor integration](/docs/editor-setup): completion and
diagnostics in `BUILD` files, validation of `.hephconfig`, and Run lenses on
[attached targets](/docs/concepts/attached-targets).

## What to commit

| Commit | Don't commit |
| --- | --- |
| `.hephconfig`, and any `<profile>.hephconfig` | `.heph/` (ignores itself) |
| Every `BUILD` file and loaded `.BUILD` helper | Files written by `codegen = "copy"` targets |
| The managed block in `.gitignore` |  |

## The commands you will use daily

| You want to | Run |
| --- | --- |
| Run one target | `heph run //app:build` |
| Run a kind of target | `heph run test //...` |
| See or copy an output | `heph run //app:build --cat-out`, `--list-out`, `--copy-out dist/` |
| List targets | `heph query all //app/...` |
| See why something ran | `heph inspect hashin --inputs //app:build` |
| Read a failure again | `heph log //app:test`, `heph inspect failure //app:test` |

## Next

- Coming from Make or scripts:
  [Adopt heph in an existing repo](/docs/guides/adopt-an-existing-repo).
- Not sure which field or driver fits:
  [Choose the right feature](/docs/guides/choose-the-right-feature).
- Ready to gate merges: [Set up CI](/docs/guides/ci).
