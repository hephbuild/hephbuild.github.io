---
title: "Failed targets"
sidebar_position: 4
description: Keep traces, screenshots and reports from a failed target, keep a fixer's fixes when it fails, and find them afterwards.
---

# Failed targets

A failing target can leave behind what you need to fix it: its log, the
diagnostics only a failed run produces (test traces, screenshots, a junit
report), and the fixes a fixer made before it gave up. heph keeps all three in
the target's **failure slot**.

```python title="BUILD"
target(
    name = "e2e",
    driver = "bash",
    run = "npx playwright test",
    failure_out = {"report": ["test-results/", "playwright-report/"]},
)

target(
    name = "lint_fix",
    driver = "bash",
    codegen = "in_place",  # fixes are written back even when eslint exits 1
    deps = {"src": glob("*.ts")},
    out = glob("*.ts"),
    run = "eslint --fix $SRC_SRC",
)
```

## The failure slot

Every failed target gets a slot at `<home>/failures/<addr-key>/`
(`.heph/failures/…` by default). It can hold:

| Part | What | Written when |
| --- | --- | --- |
| `log.txt` | The run's full process log | The run wrote output (never for a [credential](/docs/concepts/credentials) target) |
| `out/` | The `failure_out` matches | The run exited non-zero and a declared path matched |
| `fixes.txt` | Every path an `in_place` write-back changed, one per line | Fixes were written back on failure |
| `diagnostic.json` | The failure itself: its message, stage, location, hints and causes | Every recorded failure (never for credential material) |

A target that fails **before it runs** gets a slot too, with no log: a
definition that does not parse, a missing dependency, a BUILD file that does
not evaluate. A BUILD file's slot belongs to the file, not to a target, and is
cleared once a target of a package it reached resolves again.

A run that wrote nothing keeps no `log.txt`, and its box shows no `full log:`
or `log:` row.

There is one slot per target, with no history:

- The next failure of the same target replaces the whole slot.
- The slot is cleared when the target next resolves, on a cache hit or when
  its next run starts. A passing run leaves no slot behind.
