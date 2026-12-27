---
title: "Using heph in CI"
sidebar_position: 2
description: Run builds in CI with stable output, codegen checks, and a warm cache.
---

# Using heph in CI

heph behaves the same in CI as on your laptop — same inputs, same artifacts. A
few flags make CI runs cleaner and turn heph's guarantees into gates.

## Plain log output

The interactive TUI assumes a terminal. In CI, force log-only output with
`--no-tui`.

## Fail on stale codegen

[Codegen](/docs/concepts/codegen) targets normally write into the tree. In CI you
want the opposite: assert the committed tree already matches what codegen would
produce, without writing anything. That is `--frozen`:

```bash title="terminal"
heph run //... --frozen
```

If a generated file is missing or out of date, the run exits non-zero with a
diff — so a contributor who forgot to regenerate gets a red build, not a silent
drift.

## Selectors that match nothing fail the run

`heph run` exits non-zero if its selector matches no targets. A typo'd label,
an unbuilt variant, or a package matcher outside the workspace used to build
nothing and exit 0 — indistinguishable from a job that legitimately had
nothing to do. Now it fails loud instead. Debug a selector that isn't
matching what you expect with:

```bash title="terminal"
heph query -e '<expr>'
```

This only applies to `heph run`. A `heph query` that matches nothing is a
legitimate answer.

## Exit status

Every heph command uses the same exit codes:

| Status | When |
|---|---|
| `0` | The command succeeded. |
| `1` | Any failure: a target, heph's own error, a missing target, a `--jq` filter that failed. |
| `2` | A usage error, before anything runs: an unknown flag or argument, an unknown `--fields` name, or an output flag the command refuses. |
| `130` | The command was cancelled: Ctrl-C, TERM or HUP reached heph. |

