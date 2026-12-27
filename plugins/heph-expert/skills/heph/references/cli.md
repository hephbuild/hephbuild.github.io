# heph CLI reference

The commands you'll use daily. Source:
`https://hephbuild.github.io/docs/reference/cli.md`.

Two argument forms recur across `run` and `query`:
- a single **target address** — `//cmd/server:bin`
- a **label** followed by a **package matcher** — `test //...` selects every
  target carrying the `test` label under the matcher.

A label matches `[A-Za-z0-9_-]+`. The positional label argument is checked
against that grammar and errors when it isn't a valid label, pointing at `-e`
when the argument contains query syntax (`&&`, `||`, `!`, `(`, `)`, or
whitespace): `-e 'label(lint) && !label(go-lint) && //...'`.

---

## `heph run`

Build and run target(s): resolve, build the dependency graph, run — reusing
cached results when inputs are unchanged.

```bash
heph run <TARGET_ADDRESS>
heph run <LABEL> <PACKAGE_MATCHER>
```

| Flag | Description |
|---|---|
| `--dangerously-allow-all` | Dangerous, use very carefully: run every target of whole packages, whatever each one does (e.g. `//...` runs every package's `build-format`, which rewrites its BUILD files). Renamed from `--allow-all`, which is no longer accepted. Without it `run` refuses, before anything builds, a `-e` expression bounded only by package paths or a negation (`-e '//pkg'`, `-e '//pkg/...'`, `-e '//... && !//vendor/...'`, `-e '!label(slow)'`) and the positional `all <PACKAGE_MATCHER>`. An address, `label()`, `driver()` or `tree_output()` joined with `&&` bounds the expression (`-e '//pkg/... && label(test)'`) and needs no flag; a union (`\|\|`) is bounded only if every branch is. `heph query` never needs it. |
| `--force` | Force execution, ignoring any cached result. |
| `--shell` | Drop into an interactive shell in the target's sandbox instead of running it (bash driver). Bare `--shell` enters the single target the run names (refused for a multi-target selection or a group of 2+). |
| `--shell=ADDRESS` | Enter `ADDRESS` instead: any target the run resolves (a selected target, a group member, or a dependency). The rest builds without a terminal. Unknown/unreached address → warning, no shell, build continues. On its own (`heph run --shell=//a:b`) it is the same as `--shell //a:b`. |
| `--cat-out` | Print output artifacts to stdout. |
| `--list-out` | Print the output file list to stdout. |
| `-e`, `--exclude <ADDR>` | Exclude a target address (repeatable). |
| `--frozen` | Fail if generated output differs from the tree (CI codegen check). |
| `--log-lines <N>` | Trailing log lines shown in a failing target's box (default 1000, at most 256 KiB). A box starts with `… N earlier lines` when the log is longer; when the output already streamed to the terminal (interactive target, `--raw`) the box shows `(output not shown here: N lines · heph log //t)` instead of the tail. Control bytes in the tail are shown escaped. |
| `--keep-failed-sandboxes` | Keep a failed target's sandbox on disk (until its next run) instead of removing it; the failure box prints its path. Global flag. |
| `--json` / `--fields a,b` / `--jq EXPR` | Print one JSON entry per matched target on stdout, in completion order (see below). Exit code and stderr unchanged. Refused (exit 2) with `--shell`, `--cat-out`, `--list-out`, `--raw`, and on an entrypoint (use `--json-out`). |
| `--json-out PATH` | Write the JSON records to `PATH` instead of stdout; for an entrypoint, a record per failed dependency then the entrypoint's own (with the tool's `exit_code`), last. |
| `--param KEY=VALUE` | Bind a param of the one address being run (repeatable; same as `//pkg:t@KEY=VALUE`, no quoting). Refused with a selection, a key given twice, or a key the address binds differently. Value: 1–65,536 bytes, no `"`, control/format char, `${`, or leading `-`. |
| `--endpoint NAME=PORT` | Entrypoint only: override a declared endpoint's default port for this run. |
| `--invocation ID` / `--prepare` | Entrypoint only, for editor/debugger clients: name the invocation sandbox (`[a-z0-9_-]{1,64}`; a live duplicate fails exit 1), and with `--prepare` build everything, print the sandbox/endpoint/source-map/program paths (one record with `--json`) and run nothing. |