- `heph tool gc` drops slots older than 7 days; change the age with
  `--failure-max-age-days`. See [Failure logs](/docs/concepts/caching#failure-logs).

In CI or a pipe, heph prints a failure's box on stderr the moment it fails,
with the tail of its log and where each part is:

```text
✗ //web:e2e · exit status 1
    ╭─[log · 43 lines]
    │ … 42 earlier lines
 43 │ 3 failed, 41 passed
    ╰────
  full log: /ws/.heph/failures/web_e2e-…/log.txt
  outputs: /ws/.heph/failures/web_e2e-…/out
  log: heph log //web:e2e
```

An interactive run draws the same boxes in its end-of-run report, without
paths into heph's home: `full log: heph log //web:e2e`. The last row is the
command that prints the log, or `log: none kept` when there is none (with the
reason when heph knows it, as in `log: none kept (credential material)`). A log whose slot
was since removed reads `log cleared (a later run, gc or clean removed it);
re-run to regenerate`; one a newer failed run replaced reads `log replaced by
a newer failed run`.

A box for a failure in a BUILD file frames the offending lines, with a marker
under the spot, and adds hint rows (`did you mean …`) when heph has them. A
culprit reached through other targets gets a `reached by:` row, and the
targets it stopped a `took down:` row.

Row labels (`full log:`, `outputs:`, `took down:`, `fixes written:`, …) and
their order are stable; the whitespace around them is not. To read failures
from a script, use [`heph run --json`](/docs/guides/ci#machine-readable-results)
instead.

The `[log]` section shows the last lines of the log: 1000 by default, at most
256 KiB, set with `heph run --log-lines N`. When the log has more lines, the
section starts with `… N earlier lines`. Control characters in the log are
shown escaped (`\x1b`, `\r`) rather than sent to your terminal; colours are
kept when the box is printed to a terminal.

Unicode characters that reorder or hide text (bidi controls, `U+2028`,
`U+FEFF`) are escaped too (`\u{202e}`).

When the target's process ran on your terminal (an interactive target, or
`--raw`) and failed there, heph prints one line right after its output and no
box, since you just saw it:

```text
✗ //web:e2e · exit status 1 · heph log //web:e2e
```

A failure after such a run (storing its outputs, say) still gets a box, with a
pointer in place of the log:

```text
(output not shown here: 42 lines · heph log //web:e2e)
```

:::note Migrating a CI log scraper
heph used to print a failure's first line as `ERROR ✗ //web:e2e`. It now
starts with `✗`. Match `^✗ ` instead of `^ERROR`, or read `heph run --json`.
:::

## Keeping the failed sandbox

The slot outlives a failure; the sandbox the run failed in does not. Once the
slot is filled (and any `in_place` fixes are written back), the sandbox is
removed, just like after a passing run.

To keep it on disk for inspection, pass `--keep-failed-sandboxes`:

```bash title="terminal"
heph run //web:e2e --keep-failed-sandboxes
```

A kept sandbox stays until the target's next run, and it does not count
against the [`sandbox` resource pool](/docs/concepts/resources). A
[credential](/docs/concepts/credentials) target whose outputs are credential
material has its sandbox removed even with the flag.

By default the sandbox is removed and the box says nothing about it. Otherwise
its `sandbox:` row says what happened:

| Line | When |
| --- | --- |
| `sandbox: <path> (kept)` | With `--keep-failed-sandboxes` |
| `sandbox: removed (credential material)` | Credential material, with the flag |
| `sandbox: left (run abandoned after timeout)` | The run didn't stop after its [`timeout`](/docs/plugins/exec#timeouts) |

There is no `sandbox:` line when the run had no sandbox (for example a
`template` or `fs` target, or a failure before the driver ran).
`heph inspect failure` reports only the slot, never the sandbox.

:::note
If heph cannot fill the slot (for example, the failures directory is not
writable), the box still shows the log's tail, but the full log is removed with
the sandbox unless you passed `--keep-failed-sandboxes`.
:::

## Keeping diagnostics with `failure_out`

`failure_out` on an [`exec`/`bash`](/docs/plugins/exec) target lists files to
keep when the run fails. It has the same shape as `out`: a string, a list, or a
dict of group to list. Paths are relative to the package and may be globs.
Groups only name the paths in the BUILD file; the slot does not split by group.

- **Kept only when the process failed.** It must have exited non-zero,
  including when killed by a signal or stopped by its
  [`timeout`](/docs/plugins/exec#timeouts). Nothing is kept after a cancellation
  (fail-fast, Ctrl-C), a failure before the process ran (sandbox, credentials,
  runner), or under `--shell`. A passing run pays nothing.
- **Layout mirrors the workspace.** A match lands at
  `out/<workspace-relative path>`, so relative links inside a report still
  work:
  `npx playwright show-report .heph/failures/<addr-key>/out/web/playwright-report`.
- **A path that matches nothing is skipped**, not an error.
- **Files are copies.** Editing a file in the slot changes nothing else. Empty
  directories are not kept.
- **Symlinks don't escape the sandbox.** A link pointing outside it is not
  followed.
- **Never written into the tree.** A `failure_out` path that falls inside an
  `in_place` output lands only in the slot.
- **No size cap.** A suite that records video can fill the slot with
  gigabytes. Declare only what you need.

These paths are refused when the BUILD file is parsed:

- a path with a `..` segment;
- an absolute path;
- the package root itself: `.`, an empty path, or a pattern of only `*` and
  `**` (such as `**`). Name what to keep instead, such as `test-results/`.

An [entrypoint](/docs/guides/entrypoints) refuses `failure_out` altogether:
what it wrote is already where it wrote it.

:::warning
heph does not filter `failure_out`. Whatever you list is kept, even for a
target whose outputs are credential material. Keep secrets out of it.
:::

## Fixes written back on failure

A `codegen = "in_place"` target writes its fixes back even when the tool exits
with a code from 1 to 127, and the target still fails. A fixer like
`eslint --fix` with unfixable errors left keeps the fixes it could make.
`codegen = "in_place_on_success"` opts out: a failed run writes nothing back.

| Run ends with | `in_place` | `in_place_on_success` |
| --- | --- | --- |
| Exit 0 | Written back | Written back |
| Exit code 1–127 | Written back; the target still fails | Nothing written |
| Exit code 128 and above | Nothing written: counts as a signal | Nothing written |
| Killed by a signal, or a `timeout` | Nothing written | Nothing written |
| Cancelled, or failed before the process ran | Nothing written | Nothing written |
| `--frozen` | Nothing written, and no diff | Nothing written |
| `--shell` | Nothing written | Nothing written |

A shell reports a killed child as 128 plus the signal number (137 for an OOM
kill), and a fixer cut off mid-write can leave a half-written file, so heph
writes nothing back after any of these. If an `in_place` source changed while
the target ran, nothing is written either.

The failure box names what was written, and how to undo it:

```text
  fixes written, target still failed (re-run to verify; codegen = "in_place_on_success" opts out):
    web/a.ts
    web/b.ts
  restore with (takes the index version; uncommitted edits to these files are lost):
    git -C /ws --literal-pathspecs checkout -- web/a.ts web/b.ts
```

Past ten files the box shows the first ten, and the full list is in the slot's
`fixes.txt`. When nothing was written, the box says why:

```text
  fixes not written: killed by signal 9; nothing was written, re-run
  fixes not written: exit 137 (128+, treated as a signal); nothing was written, re-run
  fixes not written: an in_place source changed while the target ran; nothing was written, re-run
  fixes not written: --frozen checks the tree, it never writes it
  fixes not written: the write failed: <the write's error>
```

The last one is a write-back that failed, such as a write error.

:::warning
The restore hint puts back the index version of each file. Any edit you had
not staged in those files is lost.
:::

:::tip
Use `in_place_on_success` for a tool that rewrites a file through a temporary
copy and can fail halfway (`cmd < "$f" > "$f.out"; mv "$f.out" "$f"`). With
`in_place`, the empty or partial file it leaves behind is written over your
source when it exits 1.
:::

### What failed after the process exited

Some things can still go wrong once the process has exited: the
`failure_out` matches could not be kept, or the write-back wrote nothing.
heph reports each of these on a line of its own, naming the target. When
the target's output streamed to the terminal as it ran, these lines come at
the end of the run, and no box is repeated:

```text
✗ //t · failure_out not kept: <why>
  this run's failure_out is lost; its log: heph log //t
✗ //t · fixes not written: the write failed: <the write's error>
✗ //t · sandbox: /ws/.heph/sandbox/p/__target_t (kept)
✗ //t · kept: report/ (1 file) · heph inspect failure //t
```

The `sandbox:` and `kept:` lines say what the run kept: the sandbox under
`--keep-failed-sandboxes`, and the kept `failure_out` matches.

In a failure box, the same facts are rows of their own, after `outputs:`
and before `log:`:

```text
✗ //t · exit status 1
  go vet found 2 issues
  failure_out not kept: <why>
  fixes not written: the write failed: <the write's error>
  log: heph log //t
```

They are never part of the failure's message, or of its `--json` `error`
and `causes`. `--json` carries them in fields of their own (see
[Finding a failure](#finding-a-failure)).

An `in_place` transform must be **idempotent**: running it over its own output
changes nothing. heph relies on it to make the next run over the fixed tree a
cache hit. See [Codegen](/docs/concepts/codegen#in_place--rewrite-existing-sources).

## Finding a failure

`heph inspect failure` prints a target's last recorded failure: what went
wrong, at which stage, and where its slot kept each part. It reads the slot and
builds nothing:

```bash title="terminal"
$ heph inspect failure //web:e2e
failure: //web:e2e (run stage): exit status 1
slot: /ws/.heph/failures/web_e2e-…
log: /ws/.heph/failures/web_e2e-…/log.txt
out: /ws/.heph/failures/web_e2e-…/out
```

A failure before the run adds `location:` and `hint:` lines when it has them,
and `run: never (it failed before running)`.

What failed after the exit gets a line each, last: `failure_out not kept:
<its error>`, and `fixes not written: <cause>`, followed by `: <detail>`
when there is one.

`--json` prints one object. Paths are absolute, and an absent part is `null`:

```json
{
  "addr": "//web:e2e",
  "file": null,
  "slot": "/ws/.heph/failures/web_e2e-…",
  "stage": "run",
  "message": "exit status 1",
  "location": null,
  "hints": [],
  "causes": [],
  "truncated": false,
  "message_is_end": true,
  "message_without_end": null,
  "hashin": "…",
  "failed_at": 1762790400000,
  "log": "/ws/.heph/failures/web_e2e-…/log.txt",
  "log_lines": 212,
  "log_replaced": false,
  "out": "/ws/.heph/failures/web_e2e-…/out",
  "not_kept": null,
  "fixes": null,
  "fixes_not_written": null
}
```

| Field | Meaning |
| --- | --- |
| `addr` | The target; `null` when the record is a BUILD file's. |
| `file` | The workspace-relative BUILD file that did not evaluate; `null` for a target. |
| `stage` | `eval`, `spec`, `parse`, `link`, `run`, `cache`, `config` or `cli`. Never `null`. |
| `message` | What went wrong, on one line. Its wording is not stable. |
| `location` | `{file, line, col, stale}` where in a source file it was raised; `null` when it names no place. See [Where a failure points](#where-a-failure-points). |
| `hints` | `[{kind, text}]`: what can be done about it. |
| `causes` | What `message` rests on, one line each, outermost first. |
| `truncated` | A size cap cut something from the record. |
| `message_is_end` | `message` only says how the process ended (`exit status 1`). |
| `message_without_end` | The message's other words, when it says how the process ended beside them. |
| `boundary` | The step of the build it failed in, such as `get_spec`, `link`, `run` or `credentials`. More may be added. |
| `credential_walk` | When none of a needed [credential](/docs/concepts/credentials)'s sources applies: `{addr, sources, more}`, as `heph auth explain --json` reports the walk. |
| `hashin` | The input hash of the run that failed, which may no longer be the target's. `null` for a failure before the run. |
| `failed_at` | Milliseconds since the Unix epoch. `null` for a failure before the run. |
| `log`, `log_lines` | The full log and its line count; `null` when there is no log. |
| `log_replaced` | A newer failed run filled the slot while it was read, so `log` is that run's. |
| `out`, `fixes` | The `failure_out` matches and the `fixes.txt` list. |
| `not_kept` | Why the `failure_out` matches were not kept: the error as a list of strings, outermost first. `null` when they were kept, or there were none to keep. |
| `fixes_not_written` | `{"cause", "detail"}`: why the `in_place` write-back wrote nothing. `null` when it wrote, or had nothing to write. |

`cause` is one of:

| `cause` | Means |
| --- | --- |
| `signal` | The process was killed by a signal. |
| `high_exit` | It exited with code 128 or above, treated as a signal. |
| `moved_source` | An `in_place` source changed while the target ran. |
| `frozen` | `--frozen` checks the tree and never writes it. |
| `write_failed` | The write-back itself failed. |
| `unknown` | A cause this heph does not know, or a record that kept none. |

`detail` is what the refusal or the failed write said, as a list of strings,
outermost first; `null` when it said nothing. The wording of `not_kept` and
`detail` is not stable; match on `cause`.

A target in a BUILD file that did not evaluate has no slot of its own: `heph
inspect failure //d:t` answers with the file's record (`addr` is `null`,
`file` is `d/BUILD`, `stage` is `eval`).

Only a **culprit** keeps a record. A target skipped because a dependency
failed has none; the run's own [`--json`](/docs/guides/ci#machine-readable-results)
carries its `root` and `path`. With no recorded failure (the target never
failed, was skipped, or passed or hit the cache since):

- the text form prints `no failure recorded for <addr> (skipped targets keep
  no record; the run's --json carries root and path)` on stderr and exits 1;
- `--json` prints `null` and exits 0.

A script or an agent reads "no failure" as `null`; a non-zero exit means the
command itself failed. A target that does not exist is such a failure:
`--json` still prints `null`, but exits 1 with `error: no target …` and
suggestions on stderr. A failure still recorded for a target deleted since
prints as any other.

A target that failed before its process ran has no log, and running it again
would not produce one. `heph log` says so instead of pointing at a rerun:

```bash title="terminal"
$ heph log //d:t
heph: //d:t failed while d/BUILD was evaluated; it never ran. See `heph inspect failure //d:t`
```

## Where a failure points

When a target fails because of how it was declared, heph points at the
declaration. `location` is `{file, line, col, stale}`: the file relative to the
workspace, `line` and `col` 1-based, `col` counted in characters.

| The failure | `location` points at |
|---|---|
| An unknown option, or an option with the wrong type | that option |
| A `deps` entry that no target defines | the `deps` option |
| A `driver` that is not registered | the `driver` option |
| Any other declaration failure | the `target()` call |
| A failure while running or caching | nothing (`null`) |

A missing dependency names the option in its message too:

```text title="terminal"
//c:x depends on //d:gone, which no provider defines (`deps`, declared at c/BUILD:2:5)
```

A target declared by a macro points into the macro, so `file` can be the
`.bzl` or `.star` file rather than the BUILD file that called it.

Targets from an external plugin's provider, and options rejected by an external
plugin's driver, point at the declaring call rather than at the option.

If the file changed after heph evaluated it (edited, no longer parses, or
deleted), `location` is the call as it was evaluated, `stale` is `true`, and the
message ends with `(file changed since evaluation)`. A missing dependency says
it inside its parenthesis instead:
``(`deps`, declared at c/BUILD:2:5, file changed since evaluation)``.

## Uploading from CI

heph uploads nothing. Add a step that uploads the slots:

```yaml title=".github/workflows/ci.yml"
- uses: actions/upload-artifact@v4
  if: failure()
  with:
    name: heph-failures
    path: .heph/failures/*/out/**
```

The glob assumes the default `.heph` home. To upload one target's failure
wherever the home is, read the path from `heph inspect failure --json`:

```yaml title=".github/workflows/ci.yml"
- id: e2e_failure
  if: failure()
  run: echo "out=$(heph inspect failure --json //web:e2e | jq -r '.out // empty')" >> "$GITHUB_OUTPUT"
- uses: actions/upload-artifact@v4
  if: failure() && steps.e2e_failure.outputs.out != ''
  with:
    name: e2e-failure
    path: ${{ steps.e2e_failure.outputs.out }}
```

There is no command that lists every recorded failure. Ask per target, or glob
the slots.

## Caching

Nothing about failure outputs affects a cache key. `failure_out` is not part of
the target's definition hash, and `in_place`, `in_place_on_success`, `copy` and
no codegen all hash the same. What a failure keeps never enters the cache. Fixes
written back are ordinary edits to your tree, hashed as inputs on the next run.

## Upgrading

- **`in_place` now writes back on failure.** Every existing `codegen = "in_place"`
  target writes its fixes back after an exit code from 1 to 127, including the
  Go plugin's `lint` and `format` targets. Switch to `in_place_on_success` to
  keep the previous behaviour.
- **One rebuild per `exec`/`bash` codegen target.** Every `exec` or `bash`
  target with a `codegen` field runs again once on the first build after
  upgrading.
- **Rebuild plugins.** Plugins must be rebuilt against the new plugin ABI
  (0.21.0); heph refuses one built against 0.20.
- **Downgrading can lose a slot.** An older heph deletes a slot that has `out/`
  or `fixes.txt` but no `log.txt`.
- **Failures recorded by an older heph are not shown.** After upgrading,
  `heph inspect failure` and `heph log` ignore a slot an older heph wrote. It
  is still cleared or replaced by the target's next run, and `heph tool gc`
  removes it. Going back to an older heph, the same holds the other way.