An [entrypoint](/docs/guides/entrypoints#exit-status) follows the same table,
except under `--raw`, where heph exits as the tool did.

`heph query` with an exact address, and every `heph inspect` command that takes
one, fail on a target that does not exist. They still print `[]` (or `null`
for `inspect spec`, `inspect def` and `inspect failure`), then exit 1 with
`error: no target …` and suggestions on stderr. So `[]` with exit 0 means the
target exists and has nothing to list; `[]` with exit 1 means it was not found.
`heph run -e '//p:a || //p:typo'` likewise fails before anything builds.

`heph inspect deps --json` lists every dep the target declares, with a
`missing` field on each: `null` when the dep resolves, the reason when it names
no target. When one is missing, the command lists them all, then exits 1.

## Validate the workspace

[`heph validate`](/docs/guides/validate) checks that every target resolves, that
no two `codegen = copy` targets write to the same path, and that `.gitignore` is
current — all in one read-only command:

```bash title="terminal"
heph validate
```

It reports every problem it finds, not just the first one.

## Machine-readable results

`heph run --json` prints one JSON entry per matched target on stdout, written
as each one finishes. Everything else — failure boxes, warnings — stays on
stderr, and the exit code is the same as without `--json`.

```bash title="terminal"
heph run //... --json
heph run test //... --jq '.[] | select(.outcome == "failed") | .addr // .file'
heph run //cmd/server:bin --fields +outputs
```

Entries come in completion order, not address order. Besides the matched
targets, every **culprit** gets an entry: a culprit is the target or BUILD
file whose own failure stopped something the selection asked for. A culprit
the selector did not match is written with `selected: false`. Any other
dependency the selector did not match gets no entry.

| Field | Meaning |
|---|---|
| `addr` | The target's address; `null` for a BUILD file that did not evaluate. |
| `file` | The workspace-relative BUILD or `.bzl` file that did not evaluate; `null` on every other entry. Read `.addr // .file` for a name every entry has. |
| `outcome` | `cached`, `ran`, `failed`, `skipped` or `cancelled`. |
| `cache` | `local`, `remote` or `miss`; `none` when the target does not cache (`cache = False`) and ran, a failed run included; `null` when no cache was consulted for another reason (`--force`, or it failed before its run). |
| `remote` | The name of the remote cache a `remote` hit came from. |
| `duration_ms` | From the start of its resolution to its end. |
| `exit_code` | Its process's exit code: `0` for `ran`, the code for a failed run; `null` when nothing ran or a signal ended it. |
| `timed_out` | It failed because its run outlasted its `timeout`. |
| `error` | Why it failed, on one line; `null` on success and on `skipped`. Its wording is not stable. Never what failed after the process exited: `failure.not_kept` and `failure.fixes_not_written` carry that. |
| `root` | The culprit, when it is a target. On a failed culprit, the entry itself; on `skipped`, the nearest culprit it depends on. |
| `root_file` | The culprit, when it is a file that did not evaluate. Exactly one of `root` and `root_file` is set on a `failed` or `skipped` entry that has a culprit. |
| `more` | On `skipped`: how many culprits other than its own it also reaches. |
| `path` | On a failed culprit: a shortest chain of addresses from a requested target down to it, always whole. On `skipped`: from this target down to its culprit, shortened past five addresses (see `path_elided`). |
| `path_elided` | On a `skipped` entry whose `path` was shortened: how many addresses were left out. The path keeps this target, the first hop and the last two, so its second and third elements are not an edge. Absent otherwise. |
| `selected` | The selector matched it. `false` only on a culprit written because something selected depends on it. |
| `stage` | On a failed culprit: the stage that raised it, `eval`, `spec`, `parse`, `link`, `run`, `cache`, `config` or `cli`. |
| `location` | On a failed culprit: `{file, line, col}`, where in a source file it was raised (`line` and `col` are `null` when it names the whole file); `null` when it names no place. |
| `hints` | On a failed culprit: `[{kind, text}]`, what can be done about it. `kind` is `did_you_mean`, `valid_values`, `declare_tool`, `see_log`, `credential_source` or `other`; `text` is not stable. |
| `causes` | On a failed culprit: what `error` rests on, one line each, outermost first. |
| `truncated` | On a failed culprit: a size cap cut something from its record. |
| `log_replaced` | On a failed culprit: a newer failed run has since filled its failure slot, so the slot's log is no longer this failure's. |
| `streamed` | On a failed culprit: its output reached the terminal as it ran. |
| `error_is_end` | On a failed culprit: `error` only says how its process ended (`exit status 1`); `exit_code` and `timed_out` hold that, typed. |
| `error_without_end` | On a failed culprit whose `error` says how the process ended beside other words: those other words. |
| `boundary` | On a failed culprit: the step of the build it failed in, such as `get_spec`, `link`, `run` or `credentials`; `null` when none applies. More names may be added. |
| `credential_walk` | On a failed culprit that needed a [credential](/docs/concepts/credentials) none of whose sources applies: `{addr, sources, more}`, the walk as `heph auth explain --json` reports it. |
| `failure` | `{log, out, not_kept, fixes, fixes_not_written}`, as [`heph inspect failure`](/docs/guides/failure-outputs#finding-a-failure) prints it; `null` unless it failed running. |
| `outputs` | Not printed by default. Its output files, as `--list-out` prints them. Selecting it downloads a remote hit's outputs. |
| `hashin` | Not printed by default. Its input hash. |

The outcomes:

| Outcome | Means |
|---|---|
| `cached` | No process ran; the result came from a cache (`cache` says which). |
| `ran` | It ran and succeeded. A cache hit whose blobs turned out to be gone is rebuilt and reads as a miss. |
| `failed` | Its own run failed, or resolving it did. |
| `skipped` | It did not run because a culprit it depends on failed (`root` or `root_file` names it). |
| `cancelled` | Ctrl-C, SIGTERM or SIGHUP stopped the run while it was pending. |

`--fields` picks the fields (`+outputs` adds one to the defaults, `--fields
help` lists them) and `--jq` filters the list inside heph, with no `jq`
installed.

### Finding what broke

The culprits are the `failed` entries. `skipped` entries point at them:

```bash title="terminal"
# what broke, and how the selection reached it
heph run //... --jq '.[] | select(.outcome == "failed") | {name: (.addr // .file), path}'
# what each skipped target was waiting on
heph run //... --jq '.[] | select(.outcome == "skipped") | {addr, culprit: (.root // .root_file)}'
```

`skipped` entries are written together once the run returns, after every
other entry, so a culprit always comes before the entries naming it. A reader
that stops at the first failure has read none of them.

A target can get two entries: one that ended `ran` or `cached`, then a
`failed` one when it is blamed as a culprit (a target depending on it failed
on something it declared). Keyed by `addr`, keep the last one.

On stderr, each culprit is boxed once, and a culprit the selection reached
through other targets gets a `reached by:` row showing that path. A long path
is shortened in the box; a culprit's `path` in `--json` always has all of it.
Without the interactive terminal, the run ends with a totals line, `2 failed:
//c:y, d/BUILD +3 more (…) · 4 skipped`, which names at most five culprits;
`--json` has every one.

Each line on stderr has a field in `--json`:

| On stderr | In `--json` |
|---|---|
| A box's header, `✗ //p:t` or `✗ d/BUILD` | An entry with `outcome: "failed"`, named by `.addr // .file` |
| `✗ //t · exit status 1 · heph log //t` after the target's own output | The same entry, with `streamed: true` |
| The box's message | `error` |
| The framed source lines (`d/BUILD:4:5`) | `location` |
| A hint row | `hints[].text` |
| `exit status 1`, `timed out after 1s (its timeout)` | `exit_code`, `timed_out` |
| `reached by: …` | `path` |
| `took down: …` | The `skipped` entries whose `root` (or `root_file`) is this culprit |
| `log replaced by a newer failed run` | `log_replaced: true` |
| `full log:`, `outputs:`, `fixes written:` | `failure.log`, `failure.out`, `failure.fixes` |
| `– //a:root skipped: //c:y failed` | An entry with `outcome: "skipped"`, `root: "//c:y"` |
| `stopped by --fail-fast: …` | The list is left open |

The list is closed with `]` only when it is whole. A `--fail-fast` stop, a
package that could not be evaluated, or a cancel leaves it open, so `jq`
rejects it instead of reading a short list as complete. A failed target does
not, and neither does a BUILD file that did not evaluate when the selection
names only addresses (`heph run //d:t1 //d:t2`): that gets the file's `failed`
entry and a `skipped` entry per address.

### Cancelling

Ctrl-C, SIGTERM and SIGHUP all cancel a `heph run`: the work in flight is
stopped, the summary is printed, and heph exits `130`, with or without
`--json`, even when a failure had already failed the run. A second signal
aborts. A stop made by `--fail-fast` after a failure exits `1`.

### Migrating from output contract 1

`heph version --json` reports `output_contract: 2`. Coming from contract 1:

- The `blocked` outcome is now `skipped`, and `blocked_by` is gone. `root` or
  `root_file` replaces it, and names the nearest culprit rather than the
  failed dependency at the far end of the chain.
- `file`, `root`, `root_file`, `more`, `path` and `selected` are new, and
  `addr` can be `null`.
- Unselected culprits now get an entry; filter on `.selected` to keep only
  what you asked for.
- `skipped` entries come at the end and carry `error: null`.
- A cancelled run exits `130`, where it exited `1`. SIGTERM and SIGHUP used to
  kill heph outright; they now cancel like Ctrl-C.
- `heph inspect failure --json`'s `addr`, `hashin` and `failed_at` may be
  `null`: `addr` for a BUILD file's record, the other two for a failure
  before the run.
- Added without a contract bump, so a reader that ignores unknown fields needs
  no change: `stage`, `location`, `hints`, `causes`, `truncated`,
  `log_replaced`, `streamed`, `error_is_end`, `error_without_end`,
  `path_elided`, `boundary`, `credential_walk`, and the `cache` value `none`.
- A `skipped` entry's `path` is shortened past five addresses (`path_elided`
  says how many are missing). The culprit's own entry still has the whole
  path.

:::note
`--shell`, `--cat-out`, `--list-out` and `--raw` need stdout or the terminal,
so they are refused with `--json`, `--fields` or `--jq` (exit 2). `--copy-out`
and `--output` combine with it. An [entrypoint](/docs/guides/entrypoints) has
no JSON form: `heph run <entrypoint> --json` is refused before anything runs
(exit 2).
:::

## Upload what a failure kept

heph uploads nothing itself. Add a step that uploads failure slots, so the
[`failure_out`](/docs/guides/failure-outputs) traces and reports of a red job
are one click away:

```yaml title=".github/workflows/ci.yml"
- uses: actions/upload-artifact@v4
  if: failure()
  with:
    name: heph-failures
    path: .heph/failures/*/out/**
```

See [Uploading from CI](/docs/guides/failure-outputs#uploading-from-ci) for
one target's slot wherever the home directory is.

## Reuse the cache

The [cache](/docs/concepts/caching) is keyed by input hash, so persisting it
between CI runs turns unchanged targets into instant hits. Cache the heph home
directory (set with [`homeDir`](/docs/reference/configuration#keys)) across jobs
using your CI's caching mechanism, keyed on your lockfiles.

## Live build status (GitHub Actions)

The [GitHub plugin's hook](../plugins/gh.md#reporting-builds-in-github-actions) writes a live status comment on the
pull request under review and a step summary when the command finishes. Load it
from a `ci.hephconfig` overlay so it only activates in CI:

```yaml title="ci.hephconfig"
plugins:
  - url: https://github.com/hephbuild/heph-artifacts-v1/releases/download/v<HEPH_VERSION_URL>/heph-gh-plugin.json
    options:
      hook:
        enable: true
```

```yaml title=".github/workflows/build.yml"
jobs:
  build:
    permissions:
      pull-requests: write   # required for the live PR comment
    steps:
      - uses: actions/checkout@v4
      - name: Build
        env:
          HEPH_PROFILES: ci
          GITHUB_TOKEN: ${{ secrets.GITHUB_TOKEN }}
        run: heph run //... --no-tui
```

See the [GitHub plugin page](../plugins/gh.md#hook-options) for the full options
reference.

## A representative job

```bash title="terminal"
heph run //... --frozen        # build everything; fail on stale codegen
heph run //...                 # run tests / checks
heph validate                  # check targets resolve and .gitignore is current
```
