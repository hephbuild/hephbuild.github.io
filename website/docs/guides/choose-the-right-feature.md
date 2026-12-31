---
title: "Choose the right feature"
description: For each common need, the field or driver that fits, the one that looks like it fits, and why.
---

# Choose the right feature

**Your situation:** You have something to express in a BUILD file and two or
three ways that seem to work.

**Where you end up:** You pick the one that stays correct when inputs change,
machines differ and results are shared.

Most heph mistakes are not errors. The build passes, and it is wrong later: a
stale result, a rebuild on every run, a pass on one machine only. Each row
below is one of those choices.

Three questions settle most of them:

1. **Does it change the result?** Then it is an input, and it must be hashed:
   `deps`, `tools`, `env`, `pass_env`.
2. **Is it needed to run, but not part of the result?** Then it is runtime
   only: `runtime_deps`, `runtime_pass_env`, a scratch cache, a credential.
3. **Does it change the world outside the build?** Then it is an action:
   `cache = False`, and usually an approval gate.

## What a target takes in

| You need | Use | Not | Why |
| --- | --- | --- | --- |
| To read a file or another target's output | `deps` | `tools` | A dep is staged as a file. It is not put on `PATH`. |
| To run a program | `tools` | `deps` | A tool is put on `PATH`. In `deps` it is a file, and calling it by name fails with `command not found`. |
| A program already on every machine, version unimportant | `tools = ["//@heph/bin:<name>"]` | The `path` option, or `pass_env = ["PATH"]` | The target names what it uses, and fails clearly on a machine without it. |
| The same version of a program everywhere | A `nix`, `http_fetch` or built target in `tools` | `//@heph/bin:<name>` | A host binary is found by name. Its version is not an input, so machines differ silently. |
| A whole environment: many programs, services, shell setup | A runner | A long `tools` list on every target | The environment is described once and is a single hashed input. |
| To rebuild when a file changes, without reading it | `hash_deps` | `deps` | It enters the cache key and is not staged. |
| A file present at run time that must not cause rebuilds | `runtime_deps` | `deps` | It is staged and never hashed. Use it only when the result truly doesn't depend on it. |
| Only one of a dependency's outputs | An output group: `":build|bin"` | The whole target | Changes to the other outputs then don't invalidate you. |
| A value another target computes, inside a field | `${read://pkg:name}` | Running the tool at load time, or committing the value | It is resolved when the target runs, and the producer is cached like any target. |

## Environment and secrets

| You need | Use | Not | Why |
| --- | --- | --- | --- |
| A fixed setting | `env = {"K": "v"}` | `export` inside `run` | It is visible in the definition and in `heph inspect`. Both are hashed. |
| A host variable that changes the result | `pass_env` | `runtime_pass_env` | The value is hashed. A different value is a different result. |
| A host variable that doesn't change the result (a proxy, a terminal setting) | `runtime_pass_env` | `pass_env` | The value is passed and not hashed, so machines still share results. |
| A token, a key, a login | `credentials` | `env`, `pass_env`, `runtime_pass_env` | A credential is never hashed, is redacted from logs, has a sign-in flow, and the same declaration works in CI and on a laptop. |
| A region, an account id, a cluster name | `env` on the consumer | The credential | It selects what you talk to, so it is an input. |

## What a target produces

| You need | Use | Not | Why |
| --- | --- | --- | --- |
| A file other targets consume | `out` | Writing into the source tree | Only declared outputs leave the sandbox and are cached. |
| Several outputs with different consumers | Named outputs: `out = {"bin": …, "doc": …}` | One directory output | Consumers select by name and are isolated from each other's changes. |
| A tool's own cache: compiler cache, package downloads | A scratch cache | `out`, or a host path | It survives between runs and never enters a cache key. |
| A generated file your editor must see, not committed | `codegen = "copy"` | `--copy-out` in a script, or committing it | heph writes it, keeps it out of git and out of globs, and `--frozen` checks it. |
| To rewrite files you own: format, fix | `codegen = "in_place"` | `codegen = "copy"` | The files stay yours and stay in git. |
| A fixer that may leave a broken file when it fails | `codegen = "in_place_on_success"` | `in_place` | Nothing is written back unless it succeeds. |
| Reports or traces from a failing test | `failure_out` | `out` | `out` is only collected on success. |
| Files a tool needs beside its executable: headers, data | `support_files` | A second `out` | They travel with the tool, are reached through `$TOOL_ROOT`, and are not put on `PATH`. |

