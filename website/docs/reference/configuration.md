---
title: "Configuration"
description: Every key in .hephconfig — registering plugins and tuning the engine.
---

# Configuration

`.hephconfig` sits at the root of your workspace and marks it as a heph project.
It registers the [plugins](/docs/plugins) your build uses and tunes a handful of
engine-level settings. It is YAML.

:::tip
For completion and validation of `.hephconfig` in your editor, generate its
schema with `heph tool config-schema`. See
[Editor setup](/docs/editor-setup#validating-hephconfig).
:::

```yaml title=".hephconfig"
version: <HEPH_VERSION>
plugins:
  - builtin: buildfile
  - builtin: bash
```

## Pinning the version

```yaml title=".hephconfig"
version: <HEPH_VERSION>
```

`version` pins the heph release for this workspace so every machine and CI job
runs the same binary. When the running binary differs from the pin, heph
automatically downloads the pinned release and re-execs into it on startup —
the rest of the run is served by the pinned version. The downloaded binary is
cached in `~/.heph/versions/<tag>/` and reused on subsequent runs.

To disable automatic self-upgrade for a process tree, set `HEPH_NO_SELF_UPDATE`
to any non-empty value:

```sh
export HEPH_NO_SELF_UPDATE=1
heph run build //...
```

This is useful in sandboxed environments or where you manage toolchains
yourself.

### Pinning a release flavour

Each release publishes two flavours of the `heph` binary:

- **std** — the default. Small; stripped of debug symbols.
- **debug** — same behavior, but keeps symbols so in-process backtraces
  (`--diag-backtrace`, panic backtraces) resolve to function names and
  file/line instead of raw addresses.

`versionFlavour` selects which one self-upgrade downloads:

```yaml title=".hephconfig"
version: <HEPH_VERSION>
versionFlavour: debug
```

Changing `versionFlavour` alone — without bumping `version` — is enough to
trigger a re-download on the next run. `heph version` reports the running
flavour as part of the build metadata (e.g. `v1.2.3+gcf0045d9.debug`); the
std flavour reports nothing extra.

## Keys

Every key below is optional.

| Key         | Type                          | Default | Description |
|-------------|-------------------------------|---------|-------------|
| `version`   | string                        | unset   | Pins the heph release for this workspace. When set, heph automatically downloads and re-execs into the pinned version on startup. See [Pinning the version](#pinning-the-version). |
| `versionFlavour` | string                   | `""` (std) | Selects which release flavour self-upgrade downloads: `""` for std, or `debug` for the unstripped build. See [Pinning a release flavour](#pinning-a-release-flavour). |
| `plugins`   | list of plugin entries        | `[]`    | Plugins to register. Each entry sets exactly one of `builtin`, `path`, or `url`, plus an optional `options` map and, for `url:` entries, a required `checksum`. |
| `homeDir`   | path                          | `.heph` | Where heph keeps its home and cache. Relative paths are under the workspace root; absolute paths are used as written. No `~` or `$VAR` expansion. Must be a subdirectory of the workspace root or elsewhere — not the root itself or a parent of it. See [Home directory](#home-directory). |
| `fs`        | `{skip: string[]}`            | `{}`    | Workspace-wide ignore patterns shared with all tree-walking plugins. |
| `memCache`  | `{perEntryBytes, capacityBytes}` | unset | In-memory cache sizing. |
| `cache`     | `{spillThresholdBytes: number}` | `{}`  | Durable local-cache tuning. |
| `caches`    | map of `{uri, credential, read, write, concurrency, endpoint, region}` | `{}` | Named remote (shared) caches. |
| `fuse`      | `{enabled: true \| false \| "auto"}` | off | Sandbox overlay mode. |
| `lock`      | `{backend: fs \| mem}`        | `fs`    | Execute-phase lock backend. |
| `telemetry` | `{enabled: true \| false}`    | `{}`  (enabled) | Anonymous usage reporting. Set `enabled: false` to opt out. |

## Registering plugins

`plugins` is a list of entries. Each entry must set exactly one of:

| Key       | Loads |
|-----------|-------|
| `builtin` | A compiled-in plugin by name (e.g. `buildfile`, `exec`). |
| `path`    | A local plugin manifest (relative to the workspace root, or absolute). |
| `url`     | A published plugin manifest — downloaded and cached in `~/.heph/plugins/`. |

Each entry also accepts an optional `options` map passed to that plugin:

```yaml title=".hephconfig"
plugins:
  - builtin: buildfile
    options:
      patterns: [BUILD, "*.BUILD"]
  - builtin: exec
    options:
      coreutils: true   # builtin utilities on every target's PATH (default)
  - path: ./path/to/plugin.json
    options:
      some_option: value
```

`url:` entries also need a `checksum`, which pins the downloaded manifest — see [Pinning manifests with checksums](#pinning-manifests-with-checksums).

The keys allowed inside `options` are defined by each plugin — see its page
(for example [Buildfile](/docs/plugins/buildfile), [Exec](/docs/plugins/exec),
[Go](/docs/plugins/go)). The engine only wires plugins together; it does not
interpret their options.

:::note
Some plugins are built-in and always available (`group`, `fs`, `hostbin`,
`query`); others must be listed here before a target can use them. Each plugin
page states which.
:::

### External plugins (`path:` and `url:`)

An external plugin is a manifest and the files it lists. The manifest names the
plugin and, where files differ per platform, heph picks the right ones for the
current host.

`path:` points at a manifest on disk (relative to the workspace root, or
absolute, or `~/`-prefixed). `url:` fetches the manifest from a URL; the
downloaded manifest and files are cached in `~/.heph/plugins/` and reused on
subsequent runs.

```yaml title=".hephconfig"
plugins:
  # Local manifest on disk
  - path: ./path/to/plugin.json

  # Remote manifest — downloaded and cached automatically
  - url: https://github.com/hephbuild/heph-artifacts-v1/releases/download/v<HEPH_VERSION_URL>/plugin-go.json
    checksum: sha256:<hex>
```

`path:` and `url:` plugins are supported on Unix only.

To make one, see [Authoring a plugin](/docs/plugin-authoring).

### Pinning manifests with checksums

A `url:` entry needs a `checksum`, the SHA-256 of the downloaded manifest. heph verifies the manifest against this digest before
trusting anything it declares — a mismatch is a hard error.

```yaml title=".hephconfig"
plugins:
  - url: https://github.com/hephbuild/heph-artifacts-v1/releases/download/v<HEPH_VERSION_URL>/plugin-go.json
    checksum: sha256:<hex>
```

`heph tool plugin add <url>` writes the entry with its checksum. To write it
yourself, copy the content of the `<manifest>.sha256` file published next to the
manifest (e.g. `plugin-go.json.sha256`).

The field anchors a **trust chain**: the config pins the manifest → the manifest
pins each file with its own `checksum` → each file is verified. Both levels must
pass before any plugin code runs.

| Format | Meaning |
|--------|----------|
| `sha256:<hex>` | SHA-256 digest in lowercase hex. The only supported algorithm. |

A `url:` entry without a `checksum` is refused. `builtin:` and `path:` entries
reject the field.

### Upgrading plugin entries

heph's own plugins were published as `heph-<name>-plugin.json`, and are now
`plugin-<name>.json`. Changing the version in an old URL is not enough. Run this
once per plugin, with the URL from the new release:

```bash title="terminal"
heph tool plugin add https://github.com/hephbuild/heph-artifacts-v1/releases/download/v<HEPH_VERSION_URL>/plugin-go.json
```

It replaces the URL and the checksum of the plugin's entry, and keeps its
`options`. If a [profile](#profiles--layered-config-overlays) has its own entry
for the plugin, run it again with that profile in `HEPH_PROFILES`.

This replaces only plugins that are too old for your heph. To move any other
plugin to a new version, remove its entry and add the new URL.

## `fs` — workspace ignore patterns

`fs.skip` is a list of workspace-root-relative patterns shared with every
tree-walking plugin — the `fs` plugin, the `buildfile` provider, and the `go`
provider. Patterns in this list apply everywhere at once, unlike per-plugin
`skip` options which affect only one provider.

```yaml title=".hephconfig"
fs:
  skip:
    - vendor                  # literal dir — pruned by every plugin
    - "./node_modules"        # leading ./ is normalized (same as "node_modules")
    - "**/generated/**"       # glob — prunes any dir named generated at any depth
```

Each entry is interpreted by its shape:

| Entry shape | Effect |
|-------------|--------|
| Literal path (no `*`, `?`, `[`, `{`) | Pruned by exact match against workspace-relative paths. `./`-prefixed forms normalize to bare paths (`./vendor` → `vendor`). |
| Glob pattern (contains metacharacters) | Matched against workspace-relative paths using glob semantics. |

`.git` is always ignored — you do not need to list it. So is every directory whose name starts with `.heph` (the default home `.heph`, a leftover `.heph3`, tool caches like `.heph-gocache`): the prefix is reserved for heph's own state, so a `BUILD` file inside one is not a package.

## Home directory

The home holds the local cache, sandboxes, credentials, locks and diagnostics. It defaults to `.heph` under the workspace root.

```yaml title=".hephconfig"
homeDir: state/heph
```

heph refuses a `homeDir` that resolves to the workspace root or above it (`.`, `..`, `/`, empty). `.` and `..` are resolved textually, not through symlinks.

### `fs.skip` vs per-plugin `skip`

The `buildfile` and `go` plugins each accept their own `skip` option (under
`options.skip` on their respective `plugins:` entry). Those apply only to the
respective plugin.

`fs.skip` is global: the engine merges it with every plugin's own `skip` list
before building the final ignore set, so the same path is pruned consistently
across every plugin.

Use `fs.skip` for workspace-wide exclusions (e.g. `vendor`, `node_modules`,
generated output trees). Use per-plugin `skip` for patterns that should only
affect one provider.

## `memCache` — in-memory cache

Bounds the cache heph keeps in memory for the current run.

```yaml title=".hephconfig"
memCache:
  perEntryBytes: 16384      # largest single entry kept in memory
  capacityBytes: 67108864   # total budget; 0 disables the in-memory cache
```

## `resources` — capacity pools

Sets how much of each resource a run may use at once. `cpu`, `memory` and `sandbox` always exist; add your own pools alongside them.

```yaml title=".hephconfig"
resources:
  cpu: 8
  memory: 24G
  docker: 2
```

See [Resources](/docs/concepts/resources) for units, percentages, per-run overrides (`--resource`, `-j`) and how targets declare what they need.

## `cache` — local cache storage

Controls how heph stores artifacts in the durable on-disk cache.

```yaml title=".hephconfig"
cache:
  spillThresholdBytes: 8388608   # optional; default is 8 MiB
```

| Key | Type | Default | Description |
|-----|------|---------|-------------|
| `spillThresholdBytes` | number | `8388608` (8 MiB) | Artifacts whose stored (compressed) size is strictly larger than this are stored as files under `<homeDir>/cache/blobs/`. Smaller artifacts and all manifests stay in the cache database. |

Raising the threshold keeps more artifacts in the database; lowering it spills more to plain files. The default works well for most projects.

## `caches` — remote shared caches

A map of named remote caches. Each entry is keyed by a name you choose and
describes one backend:

```yaml title=".hephconfig"
caches:
  shared:
    uri: s3://my-bucket/heph-cache
    credential: //auth:cache
    read: true    # default
    write: true   # default
    concurrency: 256  # default
```

Multiple caches are allowed. heph writes to all writable caches in parallel
and reads from the fastest first. Latency is measured once per process (or
loaded from a persisted file) and refreshed when the definitions change. Caches
with a `credential` are not measured; they are read after the others, in config
order.

| Key | Type | Default | Description |
|-----|------|---------|-------------|
| `uri` | string | — | Backend URI. The scheme selects the backend (see table below). |
| `credential` | address | unset | The [credential](/docs/concepts/credentials) target that signs this cache's requests. Required on an S3, GCS or Azure cache that writes. See [A cache that writes needs a credential](/docs/concepts/remote-cache#a-cache-that-writes-needs-a-credential). |
| `read` | bool | `true` | Whether to consult this cache on a local miss. |
| `write` | bool | `true` | Whether to push artifacts here after a local write. Writes happen on a background task — the build does not wait on the network. |
| `concurrency` | number | `256` | Maximum in-flight requests to this cache at once. This is a shared ceiling across every target's pull/push against this cache, not a per-target limit. |
| `endpoint` | string | unset | Base URL of an S3-compatible service to talk to instead of AWS (e.g. Cloudflare R2, MinIO). `s3://` caches only. See [Custom S3-compatible endpoints](/docs/plugins/aws#custom-s3-compatible-endpoints). |
| `region` | string | unset | Region to sign S3 requests for. `s3://` caches only; unset leaves the choice to the `AWS_REGION` environment variable, which in turn defaults to `us-east-1`. |

Supported URI schemes:

| Scheme | Backend | Plugin | `credential` material |
|--------|---------|--------|-----------------------|
| `s3://bucket/prefix` | Amazon S3 (and compatible) | `aws` | `aws` |
| `gs://bucket/prefix` | Google Cloud Storage | `gcp` | `bearer` |
| `az://container@account.blob.core.windows.net/prefix` | Azure Blob Storage | `azure` | `bearer` |
| `https://host/prefix` | Generic HTTP object store | — | `bearer` or `basic`, optional |
| `file:///path` | Local filesystem | — | none accepted |

A scheme with a plugin needs that plugin under [`plugins`](#registering-plugins);
without it, commands that use the remote cache stop, naming the scheme.

An S3, GCS or Azure cache is signed by its `credential` alone, never by the
machine's own login or variables. With `write: true` and no `credential`, it is
refused before any target runs.

`endpoint` and `region` apply only to `s3://` caches; any other cache refuses
them. When set, both override the corresponding environment variable
(`AWS_ENDPOINT_URL`, `AWS_REGION`) for that cache.

Settings that say where a store is can also come from heph's own variables, per
store kind (`HEPH_S3_*`, `HEPH_GCS_*`, `HEPH_AZURE_*`, `HEPH_HTTP_*`) or per
named cache (`HEPH_CACHE_<NAME>_*`, derived from the cache's key above). See
[Scoping settings to a cache](/docs/concepts/remote-cache#scoping-settings-to-a-cache)
for the precedence rules.

Run `heph tool cache measure-latency` to force a fresh latency measurement and
print per-cache round-trip times. See the [Remote cache guide](/docs/concepts/remote-cache)
for a complete walkthrough.

## `scratch` — branch-lineage policy

Controls which [scratch cache](/docs/concepts/scratch) lineage a run reads
and writes. A scratch's *contents* are declared by its target; this is about
which **copy** of them a given run sees.

```yaml title=".hephconfig"
scratch:
  scope: "${git:branch}"
  restoreScopes: ["master"]
  seedOnFork: true   # default
```

| Key | Type | Default | Description |
|-----|------|---------|-------------|
| `scope` | string | `""` (one shared lineage) | The lineage this run **writes** to. `${git:branch}` resolves to the current branch, so a developer gets per-branch caches without wiring anything; CI overrides it with whatever names the branch there. |
| `restoreScopes` | string[] | `[]` | Lineages this run may **read** from when its own scope has nothing yet, tried in order — `["master"]` is the common case. Never written to: a branch can read its base's cache but never overwrite it. |
| `seedOnFork` | bool | `true` | Copy the first warm fallback lineage into a cold scope on its first build there, instead of starting from nothing. Turn off only for a large cache on a filesystem without reflink support, where the copy itself gets expensive. |

See [Scratch caches](/docs/concepts/scratch) for the caches themselves, and
`heph run --no-scratch` for auditing that a target doesn't secretly depend on
one.

## `fuse` — sandbox overlay

Controls whether sandboxes are assembled with a FUSE overlay instead of copying
inputs. It is opt-in.

:::warning
The FUSE overlay is in development and not yet fully functional. Leave it off
for production builds.
:::

```yaml title=".hephconfig"
fuse:
  enabled: auto   # true | false | auto
```

| Value   | Behavior |
|---------|----------|
| `false` | Off. The default when the block or key is omitted. |
| `true`  | Forced on. |
| `auto`  | The engine decides per target. |

See [Sandbox](/docs/concepts/sandbox) for what the overlay changes.

## `lock` — execute-phase lock backend

Selects how heph serializes concurrent access during execution.

```yaml title=".hephconfig"
lock:
  backend: fs   # fs (default) | mem
```

`fs` coordinates across processes via the filesystem; `mem` keeps the lock
in-process (useful for ephemeral or single-process runs).

## `telemetry` — usage reporting

heph collects anonymous product metrics to guide development. No target
addresses, file paths, labels, or any user-identifying information is ever
reported.

Telemetry is **on by default** (opt-out). To disable it, add to `.hephconfig`:

```yaml title=".hephconfig"
telemetry:
  enabled: false
```

You can also opt out with an environment variable. Either switch turns
telemetry off:

```sh
export HEPH_DISABLE_TELEMETRY=1
```

The environment variable is useful in CI pipelines or scripts where you do not
want to touch the config file.

| Key       | Type               | Default | Description |
|-----------|--------------------|---------|-------------|
| `enabled` | `true` \| `false`  | `true`  | Set to `false` to disable all reporting. |

### What is sent

One event per command, containing:

- **Command shape**: the subcommand (`run`, `inspect deps`, …), the *names* of
  the flags set (never their values), success or a coarse failure class, and
  wall time.
- **Run counters**: targets resolved, cache hits/misses/writes, execution
  counts and timings, artifact counts and sizes.
- **Environment**: OS, CPU architecture, heph version, whether it looks like CI,
  enabled plugin types, and the kind of each configured remote cache (never
  its URI).
- **Two identifiers**: a random per-install ID (`~/.config/heph/telemetry-id`)
  and a one-way hash of the repository's root commit, so events group by
  project without naming it.

Target addresses, labels, file paths, flag values, user and host names, and
IP-derived location are never sent.

### When it is sent

Commands never wait on the network. Each command appends its event to a local
spool (`~/.config/heph/telemetry-spool.db`, or under `$XDG_CONFIG_HOME/heph/`),
which keeps at most 200 events. When events have been waiting for 5 minutes, or
50 are queued, the next command starts a detached background `heph` process
that sends them and exits. You may see it in `ps` as `heph __telemetry-flush`.

On CI, every command sends its event synchronously at exit, waiting at most 10
seconds.

:::note
Events from a container that is destroyed before a flush came due are lost.
:::

### Opting out

When you opt out, events already spooled are sent **once**, then the spool is
deleted. To drop them without sending, delete the spool before your next
command:

```sh
rm -f ~/.config/heph/telemetry-spool.db*
```

## Profiles — layered config overlays

Set the `HEPH_PROFILES` environment variable to a comma-separated list of
profile names to layer additional config files on top of `.hephconfig`:

```bash
HEPH_PROFILES=ci heph run build //...
```

For each name in the list, heph loads `<name>.hephconfig` from the workspace
root and merges it over the accumulated config in order. `HEPH_PROFILES=a,b`
loads the base `.hephconfig`, then applies `a.hephconfig`, then
`b.hephconfig` — each merged over the result of the previous step.

A profile file that is missing or has invalid YAML is a hard error.

### Merge rules

| Config section | Behavior |
|----------------|----------|
| Scalar fields (`homeDir`, `lock`, `fuse`, `telemetry`, …) | Profile value wins when present; base value is kept when absent. |
| `caches` | Deep-merged by cache name. A profile can patch individual fields (e.g. flip `write`, or re-point `endpoint`) while inheriting the rest of the entry from the base. |
| `plugins` | Merged by identifier (`builtin`/`path`/`url` value). A matching entry is replaced in place; new ones are appended, preserving order. |

### Disabling remote cache writes locally

The base config enables a shared cache for everyone. A `dev` profile turns off
writes so local machines read from the cache without polluting it:

```yaml title=".hephconfig"
caches:
  shared:
    uri: s3://my-bucket/heph-cache
    credential: //auth:cache
    read: true
    write: true
```

```yaml title="dev.hephconfig"
caches:
  shared:
    write: false   # inherit uri, credential and read from the base
```

```bash
HEPH_PROFILES=dev heph run build //...
```
