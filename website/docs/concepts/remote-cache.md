---
title: "Remote cache"
description: "How a cache shared between machines behaves: what is uploaded, when it is read, who signs, and what happens when it fails."
---

# Remote cache

A remote cache lets heph share build artifacts across machines. CI jobs and
developers with the same inputs get cache hits from artifacts another machine
already built — without re-executing.

To set one up for a team, step by step, follow
[Share a cache](/docs/guides/shared-cache).

## How it works

1. A machine builds a target and writes the artifacts to its local cache.
2. heph pushes those artifacts to the remote cache on a background task — the
   build's critical path does not wait on the network.
3. A second machine with the same inputs misses locally and checks the remote.
   A matching entry there is enough to call it a cache hit and skip
   re-executing — the actual output bytes download afterward, lazily, and
   only for the outputs something reads. A label or a pattern doesn't download the
   outputs of the cached targets it matches, nor those of the members of a
   [group](/docs/plugins/group#running-a-group) it matches, unless a target it
   builds needs them.

Uploads are best-effort: a remote failure logs a warning but never fails the
build. After three consecutive failures a cache is paused with an
exponential backoff, and automatically resumes on its own the next time a
request to it succeeds.

An authentication failure is the exception. If the remote rejects your
credentials (a 401/403, an expired login or session token, a revoked or
unreadable key), heph logs one warning and disables that cache for the rest of
the run instead of retrying. The build carries on using the local cache; run
`heph auth login` on the cache's [credential](#setting-up-a-cloud-cache) and
re-run to use the remote.

## Bucket layout

Objects are keyed by target address, so a bucket browses like the source
tree — inspecting it in the S3/GCS console shows which target owns which
artifact:

| Target | Object key |
|---|---|
| `//some/pkg:tgt` | `some/pkg/tgt/<inputhash>/out.tar.zst` |
| `//some/pkg:tgt@v=linux,vp=arm64` | `some/pkg/tgt@v=linux,vp=arm64/<inputhash>/out.tar.zst` |
| `//:root_tgt` | `root_tgt/<inputhash>/out.tar.zst` |

`<inputhash>` is the target's input hash — the same value that drives local
cache hits. The remote holds the same bytes as the local cache: a compressed
artifact ends in `.zst`, one stored as-is in `.raw` (see
[durable cache storage](/docs/concepts/caching#durable-cache-storage)).

Treat the layout as read-only: don't script against it, since it's not a
part of heph's stable API and can change between versions. If it does
change, existing objects are simply never read again — the next build
repopulates the cache under the new layout, no cleanup needed.

## Setting up a cloud cache

S3, Google Cloud Storage and Azure caches are each served by a plugin, and
signed by a [credential](/docs/concepts/credentials) the cache names. Both go
in `.hephconfig`:

```yaml title=".hephconfig"
plugins:
  - url: https://github.com/hephbuild/heph-artifacts-v1/releases/download/v<HEPH_VERSION_URL>/plugin-aws.json
    checksum: sha256:<hex>
caches:
  shared:
    uri: s3://my-bucket/heph-cache
    region: eu-west-1
    credential: //auth:cache
```

| `uri` scheme | Plugin manifest | Credential material |
|---|---|---|
| `s3://`, `s3a://` | [`plugin-aws.json`](/docs/plugins/aws) | `aws`: `access_key_id`, `secret_access_key`, optional `session_token` |
| `gs://` | [`plugin-gcp.json`](/docs/plugins/gcp) | `bearer`: `token` |
| `az://`, `adl://`, `azure://`, `abfs://`, `abfss://` | [`plugin-azure.json`](/docs/plugins/azure) | `bearer`: `token` |

heph serves `https://`, `http://` and `file://` caches itself, with no plugin.
An `https://` cache can name a credential too (`bearer`, or `basic` with a
username and password); a `file://` cache takes none.

Without the plugin, a cloud cache stops the commands that would use it. `heph
tool plugin list` shows each configured plugin and the schemes it serves.

The credential is acquired only when a target misses locally and looks in the
remote cache, or when a cold
[scratch cache](/docs/concepts/scratch#caches-that-need-a-credential) is
restored from it. If it can't be acquired (its command fails, or there is no
session), heph warns, the cache is off for that run and the build goes on without
it. A target the credential needs that fails to build is different: see
[When a target the credential needs fails](#when-a-target-the-credential-needs-fails).

### Waiting for the credential

Targets that look in the cache before its credential is ready wait for it, with
no time limit, rather than rebuild what the cache may already hold. When nothing
else is running and the wait passes 5 seconds, the progress output names the
credential:

```text
⧗ //auth:cache cache credential, 3 targets waiting 8s
```

[`heph session show`](/docs/concepts/sessions) lists the waiting targets from
another terminal.

A few targets don't wait. They skip the remote cache and use the local cache or
build locally:

- Targets the credential itself needs, such as a tool one of its sources runs.
- Targets a provider needs built while heph is still working out what the
  credential needs. Waiting there could hang the build. If another heph run is
  holding up one of those targets, the other waiting targets stop waiting too.

### When a target the credential needs fails

A credential can need targets of its own: the CLI it runs, and whatever that CLI
is built from. When one of them fails to build, it is a failed target like any
other. The targets that needed the cache fail with it, and `heph run` exits 1.
The report shows the target that broke, its log, and which cache needed it:

```
✗ //tools:install · exit status 1
  built for //auth:cache, the credential of the remote cache `shared`
  to build without that cache, put `caches: {shared: {read: false, write: false}}` in nocache.hephconfig and run with HEPH_PROFILES=nocache
```

Fix that target, or build without the cache in the meantime with a
[profile](/docs/reference/configuration#profiles--layered-config-overlays) that
turns it off:

```yaml title="nocache.hephconfig"
caches:
  shared:
    read: false
    write: false
```

```bash title="terminal"
HEPH_PROFILES=nocache heph run build //...
```

- A target found in the local cache doesn't need the remote one, so it doesn't
  fail.
- An upload never fails a target that has run. heph logs an error, keeps the
  result in the local cache and skips the upload.
- When the target that fails is the `runner` of one of the credential's sources,
  heph skips that source and tries the next one.

### A cache that writes needs a credential

`credential:` is the only thing that signs a cloud cache's requests. heph does
not pick up the machine's own login: `AWS_ACCESS_KEY_ID`, an `~/.aws` profile,
an instance role, Application Default Credentials and an `az login` are all
ignored unless a credential reads them, as the ones below do.

A cloud cache with `write: true` (the default) and no `credential:` is refused
before any target runs:

```text
remote cache `shared` has `write: true` but no `credential:`, so its uploads would go out unsigned: to sign them, name an `auth.credential` target with `aws` material as `credential:` under the cache in .hephconfig, or set `write: false` on the cache to only read from it
```

`heph run` and `heph validate` fail with it. Commands that use no remote cache,
such as `heph query` and `heph auth`, leave the cache out with a warning
instead.

To read a public bucket, set `write: false`; no credential is needed. A private
bucket refuses the first unsigned read, and the cache is off for the rest of
the run.

An `https://` cache is not refused: it may write with no credential, since a
self-hosted server can accept anonymous uploads.

## Scoping settings to a cache

Where a store is and how to reach it — an endpoint, a region, a proxy — can
come from the environment. By default that is the vendor's own variables, such
as `AWS_ENDPOINT_URL`. When those belong to something else, set heph's own
instead. heph checks them most specific first:

1. **This cache alone** — `HEPH_CACHE_<NAME>_*`, where `<NAME>` is the cache's
   key under `caches:`, uppercased with every character a shell can't spell
   replaced by `_`. `build-cache` becomes `HEPH_CACHE_BUILD_CACHE_*`.
2. **Every cache of this kind** — `HEPH_S3_*`, `HEPH_GCS_*`, `HEPH_AZURE_*`, or
   `HEPH_HTTP_*`, matching the cache's scheme.

The suffix is the vendor's setting name: `HEPH_S3_ENDPOINT_URL` for
`AWS_ENDPOINT_URL`, `HEPH_AZURE_ACCOUNT_NAME` for `AZURE_STORAGE_ACCOUNT_NAME`.
The most specific namespace that sets anything wins outright: settings are
never merged from two of them. `endpoint` and `region` in `.hephconfig`
outrank all of them.

For a cloud cache, these variables never choose who signs. A signing one, such
as `HEPH_S3_ACCESS_KEY_ID` or `HEPH_GCS_SERVICE_ACCOUNT`, turns off a cache that
has no `credential:`, with a warning naming the variable; with a `credential:`
it is ignored. For caches in two accounts, give each its own credential.

:::note
An unrecognized variable name inside a `HEPH_*` namespace is refused as a typo,
naming the variable. Two caches whose names flatten to the same
`HEPH_CACHE_<NAME>_` namespace (`build-cache` and `build.cache`, for example)
fail at startup, naming both.
:::

## Read-only and write-only caches

Set `read` or `write` to `false` to restrict what a cache does. A common
setup: CI writes, developers only read.

```yaml title=".hephconfig"
caches:
  shared:
    uri: s3://my-bucket/heph-cache
    credential: //auth:cache
    read: true
    write: false   # developers read; CI writes
```

A private bucket needs the credential to read as well as to write.

## Multiple caches

Configure more than one cache — for example a fast regional store and a
slower central one:

```yaml title=".hephconfig"
caches:
  regional:
    uri: https://eu-cache.example.com/heph
  central:
    uri: https://us-cache.example.com/heph
```

heph reads from the fastest cache first and writes to both. Latency is
measured once per process and persisted so subsequent runs skip the probe.

Caches with a `credential:` are not measured: heph reads them after the others,
in the order `.hephconfig` lists them.

## Measuring latency

Force a fresh latency measurement and see per-cache round-trip times:

```bash title="terminal"
heph tool cache measure-latency
```

Output lists each cache, fastest first:

```
Remote cache latency (fastest first):
      1.23ms  [rw]  regional  (https://eu-cache.example.com/heph)
     18.45ms  [rw]  central   (https://us-cache.example.com/heph)
```

The `[rw]` flags show the configured `read`/`write` permissions. The order
is persisted and reused automatically until the cache definitions change. A
cache with a `credential:` shows as `unreachable`, since it is not measured.

## Excluding targets from the remote cache

Some targets produce outputs that embed host-local paths — a wrapper script
that references an absolute path in a local toolchain store, for example.
Sharing those artifacts causes another machine to pull a wrapper that points
at a path it doesn't have, which fails at run time.

Set `cache = {"remote": False}` on those targets. Local caching stays on;
heph will never upload the artifact to or download it from a remote cache:

```python title="BUILD"
target(
    name = "local-wrapper",
    driver = "exec",
    run = ["./gen-wrapper.sh"],
    out = "wrapper.sh",
    cache = {"remote": False},
)
```

Every machine builds its own copy and caches it locally. Targets that depend
on it get a local hit on the same machine; other machines build their own copy
on first use, even when everything that depends on it is in the remote cache.

If the output is fully decided by the target's hashed inputs, add
`"key_on": "inputs"`. Other machines then build their copy only when something
needs its files:

```python title="BUILD"
    cache = {"remote": False, "key_on": "inputs"},
```

See [What dependents are keyed on](/docs/concepts/caching#what-dependents-are-keyed-on)
for when this is safe.

## Keeping the bucket small

heph never deletes anything from a remote cache, so the bucket grows until you
expire old objects. Set a lifecycle rule on it that deletes objects by age. This
is safe: an object that is gone is a cache miss, and the target is built again.

Targets whose output differs from build to build with the same inputs fill the
bucket faster, because every version uploaded stays there.

For the full set of options, see
[`caches` in the configuration reference](/docs/reference/configuration#caches--remote-shared-caches).