## Caching

| You need | Use | Not | Why |
| --- | --- | --- | --- |
| A target that changes the outside world | `cache = False` | The default | A cache hit would skip the deploy. |
| A target that must not share results across machines | `cache = {"remote": False}` | `cache = False` | It stays cached locally. |
| To run something again once | `--force` | `cache = False`, or cleaning the cache | The definition stays correct for everyone else. |
| To know why it ran again | `heph inspect hashin --inputs` | Guessing, or `--force` | It lists every input and its hash. Diff two runs. |
| A command that must not run forever | `timeout` | A `timeout` wrapper in `run` | heph ends it, reports it as a failure and keeps the log. |
| To limit how many heavy targets run at once | `resources` and a pool in `.hephconfig` | `--jobs 1` | Only the heavy ones are limited. |

## Putting targets together

| You need | Use | Not | Why |
| --- | --- | --- | --- |
| One name for several targets | `group` | A `bash` target that copies its deps | A group runs nothing and copies nothing. |
| A target's files under another path or name | `relocate` | `cp` or `mv` in a `bash` target | No copy and no command. It also renames a downloaded binary to the name it is called by. |
| A file with fixed content | `textfile` | `echo … > $OUT` in `bash` | No shell, no quoting, no tools. |
| A file rendered from variables | `template` | `sed` or `envsubst` in `bash` | A variable that is missing is an error, not an empty string. |
| A file from a URL | `http_fetch` with `sha256` | `curl` in `bash` | The content is verified, and the target knows when to fetch again. |
| To unpack an archive | `archive.extract` | `tar` in `bash` | It selects members and strips prefixes without a tool. |
| A plain command with arguments | `exec` | `bash` | No shell is involved. Use `bash` when you need pipes, globs or `&&`. |
| The same targets in many packages | A function in a `.BUILD` file, and `load()` | Copy and paste | One definition to fix. |
| One supported way to build something, with its own scripts and tools | A [Starlark plugin](/docs/plugin-authoring/starlark) | A `.star` file that every package loads | It ships its files, needs no `load()`, and can be published. |
| One target per combination of values (OS, arch, version) | `heph.core.matrix` | A loop that builds target names by hand | Rows are addressed as `name@key=value`, and can be selected and excluded. |
| A value chosen by whoever runs the target | `params` | A matrix, or an environment variable | A param is filled at run time: `heph run //:t@name=value`. A matrix is fixed in the `BUILD` file. |
| Targets for files you don't want to list | A provider (Go), or a `glob()` with `attach` | One hand-written target per file | New files get targets with no edit. |

## Running things

| You need | Use | Not | Why |
| --- | --- | --- | --- |
| A dev server, a watcher, a REPL | `entrypoint = True` | A cached target | It runs in your terminal, with your input, and is never cached. |
| A command people pass arguments to | `entrypoint` with `args = True` | Editing `run` | Everything after `--` reaches the command. |
| Only the program's own output | `--raw` | Parsing around progress lines | Nothing but the program writes to the terminal. |
| A command per file, shown in the editor | `attach` | A README listing commands | The editor and `heph inspect file` list it for the file. |
| A person to confirm before it runs | `approval` | A `read -p` prompt in `run` | It shows a notice, refuses without a terminal, and has one explicit bypass. |
| To run a kind of work | A label: `heph run test //...` | Selecting every target under a path | Selecting everything includes formatters and deploys, and is refused without `--dangerously-allow-all`. |
| To check generated files in CI | `--frozen` | Running the generator, then `git diff` | It writes nothing, and fails with the diff. |
| To check the workspace loads | `heph validate` | Building everything | It reports every broken reference at once and runs nothing. |
| Results in a script | `--json`, `--jq`, the exit code | The progress line | The records are a stable format. Log lines are for people. |
| A different setting in CI | A profile: `ci.hephconfig` with `HEPH_PROFILES=ci` | Branching on a `CI` variable in `BUILD` files | A target means the same thing on every machine. |

## When two rows seem to apply

Prefer, in this order: the choice that hashes what changes the result, then
the narrower dependency, then the purpose-built driver over a shell command. A
wider or unhashed choice is a decision to explain in a comment next to it.