`heph run --json` (output contract 2) fields (default unless noted): `addr`
(null for a BUILD file that did not evaluate); `file` (that file's path, null
otherwise — name a record with `.addr // .file`); `outcome`
(`cached`/`ran`/`failed`/`skipped`/`cancelled`); `cache`
(`local`/`remote`/`miss`; `none` for a `cache = False` target that ran;
null when no cache consulted, e.g. `--force`);
`remote` (remote cache name of a `remote` hit); `duration_ms`; `exit_code`
(0 for `ran`, the code for a failed run, null if nothing ran or a signal ended
it); `timed_out`; `error` (one line, null on success and on `skipped`; never what failed after the exit);
`root` / `root_file` (the culprit — a target / a file that did not evaluate;
on a failed culprit itself, on `skipped` the nearest culprit; exactly one set);
`more` (on `skipped`: other culprits it also reaches); `path` (address
chain: requested target → culprit, whole; or skipped target → its culprit,
shortened past 5 with `path_elided` = how many left out); on a failed
culprit also `stage` (`eval`/`spec`/`parse`/`link`/`run`/`cache`/`config`/`cli`),
`location` (`{file, line, col}` or null), `hints` (`[{kind, text}]`),
`causes`, `truncated`, `log_replaced`, `streamed`, `error_is_end`,
`error_without_end`, `boundary`, `credential_walk`;
`selected` (false on a culprit written only because something selected
depends on it); `failure` (`{log, out, not_kept, fixes, fixes_not_written}` as `heph inspect failure`,
null unless it failed running); `outputs` (opt-in, as `--list-out`; downloads
a remote hit's outputs); `hashin` (opt-in, built). Culprits are the `failed`
records; every culprit gets a record even if unselected. `skipped` records are
written in one batch after the run returns, so a culprit precedes the records
naming it. A target can get a `ran`/`cached` record then a `failed` one; keep
the last per `addr`. The list is left without its `]` when `--fail-fast`
stopped the walk, a package could not be evaluated, or a cancel — not for a
failed target. Ctrl-C, SIGTERM and SIGHUP cancel `heph run` and it exits 130
(even if already failed); a `--fail-fast` stop exits 1. From contract 1:
`blocked` → `skipped`, `blocked_by` removed (use `.root // .root_file`),
cancel exited 1. The text failure box shows one box per culprit with a
`reached by:` path row; its first line starts `✗ //p:t` (no `ERROR ` prefix
any more). A process failure whose output streamed to the terminal prints
only `✗ //t · exit status 1 · heph log //t`, no box. `heph run test //... --jq '.[] | select(.outcome ==
"failed") | .addr // .file'` lists what broke.

Examples:
```bash
heph run //cmd/server:bin              # one target
heph run test //...                    # every target labelled "test"
heph run //cmd/server:bin --shell      # debug in the sandbox
heph run --shell=//lib:core //cmd/server:bin  # build server, shell into its dep
heph run build //... -e //vendor/...   # run, excluding a subtree
```

## `heph inspect`

Read-only introspection of the build graph. Nothing executes unless a provider
must run a target to answer the query.

| Subcommand | Prints |
|---|---|
| `heph inspect packages [MATCHER]` | Packages matching a matcher (all if omitted), one per line. |
| `heph inspect labels [MATCHER] [--exact]` | Unique labels declared across targets matching a matcher (all if omitted), sorted, one per line. Read from provider listings by default (fast, may include labels of listed targets that do not exist); `--exact` resolves every target for the exact set. |
| `heph inspect hashin <ADDR>` | The target's input hash — the cache key. Does not run the target. |
| `heph inspect hashout <ADDR>` | Content hash of each output artifact (runs or reads cache). |
| `heph inspect spec <ADDR>` | The raw, unresolved spec a provider returns, as pretty JSON. |
| `heph inspect def <ADDR> [--no-transitive]` | The resolved def (inputs, outputs, sandbox) as pretty JSON; transitive deps applied unless `--no-transitive`. |
| `heph inspect deps <ADDR> [-i/--interactive]` | The ref of each declared input, one per line; `-i` browses the tree in a TUI. |
| `heph inspect failure <ADDR> [--json]` | The target's last recorded failure: `failure: //t (<stage> stage): <message>`, then the slot, `log`, `out`, `fixes` paths, plus `not_kept` / `fixes_not_written` when something failed after the exit. Works for failures before the run (BUILD file eval, parse, missing dep; a target in a broken BUILD file answers with the file's record). Only culprits keep a record: a skipped target prints `null`. Builds nothing; `--json` prints `null` when nothing is recorded. |
| `heph inspect file <PATH>[:LINE] [--explain] [--json]` | The targets attached to a source file (`attach` entries) and the ready-to-paste `heph run` command for each row (`file`/line rows, doc title, `(debug: delve on port 2345)` for an endpoint). `:LINE` keeps the rows that line is in plus file rows. `--explain` lists packages consulted, why each target did/didn't attach, and the cached targets CI runs. `--json`: `{file, line, rows, skipped, with_entries, explain}`; each row has `addr`, `title`, `doc`, `at`, `argv`, `cwd`, `entrypoint`, `cached`, `endpoints`. Unproduced rows go to stderr as `skipped (<code>): …`. A path outside the workspace or not a file exits 1. |
| `heph inspect functions` | Every provider-exposed function, in `heph.<provider>.<fn>` form. |

