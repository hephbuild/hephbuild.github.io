---
title: "Entrypoints"
description: Run a tool from your workspace in your own terminal, with its dependencies built first.
---

# Entrypoints

An **entrypoint** is a target you *run*, not build: a dev server, a formatter, a
CLI pinned to the workspace's version of a tool. `entrypoint = True` on an
`exec` or `bash` target makes `heph run` build its dependencies, tools and
credentials, then run the command in **your** terminal, in **your** directory,
with **your** environment.

```python title="web/BUILD"
target(name = "dev", driver = "bash", entrypoint = True, args = True,
       deps = {"node": "//tools:node"},
       run = '"$SRC_node/bin/node" server.js "$@"')
```

```bash title="terminal"
heph run //web:dev -- --port 4000
```

An entrypoint is never cached, never another target's input, and is always
invoked on its own, by address.

## Options

| Option | Default | Meaning |
|---|---|---|
| `entrypoint` | `False` | Run the target in the caller's world instead of building it. |
| `args` | `False` | Append the arguments after `--` to the command (`"$@"` in `bash`). Without it, arguments are refused before anything builds. |
| `workdir` | `"caller"` | Where the command runs: `"caller"` (the directory you ran `heph` from), `"tree_root"` (the workspace root, in your tree), `"tree_package"` (the directory of the package the target is declared in, in your tree), or `"sandbox"` (a private sandbox, as a build runs; nothing written there survives the run). |

`out`, `cache`, `codegen`, `support_files`, `pass_env`, `runtime_pass_env`,
`runtime_env` and `runner` are refused on an entrypoint. So is
[`approval`](/docs/concepts/approval): put it on a `cache = False` target in the
entrypoint's `deps` instead. `transitive` is refused too, because nothing can
depend on an entrypoint: put what its own run needs in its `deps`, `tools` and
`env`.

The command sees your environment unchanged, with the target's `env` and
credentials layered on top. `$HEPH_ROOT` is the real workspace root.

## Terminal modes

On a terminal, heph runs the tool on a pseudo-terminal it owns and passes your
keyboard and screen through. With `--raw`, or whenever stdin, stdout or stderr
is not a terminal, the tool uses your terminal's own file descriptors and no
byte passes through heph.

```bash title="terminal"
heph run //web:dev --raw
```

| | Default on a terminal | `--raw` |
|---|---|---|
| Progress display | While dependencies build | None |
| Ctrl-C | Signals the tool's foreground process group | Signals the shared process group |
| Ctrl-Z | Does nothing to a plain tool | Stops the tool and heph; `fg` resumes |
| Pipes and files | Byte-exact (a redirected run is never put on a pseudo-terminal) | Byte-exact |

Use `--raw` when a tool needs real Ctrl-Z or exact terminal behavior, and from
scripts and agents: stdout carries only the tool's output, stderr only
failures. With no progress display, an `approval`-gated dependency is refused
unless you pass `--auto-approve`.

To see which mode a run took, and why:

```bash title="terminal"
HEPH_LOG=entrypoint_mode=debug heph run //web:dev
```

:::warning
After `kill -9` on heph, a terminal in the default mode stays in raw mode.
Run `reset`.
:::

:::note
An entrypoint's output is neither logged nor redacted. A tool that prints a
credential shows it.
:::

## Params and endpoints

An entrypoint can declare [params](/docs/concepts/params) and
read them in its command. Give one with `--param KEY=VALUE` instead of writing
it into the address:

```python title="go/BUILD"
target(name = "test_one", driver = "bash", entrypoint = True,
       params = {"test": heph.core.param()}, attach = ["*_test.go"],
       run = 'go test -run "^${param:test}$" ./...')
```

```bash title="terminal"
heph run --param test=TestParse //go:test_one --raw   # same as //go:test_one@test=TestParse
```

`test` has no default, so `heph run //go:test_one` without a value is refused
before anything builds, naming the missing param and the `--param` that gives
it.

