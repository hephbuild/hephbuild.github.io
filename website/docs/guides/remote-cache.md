---
title: "Remote cache"
sidebar_position: 3
description: Share build artifacts across machines with a remote cache backed by S3, GCS, Azure, or any HTTP object store.
---

# Remote cache

A remote cache lets heph share build artifacts across machines. CI jobs and
developers with the same inputs get cache hits from artifacts another machine
already built — without re-executing.

## How it works

1. A machine builds a target and writes the artifacts to its local cache.
2. heph pushes those artifacts to the remote cache on a background task — the
   build's critical path does not wait on the network.
3. A second machine with the same inputs misses locally and checks the remote.
   A matching entry there is enough to call it a cache hit and skip
   re-executing — the actual output bytes download afterward, lazily, and
   only for the outputs something reads. `heph run //...` doesn't download the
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
  - url: https://github.com/hephbuild/heph-artifacts-v1/releases/download/v<HEPH_VERSION_URL>/heph-aws-plugin.json
caches:
  shared:
    uri: s3://my-bucket/heph-cache
    region: eu-west-1
    credential: //auth:cache
```

| `uri` scheme | Plugin manifest | Credential material |
|---|---|---|
| `s3://`, `s3a://` | `heph-aws-plugin.json` | `aws`: `access_key_id`, `secret_access_key`, optional `session_token` |
| `gs://` | `heph-gcp-plugin.json` | `bearer`: `token` |
| `az://`, `adl://`, `azure://`, `abfs://`, `abfss://` | `heph-azure-plugin.json` | `bearer`: `token` |

heph serves `https://`, `http://` and `file://` caches itself, with no plugin.
An `https://` cache can name a credential too (`bearer`, or `basic` with a
username and password); a `file://` cache takes none.

Without the plugin, a cloud cache stops the commands that would use it. `heph
tool plugins` lists each configured plugin and the schemes it serves.

