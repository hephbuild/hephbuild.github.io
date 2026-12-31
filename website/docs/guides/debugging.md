---
title: "When something goes wrong"
description: "Find out why a target failed, why it rebuilt, why it didn't, or why a run is stuck, starting from the symptom."
---

# When something goes wrong

**Your situation:** You have a target that fails, rebuilds every time, never
rebuilds, or a run that hangs.

**Where you end up:** You know which input, tool or declaration is
responsible, and the fix is a change to a BUILD file.

Start from what you see. Each section gives the one or two commands that
answer the question, and the usual cause.

| You see | Go to |
| --- | --- |
| A red box and `1 failed` | [It failed](/docs/guides/debugging#it-failed) |
| `No such file` or `command not found`, only under heph | [It works in my shell, not in heph](/docs/guides/debugging#it-works-in-my-shell-not-in-heph) |
| A cache miss you didn't expect | [It rebuilt and I didn't expect it](/docs/guides/debugging#it-rebuilt-and-i-didnt-expect-it) |
| A cache hit after you changed something | [It didn't rebuild and it should have](/docs/guides/debugging#it-didnt-rebuild-and-it-should-have) |
| "no targets matched", "selection incomplete" | [The wrong targets ran](/docs/guides/debugging#the-wrong-targets-ran) |
| Nothing moves | [It hangs](/docs/guides/debugging#it-hangs) |
| Passes on your machine, fails in CI | [It differs between machines](/docs/guides/debugging#it-differs-between-machines) |

## It failed

The failure box has the last lines of the log and where the rest is:

```bash title="terminal"
$ heph run //:test
✗ //:test · exit status 1
    ╭─[log · 2 lines]
  1 │ running 3 tests
  2 │ FAIL test_login
    ╰────
  full log: /ws/.heph/failures/_test-69b64ad851be1002fe88385fed162b6a/log.txt
  outputs: report/ (1 file) · /ws/.heph/failures/_test-69b64ad851be1002fe88385fed162b6a/out
  log: heph log //:test
1 failed: //:test
```

Read it again later, without re-running:

```bash title="terminal"
heph log //:test                  # the whole log of the last attempt
heph inspect failure //:test      # where the log and the kept files are
```

The `outputs:` line lists what the target declared in
[`failure_out`](/docs/concepts/failures#keeping-diagnostics-with-failure_out):
reports, traces, screenshots. Declare them on test targets; without it a
failed target keeps only its log.

To look at the scene itself:

```bash title="terminal"
heph run //:test --keep-failed-sandboxes   # leaves the sandbox, and prints its path
heph run //:test --shell                   # a shell in a fresh sandbox, command not run
```

When several targets fail, the first is usually the cause and the rest are
skipped dependents. `--fail-fast` stops at the first.

## It works in my shell, not in heph

A target sees only what it declares. Read the error as the name of a missing
declaration:

| The log says | Cause | Fix |
| --- | --- | --- |
| `cat: config.txt: No such file or directory` | The file isn't in the sandbox. | Add it to `deps`. |
| `shout: command not found` | The program isn't on the target's `PATH`. It may be in `deps`, where it is a file, not a program. | Move it to `tools`. For a host program: `//@heph/bin:<name>`. |
| `make: sh: No such file or directory` | A tool starts another program. | Add that one to `tools` as well. |
| A variable is empty | Host variables don't reach the sandbox. | `env`, `pass_env` or `runtime_pass_env`. |
| It can't find `$HOME` or a login | The target has no identity. | A [credential](/docs/concepts/credentials). |
| `sed`, `tar` or `date` behaves differently | They are heph's [builtin utilities](/docs/concepts/builtin-tools), the same on every OS. | Write to the common behaviour, or put the host's own in `tools`. |

Compare what you expect with what is there:

```bash title="terminal"
heph inspect deps //:test       # what it takes in
heph run //:test --shell        # then: ls, env, type -a <program>
```

## It rebuilt and I didn't expect it

A target runs again when its **input hash** changes. Ask what goes into it,
before and after, and compare:

```bash title="terminal"
$ heph inspect hashin --inputs //:bundle > before.txt
$ # … whatever made it rebuild …
$ heph inspect hashin --inputs //:bundle > after.txt
$ diff before.txt after.txt
1c1
< k4-2696ad2f1b2118fe
---
> k4-5ffe4b5a01ad2419
9c9
<   //@heph/fs:file@f=src/util.txt f886af0998703d77 output| all_groups
---
>   //@heph/fs:file@f=src/util.txt 4549ad11c5fa73e6 output| all_groups
```

Line 9 is `src/util.txt`: that input changed. When the changed input
is another target, repeat the question on that target.

| The input that keeps changing | Fix |
| --- | --- |
| A file your editor, a test or a tool rewrites inside a `glob()` | Narrow the glob, or exclude it. |
| A dependency whose output has a timestamp or a random id in it | Make that output stable. |
| A `pass_env` variable that differs between shells | Use `runtime_pass_env` when it doesn't change the result. |
| A file the target only needs present, not hashed | `runtime_deps`. |
| The definition itself, edited through a shared macro | Expected. Changing a target's command changes its hash. |
| Nothing: the hash is the same | The target isn't cached: `cache = False`, an entrypoint, or a push. |

## It didn't rebuild and it should have

A hit means every declared input is unchanged. So the thing you changed isn't
declared.

```bash title="terminal"
heph inspect hashin --inputs //:bundle    # is the file you edited in this list?
heph run //:bundle --force                # run it anyway, once, to confirm
```

| You changed | And it is not an input because | Fix |
| --- | --- | --- |
| A file | It isn't in `deps`. The command reached it some other way. | Declare it. |
| A host tool's version | `//@heph/bin` targets are found by name. | [Pin the tool](/docs/guides/pin-your-tools). |
| An environment variable | It is in `runtime_pass_env`, or not declared. | `pass_env`. |
| A file read through `runtime_deps` | Runtime inputs are staged, never hashed. | `deps`. |
| Something outside: an API, a registry tag | heph can't see it. | `cache = False`, or pin the thing by digest. |

:::warning
`--force` is a diagnostic. If a script needs it to get a correct result, an
input is missing.
:::

## The wrong targets ran

```bash title="terminal"
heph query -e 'label(test) && //payments/...'   # what a selection matches, running nothing
heph inspect labels                             # the labels that exist
heph validate                                   # every target that fails to load, at once
```

- **"no targets matched"**: the label is misspelled, or the path is outside
  the workspace. The run fails, on purpose.
- **"selection incomplete"**: some targets could not be loaded, so heph can't
  say whether they matched. Fix what `heph validate` reports.
- **Everything matched**: a bare `//...` selects every target. Name a label.

## It hangs

```bash title="terminal"
heph session list
heph session show <id>      # what it is running, and what each waiting target waits on
```

| It is waiting on | Meaning |
| --- | --- |
| A lock | Another run is building the same target. It will reuse the result. |
| A pool | A [resource](/docs/concepts/resources) is fully used. Check the target's `resources`. |
| A credential | A sign-in is needed: `heph auth status`, then `heph auth login`. |
| An approval | A gated target is waiting for an answer in its terminal. |
| Nothing, and one target runs forever | The command itself hangs. Give it a `timeout`. |

## It differs between machines

Run the same command on both and compare the inputs:

```bash title="terminal"
heph inspect hashin --inputs //:test > inputs.txt
```

A different hash names the input that differs: usually a host tool
(`//@heph/bin`), a `pass_env` variable, or an untracked file a `glob()`
matched on one machine. The same hash with a different result means the
command reads something undeclared: the network, the clock, or a host
directory put on `PATH`.

## Start clean, as a last resort

```bash title="terminal"
heph tool clean //:test    # forget one target's cached results
heph tool gc               # drop what no target can reach any more
```

If cleaning fixes it, something is undeclared and it will come back. Find it
with the sections above.
