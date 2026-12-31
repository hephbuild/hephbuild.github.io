# .hephconfig reference

`.hephconfig` sits at the workspace root and marks it as a heph project. It is
**YAML**. It registers the plugins the build uses and tunes engine-level
settings. Source: `https://hephbuild.github.io/docs/reference/configuration.md`.
Editor validation: `heph tool config-schema > tools/hephconfig.schema.json`, then
map it to `.hephconfig` files in yaml-language-server (see the CLI reference).

```yaml title=".hephconfig"
version: v1.0.0  # example; look up the latest release tag, see `version` below
plugins:
  - builtin: buildfile
  - builtin: bash
```

## Keys (all optional)

| Key | Type | Default | Description |
|---|---|---|---|
| `version` | semver string | — | Pins the heph release that runs this workspace, so every machine/CI job resolves the same toolchain. Set it once at the top. Look up the tag of the latest release at <https://github.com/hephbuild/heph-artifacts-v1/releases/latest> (`tag_name` in <https://api.github.com/repos/hephbuild/heph-artifacts-v1/releases/latest>). |
| `versionFlavour` | string | `""` (std) | Which release flavour self-upgrade downloads: `""` for the default stripped "std" build, or `debug` for the unstripped build (symbolicated backtraces). |
| `plugins` | list of plugin entries | `[]` | Plugins to register. Each entry sets exactly one of `builtin`, `path`, or `url`, plus an optional `options` map. |
| `homeDir` | path | `.heph` | Where heph keeps its home and cache. Relative = under workspace root; absolute used as written; no `~`/`$VAR` expansion; the root itself or a parent is refused. Directories named `.heph*` are reserved and never walked as source. |
| `memCache` | `{perEntryBytes, capacityBytes}` | unset | In-memory cache sizing. |
| `caches` | map of `{uri, credential, read, write, concurrency, endpoint, region}` | `{}` | Named remote (shared) caches. |
| `scratch` | `{scope, restoreScopes, seedOnFork}` | unset | Which scratch-cache lineage a run reads and writes. |
| `fuse` | `{enabled: true \| false \| "auto"}` | off | Sandbox overlay mode. |
| `lock` | `{backend: fs \| mem}` | `fs` | Execute-phase lock backend. |

## Registering plugins

`plugins` is a list of entries. Each entry must set exactly one of:

| Key | Loads |
|---|---|
| `builtin` | A compiled-in plugin by name (e.g. `buildfile`, `exec`). |
| `path` | A local plugin manifest (relative to the workspace root, or absolute). |
| `url` | A published manifest (`plugin-<name>.json`) — downloaded and cached in `~/.heph/plugins/`. Needs `checksum: sha256:<hex>`, the content of `<manifest>.sha256`; refused without it. |

Each entry also accepts an optional `options` map. The allowed keys are defined
by each plugin (see `plugins.md`).

`heph tool plugin add <manifest-url>` writes a `url:` entry with its checksum,
or replaces one that is too old for this heph, keeping its `options`. To upgrade
any other, remove its entry first. heph's own plugins moved from
`heph-<name>-plugin.json` to `plugin-<name>.json`: changing the version in an old
URL is not enough.

```yaml title=".hephconfig"
plugins:
  - builtin: buildfile
    options:
      patterns: [BUILD, "*.BUILD"]
      skip: [vendor, "third_party/**"]
  - builtin: bash
  - path: tools/plugin-go.json
    options:
      gotool: "//@heph/bin:go"
```

**Built-in vs opt-in.** Some plugins are always available and need no
registration: `group`, `relocate`, `fs`, `hostbin`, `query`. The exec drivers (`exec`,
`bash`) are built-in but should be listed under `plugins:` to use them.
The `nix` driver is opt-in per target,
with `driver = "nix"`. The `go` plugin is **external** — it
is not compiled into the heph binary and must be loaded via `path:` or `url:`.
Each plugin page states which.

## `memCache` — in-memory cache

Bounds the cache kept in memory for the current run.

```yaml title=".hephconfig"
memCache:
  perEntryBytes: 16384      # largest single entry kept in memory
  capacityBytes: 67108864   # total budget; 0 disables the in-memory cache
```

## `caches` — remote shared caches

```yaml title=".hephconfig"
plugins:
  - url: <release>/plugin-aws.json   # serves s3://
    checksum: sha256:<hex>
caches:
  shared:
    uri: s3://my-bucket/heph-cache
    region: eu-west-1
    credential: //auth:cache              # an auth.credential target
```

- Plugin per scheme: `s3://` → `plugin-aws.json`, `gs://` →
  `plugin-gcp.json`, `az://` → `plugin-azure.json`. `https://` and
  `file://` need none.
- Only `credential:` signs an S3/GCS/Azure cache; ambient logins and `AWS_*` /
  `GOOGLE_*` / `AZURE_*` keys are ignored. Material: `aws` for S3, `bearer` for
  GCS and Azure.
- Such a cache with `write: true` (the default) and no `credential:` is refused
  before any target runs. Name a credential, or set `write: false` (enough for a
  public bucket). An `https://` cache may write without one.
- Lookups wait for the credential with no time limit (`⧗ //auth:cache cache
  credential, 3 targets waiting 8s`). Targets the credential itself needs skip
  the remote cache, as can targets a provider needs built while heph works out
  what the credential needs.
- A credential that can't be acquired (its command fails, no session) turns the
  cache off for the run with a warning; the build goes on. A target it needs (its
  CLI, say) that fails to build is a failed target: whatever needed the cache
  fails, exit 1. Fix that target, not the sign-in. To build without the cache
  meanwhile, put `caches: {shared: {read: false, write: false}}` in
  `nocache.hephconfig` and run with `HEPH_PROFILES=nocache`.
- GCS: `heph.gcp.access_token(tools = "//@heph/bin:gcloud")` with
  `present = heph.gcp.token_env()`. On GitHub Actions,
  `google-github-actions/auth` is enough; no `gcloud auth login` step.

Setting one up: `https://hephbuild.github.io/docs/guides/shared-cache.md`. Behaviour:
`https://hephbuild.github.io/docs/concepts/remote-cache.md`. Per cloud: `https://hephbuild.github.io/docs/plugins/aws.md`,
`gcp.md`, `azure.md`.

## `scratch` — branch-lineage policy

Which lineage of a [scratch cache](./concepts.md#scratch-caches) a run reads
and writes — the cache's *contents* are declared by its target; this is
which copy of them a run sees.

```yaml title=".hephconfig"
scratch:
  scope: "${git:branch}"       # lineage this run writes to; resolves the current branch
  restoreScopes: ["master"]    # lineages to read from when scope has nothing yet
  seedOnFork: true             # default: copy the first warm fallback into a cold scope
```

`restoreScopes` is read-only — a branch never writes into its fallback.

## `fuse` — sandbox overlay

Opt-in: assemble sandboxes with a FUSE overlay instead of copying inputs.
Contents are identical either way (see `concepts.md` → *Sandbox*).

```yaml title=".hephconfig"
fuse:
  enabled: auto   # false (default) | true | auto (engine decides per target)
```

## `lock` — execute-phase lock backend

How heph serializes concurrent access during execution.

```yaml title=".hephconfig"
lock:
  backend: fs   # fs (default, coordinates across processes via the filesystem)
                # | mem (in-process; useful for ephemeral/single-process runs)
```
