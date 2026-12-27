---
title: "Adopt heph in an existing repo"
description: Move a repo that runs on Make or scripts over to heph one command at a time, without a big-bang rewrite.
---

# Adopt heph in an existing repo

**Your situation:** You have a working repo driven by a Makefile, npm scripts
or shell scripts.

**Where you end up:** The same commands run through heph, cached where it
pays, with the old entry points removed when you choose.

You don't have to convert everything. Put heph in front of what you have, then
move one command at a time from "heph runs it" to "heph caches it". The repo
works at every step.

Start from the baseline in [Set up a repo](/docs/guides/set-up-a-repo). For
what changes when you leave a particular tool, see the guides for
[Make](/docs/guides/migrate-from-make),
[CI YAML](/docs/guides/migrate-from-ci-yaml),
[Docker builds](/docs/guides/migrate-from-docker-builds),
[asdf and nvm](/docs/guides/migrate-from-asdf-and-nvm) and
[an in-house CLI](/docs/guides/migrate-from-an-in-house-cli).

## 1. Put the existing commands behind heph

An **entrypoint** is a target heph runs in your terminal, in your tree, with
your environment. It changes nothing about how the command behaves, so it is
the safe first step. People and agents get one way to run things, and `doc`
says what each one is for.

```makefile title="Makefile"
build:
	@mkdir -p dist && cat src/*.txt > dist/app.txt && echo built dist/app.txt
test:
	@grep -q alpha dist/app.txt && echo tests ok
dev:
	@echo serving on $(PORT)
```

```python title="BUILD"
target(
    name = "dev",
    driver = "bash",
    entrypoint = True,
    args = True,
    workdir = "tree_root",
    tools = ["//@heph/bin:make"],
    doc = "Start the dev server",
    run = 'make dev PORT="${1:-8080}"',
)
```

```bash title="terminal"
$ heph run //:dev --raw -- 4000
serving on 4000
```

- `workdir = "tree_root"` runs it at the workspace root, wherever you call it
  from.
- `tools` builds or finds what the command needs first. Here it is the `make`
  already on the machine.
- An entrypoint is never cached. Use it for dev servers, watchers, anything
  interactive, and anything you have not converted yet.

## 2. Turn one build step into a cached target

Pick a step that is slow and whose inputs you can name. Keep calling the old
command; only add the declarations around it.

```python title="BUILD"
target(
    name = "build",
    driver = "bash",
    labels = ["build"],
    tools = ["//@heph/bin:make", "//@heph/bin:sh"],
    deps = [file("Makefile"), glob("src/*.txt")],
    run = "make build",
    out = "dist/app.txt",
)
```

```bash title="terminal"
heph run //:build --copy-out .     # puts dist/app.txt where it used to be
```

The command now runs in a [sandbox](/docs/concepts/sandbox). Expect it to fail
the first time, and read each failure as a missing declaration:

| The failure says | Add |
| --- | --- |
| `No such file or directory` for a file in the repo | The file, or a `glob()`, to `deps`. |
| `command not found` | The program to `tools`. `make` itself runs `sh`, so that one needs `//@heph/bin:sh` too. |
| A variable is empty | `env` for a fixed value, `pass_env` for a host value that changes the result. |
| It wants `$HOME`, a login, a token | A [credential](/docs/concepts/credentials), not the environment. |
| It writes somewhere other than `out` | Make that path the `out`, or see [Generated code](/docs/guides/generated-code) when the file belongs in the tree. |

To look around inside the sandbox, with the same files and `PATH` the command
gets:

```bash title="terminal"
heph run //:build --shell
```

:::tip
The `path` option of the `bash` and `exec` drivers puts host directories back
on every target's `PATH`. Use it to get a large repo running in a day, then
remove it: with it, a build passes on whichever machine happens to have the
right programs. See [Exec](/docs/plugins/exec#the-path-a-target-sees).
:::

## 3. Chain the next step onto it

The next target depends on the first one, not on a file in your tree:

```python title="BUILD"
target(
    name = "test",
    driver = "bash",
    labels = ["test"],
    tools = ["//@heph/bin:make", "//@heph/bin:sh"],
    deps = [file("Makefile"), ":build"],
    run = "make test",
)
```

```bash title="terminal"
heph run test //...     # builds, then tests
heph run test //...     # nothing changed: both are cache hits
```

`//:build`'s output arrives in the test's sandbox at the same path,
`dist/app.txt`, so `make test` finds it. Edit a file under `src/` and both run
again. Edit the README and neither does.

## 4. Split along the seams

A target that wraps `make build` rebuilds everything when anything changes.
Once it works, split it where the work is independent:

- **One target per package or artifact**, each with its own `deps`. Unrelated
  changes then stay cache hits, and independent targets run in parallel.
- **Name the outputs** when a step makes several things, so a consumer takes
  only the one it uses: `out = {...}` and `":build|bin"`.
- **Move the recipe into `run`** when the Makefile rule is one or two
  commands. The Makefile stops being an input, and editing an unrelated rule
  stops invalidating the target.

Check the edges before and after a split:

```bash title="terminal"
heph inspect deps //:test          # what it takes in
heph inspect revdeps //:build      # who uses it
```

## 5. Replace the machine's tools with pinned ones

`//@heph/bin:make` is whatever `make` each machine has. When the build depends
on a version, pin it: [Pin your tools](/docs/guides/pin-your-tools). Only the
`tools` lines change.

## 6. Retire the old entry points

When a command has a heph target, point the old name at it so habits and
scripts keep working, then delete it when nobody calls it:

```makefile title="Makefile"
test:
	heph run test //...
```

Do the same in CI: replace `make test` with the heph command, then follow
[Set up CI](/docs/guides/ci).

## A sensible order

1. Entrypoints for everything people run by hand.
2. Cached targets for the slowest build steps, leaves of the graph first.
3. Tests, with the `test` label.
4. Generators and formatters, as
   [codegen targets](/docs/guides/generated-code).
5. Pinned tools.
6. CI, then a [shared cache](/docs/guides/shared-cache).

## Things that don't convert as they are

| The script | Do this |
| --- | --- |
| Asks a question or reads stdin | Keep it an entrypoint. A cached target reads no input. |
| Embeds the date, a hostname or a random id in its output | Remove it from the output, or set `cache = False`. |
| Deploys, publishes or migrates | `cache = False`, and an [approval gate](/docs/concepts/approval). |
| Keeps its own cache directory (a compiler cache, a download cache) | A [scratch cache](/docs/concepts/scratch), not `out`. |
| Edits source files | `codegen = "in_place"`. See [Generated code](/docs/guides/generated-code). |