The credential is acquired only when a target misses locally and looks in the
remote cache, or when a cold
[scratch cache](/docs/concepts/scratch#caches-that-need-a-credential) is
restored from it. If it can't be acquired, the cache is off for that run and the
build goes on without it.

### Waiting for the credential

Targets that look in the cache before its credential is ready wait for it, with
no time limit, rather than rebuild what the cache may already hold. When nothing
else is running and the wait passes 5 seconds, the progress output names the
credential:

```text
⧗ //auth:cache cache credential, 3 targets waiting 8s
```

[`heph session show`](/docs/guides/sessions) lists the waiting targets from
another terminal.

A few targets don't wait. They skip the remote cache and use the local cache or
build locally:

- Targets the credential itself needs, such as a tool one of its sources runs.
- Targets a provider needs built while heph is still working out what the
  credential needs. Waiting there could hang the build. If another heph run is
  holding up one of those targets, the other waiting targets stop waiting too.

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

## Setting up S3

This credential signs with whatever identity each machine already has: the
session a CI login step exported, or else whatever the `aws` CLI resolves.

```python title="auth/BUILD"
target(
    name = "cache",
    driver = "auth.credential",
    sources = [
        # CI: the session a login action exported. Skipped unless all three are set.
        heph.auth.env(
            fields = {
                "access_key_id": "AWS_ACCESS_KEY_ID",
                "secret_access_key": "AWS_SECRET_ACCESS_KEY",
                "session_token": "AWS_SESSION_TOKEN",
            },
            kind = "aws",
        ),
        # Laptop: the profile AWS_PROFILE selects.
        heph.auth.exec(
            ["aws", "configure", "export-credentials", "--format", "process"],
            fields = {
                "access_key_id": "AccessKeyId",
                "secret_access_key": "SecretAccessKey",
                "session_token": "SessionToken",
            },
            expires = "Expiration",
            kind = "aws",
            login = [["aws", "sso", "login"]],
            pass_env = ["AWS_PROFILE", "AWS_CONFIG_FILE", "AWS_SHARED_CREDENTIALS_FILE"],
        ),
    ],
    present = heph.aws.process(),
)
```

On GitHub Actions, `aws-actions/configure-aws-credentials` exports the three
variables the first source reads, so the workflow needs no other step. On a
laptop, `heph auth login //auth:cache` runs `aws sso login`.

A long-lived key pair has no session token: drop the `session_token` line from
the source that reads it.

### Custom S3-compatible endpoints

Point an `s3://` cache at an S3-compatible service that isn't AWS — Cloudflare
R2, MinIO, Ceph — with `endpoint` and `region`. The URI still names the bucket
and prefix; `endpoint` names the host to talk to:

```yaml title=".hephconfig"
caches:
  shared:
    uri: s3://my-bucket/heph-cache
    endpoint: https://<account>.r2.cloudflarestorage.com
    region: auto
    credential: //auth:r2
```

```python title="auth/BUILD"
target(
    name = "r2",
    driver = "auth.credential",
    sources = [heph.auth.env(
        fields = {
            "access_key_id": "R2_ACCESS_KEY_ID",
            "secret_access_key": "R2_SECRET_ACCESS_KEY",
        },
        kind = "aws",
    )],
    present = heph.aws.process(profile = "r2"),
)
```

`endpoint` and `region` override the standard `AWS_ENDPOINT_URL` /
`AWS_REGION` environment variables when set. Both are for `s3://` caches only:
any other cache refuses them.

A plain `http://` endpoint (a local MinIO, a test double) opts that cache into
plaintext requests.

## Setting up GCS

```yaml title=".hephconfig"
plugins:
  - url: https://github.com/hephbuild/heph-artifacts-v1/releases/download/v<HEPH_VERSION_URL>/heph-gcp-plugin.json
caches:
  shared:
    uri: gs://my-bucket/heph-cache
    credential: //auth:cache
```

```python title="auth/BUILD"
target(
    name = "cache",
    driver = "auth.credential",
    sources = [heph.gcp.access_token(tools = "//@heph/bin:gcloud")],
    present = heph.gcp.token_env(),
)
```

`heph.gcp.access_token` asks `gcloud` for a token, here the `gcloud` already
installed on the machine. On a laptop, `heph auth login //auth:cache` runs
`gcloud auth login`.

On GitHub Actions, `google-github-actions/auth` is the only step needed; there
is no `gcloud auth login` to run:

```yaml title=".github/workflows/build.yml"
permissions:
  id-token: write
  contents: read
steps:
  - uses: actions/checkout@v4
  - uses: google-github-actions/auth@v2
    with:
      workload_identity_provider: projects/123456789012/locations/global/workloadIdentityPools/ci/providers/github
      service_account: heph-cache@acme.iam.gserviceaccount.com
  - run: heph run //app:build
```

That works because `access_token` hands `gcloud` these variables from your
environment by default:

| Variable | Selects |
|---|---|
| `CLOUDSDK_CONFIG` | The configuration directory. |
| `CLOUDSDK_ACTIVE_CONFIG_NAME` | A named configuration in it. |
| `CLOUDSDK_CORE_ACCOUNT` | One of its accounts. |
| `CLOUDSDK_AUTH_CREDENTIAL_FILE_OVERRIDE` | A credentials file read in place of a login. `google-github-actions/auth` sets it. |

`pass_env = [...]` replaces the list, and `pass_env = []` passes none. If you
set your own, keep `CLOUDSDK_AUTH_CREDENTIAL_FILE_OVERRIDE` in it for CI.
Switching any of these values fetches a fresh token.

## Setting up Azure

```yaml title=".hephconfig"
plugins:
  - url: https://github.com/hephbuild/heph-artifacts-v1/releases/download/v<HEPH_VERSION_URL>/heph-azure-plugin.json
caches:
  shared:
    uri: az://my-container@myaccount.blob.core.windows.net/heph-cache
    credential: //auth:cache
```

```python title="auth/BUILD"
target(
    name = "cache",
    driver = "auth.credential",
    sources = [heph.auth.exec(
        ["az", "account", "get-access-token", "--resource", "https://storage.azure.com/",
         "--query", "{token: accessToken, expires: to_string(expires_on)}", "--output", "json"],
        fields = {"token": "token"},
        expires = "expires",
        kind = "bearer",
        login = [["az", "login"]],
        pass_env = ["AZURE_CONFIG_DIR"],
    )],
    present = {"env": {"AZURE_STORAGE_TOKEN": "${token}"}},
)
```

This needs Azure CLI 2.54 or later. On GitHub Actions, `azure/login` signs the
same CLI in. Account keys and SAS tokens are not supported.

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

## In CI

A typical CI setup: grant write access to CI runners and read access
everywhere. The cache fills on every merged build and keeps subsequent runs
fast for the whole team.

```bash title="terminal"
heph run //... --no-tui
```

No extra flags needed — heph reads and writes the remote automatically when
`caches:` is configured.

See [Using heph in CI](/docs/guides/ci) for the broader CI setup, and
[`caches` in the configuration reference](/docs/reference/configuration#caches--remote-shared-caches)
for the full set of options.