Typical debugging sequence: `hashin` (what's in the key) → `deps` (the edges) →
`def`/`spec` (resolved vs raw) → `run --shell` (reproduce in the sandbox).

## `heph query`

Print the address of every matched target, one per line. Same address /
label+matcher forms as `run`, plus `-e` to exclude. Good for scripting and for
previewing what a matcher selects before running it. `-e` accepts query
expressions including `label()`, `driver()` (whole name, case-sensitive) and
`tree_output()`. `--candidates` prints targets as providers list them without
resolving each one: faster, but may include targets that do not exist.

```bash
heph query //...
heph query test //cmd/...
heph query //... -e //vendor/...
```

## `heph validate`

Validate all targets: link the graph and check codegen outputs (including
`copy` output conflicts — overlapping or contained paths between different
targets).

```bash
heph validate                 # whole workspace
heph validate <PACKAGE_MATCHER>
heph validate --json          # {problems, warnings}; still exits 1 on a problem
```

Each problem is reported once. `--json` problems are objects with `heph run
--json`'s failure fields plus `check` (`link`, `codegen_overlap`, `gitignore`,
`listed_facts`, `shadowed_check`); read the message from `.problems[].error`.
A workspace with no codegen target and no heph `.gitignore` block passes the
`.gitignore` check.

## `heph session`

Watch heph runs going on in other terminals. Every run records a **session**
under `~/.heph/sessions/`; these commands only read it (never cancel, signal or
clean up). Docs: `https://hephbuild.github.io/docs/guides/sessions`.

| Subcommand | Does | Exit |
|---|---|---|
| `heph session list [--all] [--json]` | One row per session of this workspace (`--all`: every workspace), live first: ID, WORKTREE, COMMAND, STATE, EXIT, PROGRESS, NOW. | 0 |
| `heph session show <id> [--json]` | The progress view printed once, then "Stuck on": lock waits naming the holding session, resource waits, waits for a remote cache's credential, targets running over 30s, and a `Next:` command. | 0 |
| `heph session attach <id>` | Follow the session live, always on the dashboard (no line view, Esc does not leave it, `-D` not accepted; a `gc` session, which has no dashboard, shows its line); `q`/Ctrl-C detaches without cancelling it. After the session ends the view holds with an ended notice (how, and how long ago) until `q`/Ctrl-C. Line form without a terminal, which exits at the end. | the session's end (0, 1 or 130), on quit after the end; 0 on detach |
| `heph session inflight <id> [--json]` | Ask a running session for its in-flight report (open work); waits 5s. | 0 |

- `<id>`: full id, a live session's pid, or a unique prefix/suffix. Prefer the
  last 4–5 characters or the pid — ids start with the start time.
- The line backend prints `heph: session <id> (heph session attach <id>)` on
  stderr at start.
- STATE: `running`, `waiting` (every open target on a lock, resource or
  cache-credential wait),
  `quiet` (no event past `--stall-notice`, 60s when off — not a verdict),
  `ok`/`failed`, `lost` (died without recording its end), `unknown` (newer
  format).