An entrypoint that serves a debugger declares an
[endpoint](/docs/concepts/attached-targets#endpoints). The port is the declared
default unless you give one with `--endpoint NAME=PORT`. When the target
starts, heph prints where each endpoint listens:

```text
endpoint debug (gdb-remote) at 127.0.0.1:41234
```

That line is for people; don't parse it.

`--param`, `--endpoint` and the flags below go before `--`, and are refused
with a multi-target selection.

### Flags for editors and scripts

An editor that attaches a debugger needs to know paths before the run starts.
These flags exist for it:

| Flag | Meaning |
|---|---|
| `--invocation ID` | Name the run's sandbox, so its path is known in advance. `ID` is 1 to 64 characters of `a-z`, `0-9`, `_` and `-`. A second run with the ID of a live one fails with exit 1: pick a fresh ID per session. |
| `--prepare` | Build everything the run needs, print the invocation's paths (sandbox, each endpoint's address, source map and program path), and run nothing. Requires `--invocation`. With `--json`, stdout holds one record. |
| `--json-out PATH` | Write the run's JSON records to `PATH`, since an entrypoint's stdout is the program's: one record for each dependency that failed, then the entrypoint's own, last. It holds the tool's `exit_code`. |

```bash title="terminal"
heph run //parser:parser_test_debug --param test=parses_empty \
  --endpoint debug=41234 --invocation vsc-7f3a --prepare --json
heph run //parser:parser_test_debug --param test=parses_empty \
  --endpoint debug=41234 --invocation vsc-7f3a       # every build step is now a cache hit
```

`heph run --json` of an entrypoint is still refused (exit 2): use `--json-out`.

## Running a target without an entrypoint

`heph run` on a target without `entrypoint = True` runs the target itself. With
`--raw`, the output is printed plainly instead of through the progress display;
capture, runners and the cache are unchanged, and a cache hit prints nothing.

The target reads no stdin, with or without `--raw`: it gets `/dev/null`,
whether `heph run` was given a pipe, a file or your terminal. What a target
reads from stdin is not part of its cache key, so two runs fed different bytes
would share one artifact. Only `--shell` hands such a target your keyboard.

:::warning
A target that prompts for input doesn't receive your keystrokes. A tool that needs your input is an entrypoint: set `entrypoint = True`. `--shell` is
for debugging a target by hand.
:::

## Exit status

| Status | When |
|---|---|
| `0` | The tool exited 0. |
| `130` | The run was cancelled: Ctrl-C, TERM or HUP reached heph, before the tool started or while it ran, even when the same signal then killed the tool. |
| `1` | Any other failure: the tool exited non-zero or was killed by a signal heph did not receive; a dependency failed, an argument was refused, a credential could not be obtained or the program could not be started; or the target could not be resolved at all. |

heph exits `130` only when it received the signal itself:

- A Ctrl-C, TERM or HUP that arrives after the tool exited only cancels what
  heph is still finishing (such as uploads to a remote cache). The status
  stays `0` or `1`, as the tool's end made it.
- In the default terminal mode, Ctrl-C and Ctrl-\ go to the tool, not to heph.
  A tool they kill makes heph exit `1`.
- With `--raw`, the exit status is the tool's own: heph exits with the tool's
  code, or dies of the signal that killed it. A tool that traps Ctrl-C and
  exits 3 makes heph exit 3. A failure of heph's own before the tool ran is
  still `1`, or `130` when cancelled.

### The tool's status

When the tool fails, heph prints its status on stderr in one line, with or
without `--raw`. The line is a stable format a script can match:

```text
✗ //pkg:tool · exit status: N
✗ //pkg:tool · killed by signal N (NAME)
```

`N` is the exit code, or the signal number; `NAME` is the signal's name
(`SIGINT`, `SIGTERM`, `SIGKILL`, …), left out for a signal with no common
name. A log prefix (`ERROR `) may come before `✗`. A failure of heph's own
prints its error instead.

:::warning
Earlier releases passed the tool's exit code through and re-raised its
signal in every mode, and exited `125` when heph failed after resolving the
entrypoint. Only `--raw` keeps the tool's code now. A script that branched on
the tool's code should add `--raw` or match the status line above.
:::

## Debugging with a shell

`heph run //web:dev --shell` opens a shell where the tool would run, with the
same command ready. Inside it, `show` prints the command, `run` runs it
(`run --port 5000` replaces the arguments), and `exit 3` leaves the shell: heph exits 1 and prints
`✗ //web:dev · exit status: 3` (after `exit 0`, heph exits 0).
`--shell` can't be combined with `--raw`.

See also [Interactive debugging with `--shell`](/docs/plugins/exec#interactive-debugging-with---shell).
