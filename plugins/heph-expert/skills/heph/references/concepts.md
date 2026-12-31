# heph concepts

The mental model behind heph. Source pages under
`https://hephbuild.github.io/docs/concepts/`.

## Contents
- [Targets & the DAG](#targets--the-dag)
- [Dependencies](#dependencies)
- [Sandbox](#sandbox)
- [Caching](#caching)
- [Scratch caches](#scratch-caches)
- [Reproducibility](#reproducibility)
- [Codegen](#codegen)
- [Runners](#runners)

---

## Targets & the DAG

A **target** is the unit of work: a name, a set of declared inputs, and the
action that turns those inputs into outputs. Targets are addressed by a
`//`-prefixed path, e.g. `//app:server`, `//lib/auth:lib`, `//proto:api`.

Edges between targets form a directed acyclic graph. heph walks it bottom-up: a
target runs only once all its dependencies have produced their outputs.
Independent targets run concurrently across all cores.

| Term | Meaning |
|---|---|
| `target` | A named, cacheable unit of work. |
| `hashin` | The hash of a target's complete inputs (the cache key). |
| `cache hit` | A `hashin` already present in the cache. |
| `sandbox` | The isolated directory an action runs in. |

Rule of thumb: keep targets small and explicit. The finer the graph, the more
heph can cache and parallelize.

## Dependencies

A dependency is an edge: one target consuming another's outputs. Edges define
both **order** (a target runs only after its deps produce outputs) and **data
flow** (those outputs are made available to the dependent).

Declare an edge by referencing another target's address, or by the value
returned from `target()` — which *is* its address:

```python title="BUILD"
lib = target(name = "lib", driver = "bash", run = "go build -o $OUT .", out = "lib")

target(
    name = "image",
    driver = "bash",
    deps = ["//assets:bundle", lib],   # address string OR the returned handle
    run = "...",
    out = "image",
)
```

Outputs may be split into named **output groups**; a dependent can select a
single group with the `|group` selector (`//app:compile|bin`) so it doesn't
rebuild when an unrelated group changes. *How* a dep's files are surfaced is the
driver's job — the exec driver exposes each group via `$SRC_<group>` inside the
sandbox.

Every input must be declared. A workspace file a target didn't list isn't in the
sandbox, so reading it by relative path fails.

## Sandbox

Every target runs in a **sandbox**: its own directory, holding only its declared
inputs, with only the environment it declares.

Why isolate: it keeps the input hash *honest*. If a target could read an
undeclared file, that file would change the output without changing the hash —
and the cache would hand back a stale, wrong artifact.

**Host files.** heph reuses a result until a declared input changes, so set
`cache = False` on a target that reads an absolute host path. OS-level isolation
is on the roadmap.

**Assembly mode.** By default heph materializes (copies) declared inputs into
the sandbox. For large input sets that copy can dominate, so heph can instead
present inputs through a FUSE overlay — opt-in via the `fuse` block in
`.hephconfig` (`true | false | auto`; `auto` decides per target). Contents are
identical either way; only how the files get there differs.

**Output collisions.** Two inputs in each other's way fail the target with
`output collision: …`, whatever their order: two targets bringing one path (even
with the same bytes), two outputs of one target disagreeing on a path's
executable bit or symlink destination, or one input bringing a file/symlink at a
path and another something below it (`lib -> usr/lib` and `lib/x`). Fix: exclude
the path from a glob, depend on one output group, or move files with `relocate`.
Checked only when the target executes, so a cached result is still served.

**Inspecting.** When a target fails, step inside with
`heph run <addr> --shell` (bash driver): you get the exact inputs, tools and
env, can list `$SRC_*`, and re-run the command by hand.

## Caching

heph caches at the granularity of a target. Before running, it hashes the
target's complete inputs into one digest; if that digest is already cached, the
stored output is returned — a **cache hit**.

**What goes into the hash:** sources, dependencies' outputs, the tools used, the
environment, and the target definition itself. Change any ⇒ digest changes ⇒
re-run. Identical ⇒ cached bytes, locally or in CI. A cache hit is only
as good as the declared inputs, and only trusted machines should write to a
shared cache.

**Fixed-point caching:** a target whose inputs equal its outputs reaches a fixed
point — re-running produces the same digest, so it's a hit and never executes
again. This is what makes idempotent `in_place` codegen (e.g. a formatter) free
to re-run once the tree is already formatted.

**Per-target control** lives on the driver. The exec driver's `cache` field is a
bool or `{enabled, remote, key_on, history}`.

**What dependents are keyed on:** `cache.key_on` is `"output"` (default: the
target's real output, so it must have run or be cached before a dependent can be
looked up) or `"inputs"` (its own input hash, known without running it).
Independent of `remote`. A target whose files only work on one machine wants
`cache = {"remote": False, "key_on": "inputs"}`: a machine whose dependents are
in the remote cache then never runs it. It still runs before anything that needs
its files. Only for a target whose output is fully decided by its hashed inputs —
heph does not check, and dependents silently keep stale results otherwise.
Refused with `enabled: False`, a codegen output, `runtime_deps` / `runtime_env` /
`runtime_pass_env`, on a target used as a runner, and under a runner whose config
has `runtime_pass_env`. Default on `nix` targets pinned to a full commit.
`heph inspect hashin --inputs <addr>` marks such deps `keyed_on=inputs`.

**In-memory cache:** within a run, results are also kept in memory; size it with
the `memCache` block (`capacityBytes: 0` disables it).

**Filesystem scan cache:** workspace file scans (glob expansion, package
discovery) are cached across runs, validated against file/directory metadata —
edits always trigger a re-scan. Transparent, no configuration. To rule it out
while debugging, set `HEPH_DEBUG_CACHED_WALKER=0` (every scan reads the
filesystem directly).

**Reclaim space:** a target's revisions beyond its configured `history` count
are trimmed automatically at the end of the run that writes the new one — no
action needed. `heph tool gc` sweeps everything else no longer reachable from
any current target (removed targets, orphaned entries), then gives the cache
database's (`cache.db`) free space back to the filesystem. heph also reclaims
that free space by itself at the end of a run that removed entries (at most
hourly, sooner when free space is large, a few seconds per run). A cache from
an older heph version only does so once converted: the first `heph tool gc`
rewrites the whole database (minutes on a large one; other heph processes'
cache writes wait), and skips it when the disk lacks room for the copy.
`gc` also deletes outputs a rebuild (e.g. `--force`) replaced; while another heph
runs on the cache directory (a `heph run` server included), only those of entries
last rebuilt over a day ago. Re-run it once that heph has ended to free the rest.

**Several runs at once:** processes can share one cache directory. One target is
built by one process at a time; a rebuild never waits for runs using the previous
output, and each run keeps the output it started with. If that is deleted
meanwhile the run fails with `changed or was removed by another heph process …
re-run`: re-run it. Upgrade every heph sharing a cache directory together: beside
an older one, runs can still wait on each other forever.

**Remote buckets:** heph never deletes remote objects. Bound the size with a
lifecycle rule that expires by age; a missing object is just a miss.

## Scratch caches

A **scratch** is a directory a target declares, keeps between runs, and
shares with every target that references it — the one thing in a sandbox
that is neither an input nor an output. It's for a tool that already
maintains its own content-addressed cache (a compiler cache, a package
download cache, a registry blob store), never for durable state.

The contract: **a target's outputs must be identical whether its scratch is
warm, cold, or absent.** It never enters `hashin`, so it can never invalidate
anything — changing its settings rebuilds nothing, deleting it costs only
time. Prove the contract with `heph --no-scratch inspect hashout <addr>` and
compare against the ordinary hash.

```python title="BUILD"
target(
    name    = "gocache",
    driver  = "scratch",
    path    = ".cache/go-build",   # optional; omit for env-var-only
    env     = "GOCACHE",           # defaults to SCRATCH_<NAME>
    access  = "shared",            # "exclusive" (default) | "shared"
    version = "",                  # what the contents depend on, beyond the addr
    remote  = False,               # may travel through the remote cache
)

target(name = "build", driver = "bash", scratch = ["//build:gocache"], ...)
```

| Field | Meaning |
|---|---|
| `path` | Mount point inside a consumer's sandbox, relative to its cwd. Optional — omitting it means nothing is placed in the tree, so no output can collect it and no dependency can be shadowed by it. |
| `env` | Env var a consumer reads the absolute path from. Point it at the tool's own variable (`GOCACHE`, `CCACHE_DIR`). |
| `access` | `"exclusive"` (default, one consumer at a time, cross-process) or `"shared"` (concurrent — only for a cache safe under concurrent access *by construction*). |
| `version` | The whole identity beyond the address. heph never guesses; state what the cache depends on (`heph.core.os() + "/" + heph.core.arch()`, a toolchain version, …) or leave empty for a portable cache. |
| `remote` | May be pulled/pushed through a configured remote cache. |
| `max_size` | Size cap, e.g. `"10GiB"`; over it the cache is dropped whole rather than trimmed. |

`heph tool scratch ls / head <addr> / path <addr> / rm <addr>|--all / push
--all / pull --all` inspect, reclaim, and publish caches. `head` explains
which lineage a build would restore from and why — the go-to when a branch
starts unexpectedly cold. `.hephconfig`'s `scratch.scope` /
`scratch.restoreScopes` control per-branch lineages (`${git:branch}` resolves
automatically); `heph tool gc --scratch-max-size` / `--scratch-max-age-days`
sweeps by size and age.

`push` uploads to every writable remote cache. A failed upload doesn't stop the
others: `push` exits 1 and names each cache that didn't get the snapshot. After a
partial or interrupted push, the next `push` publishes to every cache again, even
with unchanged contents.

`push`, `pull` and `head` acquire a remote cache's `credential:` themselves; a
build acquires it for a cold `remote = True` scratch even when the target uses
no remote cache (`cache = False`, `--force`), and starts cold if it can't.
When a credential fails: `push` uploads to the other writable caches, then exits
1; `pull` reports `failed` if no other cache has a snapshot but exits 0 (check
`outcome` with `--json`); `head` lists the cache as `not consulted`
(`caches_off` with `--json`). A target the credential needs that fails to build
is different: it fails the build, and all three commands exit 1 with its error.

A mounted scratch (`path` set) must not sit under a broad output glob in the
same package — `out = "**/*"` beside a mount fails at pack time, naming the
mount. The env-var-only form (no `path`) has no such hazard.

Full reference: <https://hephbuild.github.io/docs/concepts/scratch>. The
`heph-go` plugin covers the Go provider's own `GOCACHE`/`GOMODCACHE` scratch
caches and `heph.go.gocache_addr()`.

## Reproducibility

heph gives each command the same declared inputs, tools and environment wherever
it runs:

1. **Inputs hashed before anything runs** — sources, tool versions, env, and
   target definition all fold into one digest.
2. **Every run gets the same things** — own sandbox, with the tools and settings
   the repo declares, so a CI run can be repeated locally.
3. **Results are reused** — the same digest returns the stored output.

To keep a command repeatable: pin tools, declare every read, and keep timestamps
and random values out of outputs. Set `cache = False` on a target that must run
every time.

## Codegen

Most targets keep outputs inside heph's cache/sandbox and never touch the source
tree. **Codegen targets are the exception** — they materialize outputs *back
into the workspace* so tools that read the tree directly (editor, compiler,
`go list`, `grep`) see them as if hand-written. Turn it on with the `codegen`
field on an exec target, choosing **how** outputs land:

| Mode | Produces | Tracked in git? | Needs gitignore? |
|---|---|---|---|
| `copy` | **New** files the target creates (proto stubs, generated clients, asset manifests) | No | Yes |
| `in_place` | Rewrites of **existing** sources (formatters, codemods, auto-fixing linters) | Yes | No |
| `in_place_on_success` | As `in_place`, but a failed run writes nothing back | Yes | No |

- `copy` outputs are stamped so a later `glob()` **excludes** them, and they
  belong in `.gitignore`. `heph tool codegen gitignore` scans every `copy` output
  and maintains a managed block in the root `.gitignore` (scoped, anchored to
  workspace root, idempotent, non-destructive).
- `in_place` transforms tracked files in place; keep them **idempotent** (run
  twice = same bytes) so output stays reproducible and diffs stay stable.
- `in_place` writes fixes back even when the tool exits 1–127 (the target still
  fails; the failure box lists the files and a `git checkout` restore command).
  Nothing is written after a signal, exit 128+, a timeout, `--frozen` or
  `--shell`. `in_place_on_success` writes nothing back on any failure — use it
  for tools that can leave a partial file when they fail.

**`in_place` vs. `copy` ownership:** an `in_place` target never writes into a
file a `copy` target owns (stamped output). A colliding path is left
untouched — the `copy` target's content survives, only that file is skipped.
`--frozen` applies the same exemption. Point `copy` and `in_place` targets at
disjoint files rather than relying on this.

**Conflict detection:** two `copy` targets must never claim overlapping output
paths (including containment, e.g. a dir output that encompasses a file output).
`heph validate` flags these across the workspace.

**CI verification:** `heph run <codegen-target> --frozen` computes the generated
output but **writes nothing**, comparing against disk and exiting non-zero with
a unified diff if they differ. Works for both modes (a `copy` target fails if
its file is missing/stale; `in_place` fails if a source isn't already in its
transformed form). Wire it into CI so a forgotten `heph run` becomes a red build
with an exact diff instead of a drifting tree.

## Failed targets

A failed target's **slot**, `<home>/failures/<addr-key>/`, holds `log.txt`,
`out/` (its `failure_out` matches, laid out at workspace-relative paths) and
`fixes.txt` (paths an `in_place` run wrote back while failing). One slot per
target, no history: the next failure replaces it, the next run or cache hit
clears it, `heph tool gc --failure-max-age-days N` (default 7) drops old ones.

- `failure_out` (exec/bash): same shape as `out`, package-relative, globs
  allowed. Collected only when the process exited non-zero (incl. a signal or
  `timeout`); not after a cancellation, a pre-run failure, or under `--shell`.
  A non-matching path is skipped. `..`, absolute paths and the package root
  (`.`, `**`) are refused at parse; entrypoints refuse it entirely. No size cap,
  no filtering of secrets.
- `heph inspect failure <addr>` prints the failure (stage, message) and the
  slot paths, and builds nothing. `--json` prints `{addr, file, slot, stage,
  message, location, hints, causes, truncated, message_is_end,
  message_without_end, boundary, credential_walk, hashin, failed_at, log,
  log_lines, log_replaced, out, not_kept, fixes, fixes_not_written}` (absent
  part = `null`; `hashin`, `failed_at`, `log` null for a failure before the
  run), or `null` with exit 0 when nothing is recorded (also for a skipped
  target: only culprits keep a record); the text form exits 1 then. A target
  that does not exist: `null` and exit 1, with `error: no target …` on stderr.
  `not_kept`: why the `failure_out` matches were not kept (error frames,
  outermost first). `fixes_not_written`: `{cause, detail}`, `cause` one of
  `signal`, `high_exit`, `moved_source`, `frozen`, `write_failed`, `unknown`;
  `detail` error frames or null. Match on `cause`, not on wording.
- What fails after the process's exit (`failure_out` not kept, fixes not
  written) is never in the failure's message, `error` or `causes`: it gets its
  own line (`✗ //t · failure_out not kept: …`) or its own box row.
- A failure before the run (BUILD file eval, parse, missing dep) gets a slot
  too, with `diagnostic.json` and no log; `heph log` on it says it never ran
  and points at `heph inspect failure`.
- `location` is `{file, line, col, stale}` (workspace-relative file, 1-based,
  `col` in chars). A declaration failure points at the option that caused it
  (unknown/ill-typed option, missing `deps` entry, unregistered `driver`), else
  at the `target()` call; a run/cache failure has none. A macro-declared target
  points into the `.bzl`/`.star`. External (cdylib) plugin providers and
  drivers point at the call. A file changed since evaluation: `stale: true`,
  location = the call as evaluated, message ends `(file changed since
  evaluation)`. Missing dep text: ``… which no provider defines (`deps`,
  declared at c/BUILD:2:5)``.
- A target that produces a credential and whose process fails is the culprit
  itself (`✗ //auth:mint · exit status 1`); its consumers are `skipped` with
  `root` naming it. Its box ends `log: none kept (credential material)`.
- The failed run's **sandbox is removed** once the slot is filled (the box says
  nothing about it).
  `--keep-failed-sandboxes` keeps it until the target's next run, outside the
  `sandbox` pool's cap (box line `sandbox: <path> (kept)`). A credential-material
  target's sandbox is removed even under the flag. A run abandoned after its
  `timeout` grace leaves its sandbox on disk (`sandbox: left (run abandoned
  after timeout)`); the next run removes it. `heph inspect failure` never
  reports the sandbox.
- heph uploads nothing; in CI, upload `.heph/failures/*/out/**` on failure.
- Nothing about failure outputs reaches any hash: `failure_out` and the codegen
  mode are off the def hash.

## Runners

An **exec runner** decides *where* a target's command actually runs: on the
host as usual, inside a devenv shell, or inside a container. Any exec
(`exec`/`bash`) target can name one via its `runner` field, and so can the
`go` provider (its own `runner` option).

```python title="BUILD"
target(
    name = "build",
    driver = "bash",
    run = "make",
    out = "out/",
    runner = "//tools/devenv:runner",
)
```

Or set it once for the whole workspace, on the exec/bash driver's own
`runner:` option (a target's own `runner` field wins over it).
`runner = "local"` is the explicit opt-out.

A runner is itself a target — built by the `devenv` plugin's `devenv.runner`
driver or the `oci` plugin's `oci.runner` driver, or hand-written. It is a
**hashed dependency**: naming one, or a change to the environment it resolves
to, changes the consumer's cache key.

**What a target sees:** `env_clear + the runner's environment + the target's
own` — the target's own `env`/`pass_env`/deps/tools always win. `PATH` is
assembled (`the target's tools ++ its own declared PATH entries ++ the
runner's PATH`) rather than overridden, so a declared tool always wins over a
same-named program the environment ships.

Full reference, including the `runner.json` contract for writing a custom
runner and the built-in `wrap`/`session` implementations:
<https://hephbuild.github.io/docs/concepts/runners>. The `heph-go` plugin
covers the `go` provider's `runner` option and
`provider_state(test = {"runner": ...})`.