- Every error of `heph session` itself exits **1** (130 on cancel), with its
  reason on stderr. `attach` mirrors the session's end as 0, 1 or 130; any
  other recorded code (an older heph's) mirrors as 1 and is named on stderr
  (`heph: session <id> exited N; exiting 1`).
- Agents: read `list --json` / `show --json`. Use `blocked_on` and `progress`,
  not `now` (human text); `blocked_on[].kind` is `lock`, `admission` or
  `credential` (waiting for a remote cache's credential); `last_event_unix_ms` is the stable "gone silent"
  signal. `show --json` has `next: {kind, command, argv, cwd, reason}` — run
  `argv` in `cwd`; `command` is display text.
- A run waiting on another run's lock names it: `held by session <id> (pid N)`.
- Off: `HEPH_NO_SESSION=1`, or `heph run --raw`. A target that runs heph should
  set `HEPH_NO_SESSION=1` in its `env`.

## `heph tool`

Maintenance subcommands operating on the workspace or local cache.

| Subcommand | Does |
|---|---|
| `heph tool gc` | Garbage-collect the local cache (`.heph/cache`): remove artifacts no longer reachable from any current target, then return the cache database's free space to the filesystem (the first run on a cache from an older version rewrites the database once — minutes on a large one). Also deletes outputs a rebuild replaced; while another heph runs, only those of entries last rebuilt over a day ago. Resolves specs, so providers may run. |
| `heph tool clean <TARGET_ADDRESS>` / `heph tool clean <LABEL> <PACKAGE_MATCHER>` / `heph tool clean -e <EXPR>` | Remove every cached revision of the selected target(s) — all of them, regardless of `history`, whether or not the target still exists. Selection required (no whole-cache default, so a bare `heph tool clean` prints help); `all <PACKAGE_MATCHER>` selects by package without a label, same as `query`. `heph tool clean all //...` clears the entire local cache. Waits for runs using an entry. Exits 1 if an entry could not be deleted (e.g. written by a newer heph: clean it with that version); the others still go, and `--json` still prints its record. Needing this regularly on an unchanged target usually means that target under-declares an input — fix the target, don't make `clean` routine. |
| `heph tool codegen gitignore [PACKAGE_MATCHER]` | Write/refresh the managed heph block in the root `.gitignore` with all `codegen = "copy"` outputs. Idempotent; a matcher rebuilds only that subtree's lines. |
| `heph tool config-schema` | Print the JSON Schema (draft 2020-12) of `.hephconfig`, `.hephconfig2` and profile files (`<name>.hephconfig`), for yaml-language-server completion/validation: `heph tool config-schema > tools/hephconfig.schema.json`. Comes from the binary (a pinned workspace gets the pinned version's schema); reads no config, runs outside a workspace. No published URL. Treat the document as opaque (layout, `$defs` names, descriptions not stable). Flags numbers in text fields (`version: 1.10` loads as `1.1` — quote it); looser than heph on plugin `options`, profile merges, `key: ~`. |
| `heph tool completions <SHELL>` | Emit a shell completion-registration script, e.g. `source <(heph tool completions zsh)`. |

## `heph version`

Print the heph version string and exit.

## Exit codes

Every command: `0` success; `1` any failure (a target, heph's own error, a
missing target, a `--jq` filter that failed); `2` usage error before anything
runs (unknown flag, unknown `--fields` name, refused output flag); `130`
cancelled (Ctrl-C/TERM/HUP reached heph).

- Entrypoints: `0` when the tool exits 0, `130` when heph was cancelled, else
  `1`; the tool's status is on stderr as `✗ //t · exit status: N` or
  `✗ //t · killed by signal N (NAME)` (stable format). Only `heph run --raw`
  is transparent: heph exits with the tool's code or dies of its signal.
  Older releases passed the code through in every mode and used `125`.
- `heph query <exact addr>` and `heph inspect <cmd> <addr>` on a target that
  does not exist print `[]`/`null`, then exit 1 with `error: no target …`.
  `[]` + exit 0 = exists, nothing to list. `inspect deps --json` sets
  `missing` on each dep that resolves to no target (null otherwise).

## Installation

```bash
curl -fsSL https://hephbuild.github.io/install.sh | sh
```
