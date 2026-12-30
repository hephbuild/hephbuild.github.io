---
title: "Share a cache"
description: "Let CI and laptops reuse each other's results through a remote cache, with CI writing and everyone reading."
---

# Share a cache

**Your situation:** You have builds that pass on every machine, and every
machine still does the work again.

**Where you end up:** A fresh clone or a new CI runner downloads results that
already exist and only runs what changed.

A **remote cache** is a store that several machines read results from and
write results to. A machine that has never built a target reuses the result of
one that has, when the inputs are the same.

## Before you share

A shared result is only safe when the same inputs give the same output on
every machine. Check these first, because a remote cache spreads a wrong
result as fast as a right one:

- **Tools are pinned.** A target built with `//@heph/bin:<name>` used whatever
  that machine had. See [Pin your tools](/docs/guides/pin-your-tools).
- **Outputs don't carry the machine.** No absolute paths, usernames, hostnames
  or timestamps written into outputs.
- **The environment is declared.** A variable that changes the result is in
  `env` or `pass_env`, not read behind heph's back.
- **Side effects are not cached.** Deploys and publishes have `cache = False`.

For a target that can't meet this, keep it out of the shared cache and leave
it cached locally:

```python title="BUILD"
target(
    name = "wrapper",
    driver = "bash",
    cache = {"remote": False},
    run = 'echo "$HOME/.local/bin/tool" > $OUT',
    pass_env = ["HOME"],
    out = "wrapper.txt",
)
```

## 1. Choose a store

| Store | `uri` | Needs |
| --- | --- | --- |
| Amazon S3, or anything S3-compatible | `s3://bucket/prefix` | The [AWS plugin](/docs/plugins/aws) and a credential. |
| Cloudflare R2 | `s3://bucket/prefix` | The [AWS plugin](/docs/plugins/aws), a credential from an R2 API token, and your account's R2 endpoint. Reads are free of egress charges, and the free tier covers 10 GB of storage a month, so it is a cheap place to start. See [On Cloudflare R2](/docs/guides/shared-cache#on-cloudflare-r2). |
| Google Cloud Storage | `gs://bucket/prefix` | The [GCP plugin](/docs/plugins/gcp) and a credential. |
| Azure Blob Storage | `az://container@account.blob.core.windows.net/prefix` | The [Azure plugin](/docs/plugins/azure) and a credential. |
| An HTTP server that accepts `GET` and `PUT` | `https://host/path` | Nothing. A credential is optional. |
| A directory, such as a network mount | `file:///mnt/heph-cache` | Nothing. |

A `file://` cache is also the quickest way to try all of this on one machine.

## 2. Configure it read-only

Start with a cache nobody writes to. This is the config everyone gets:

```yaml title=".hephconfig"
caches:
  shared:
    uri: s3://acme-build/heph-cache
    region: eu-west-1
    credential: //auth:cache
    write: false
```

## 3. Let CI write

CI builds from clean checkouts of reviewed commits, so let it be the writer.
Put the difference in a
[profile](/docs/reference/configuration#profiles--layered-config-overlays):

```yaml title="ci.hephconfig"
caches:
  shared:
    write: true
```

```yaml title=".github/workflows/ci.yml"
env:
  HEPH_PROFILES: ci
```

Laptops then read what CI built and never publish a result made from an
uncommitted tree.

## 4. Declare who signs the requests

A cloud cache is signed by a [credential](/docs/concepts/credentials) target,
named by `credential:`. heph does not pick up the machine's own login unless a
credential reads it. One credential lists a source per situation, so the same
config works in CI and on a laptop. For S3, the AWS plugin brings the store
and the `heph.aws.*` sources. Register it first:

```yaml title=".hephconfig"
plugins:
  - url: https://github.com/hephbuild/heph-artifacts-v1/releases/download/v<HEPH_VERSION_URL>/heph-aws-plugin.json
    checksum: sha256:<hex>
```

```python title="auth/BUILD"
target(
    name = "cache",
    driver = "auth.credential",
    sources = [
        # CI: the session a login step exported. Skipped unless all are set.
        heph.auth.env(
            fields = {
                "access_key_id": "AWS_ACCESS_KEY_ID",
                "secret_access_key": "AWS_SECRET_ACCESS_KEY",
                "session_token": "AWS_SESSION_TOKEN",
            },
            kind = "aws",
        ),
        # Laptop: an SSO profile in ~/.aws/config.
        heph.aws.sso_profile(profile = "main", tools = "//tools:aws"),
    ],
    present = heph.aws.process(profile = "main"),
)
```

- `//tools:aws` is the AWS CLI as a pinned tool: a `nix` target with
  `packages = ["pkgs.awscli2"]` and `programs = ["aws"]`. See
  [Pin your tools](/docs/guides/pin-your-tools#from-nixpkgs).
- No profile on your laptops? `heph.aws.sso_account` signs in from an account
  id and your SSO start URL, with nothing in `~/.aws/config`.

```bash title="terminal"
heph auth explain //auth:cache    # which source applies on this machine, and why
heph auth login //auth:cache      # sign in when it says the session is stale
```

### On Cloudflare R2

R2 speaks the S3 protocol, so it uses the AWS plugin with a different endpoint
and a key pair in place of an AWS login. Downloads cost nothing, and the free
tier covers 10 GB of storage, 1 million writes and 10 million reads a month
([R2 pricing](https://developers.cloudflare.com/r2/pricing/)).

1. In the Cloudflare dashboard, open **R2 object storage** and create a
   bucket. Keep the Standard storage class: the free tier doesn't cover
   Infrequent Access.
2. On the R2 overview, under **Account Details**, select **Manage** next to
   **API Tokens**. Create two tokens scoped to that bucket: **Object Read &
   Write** for CI, **Object Read only** for laptops.
3. Copy each token's Access Key ID and Secret Access Key. Cloudflare shows
   them once.
4. Point the cache at your account's endpoint:

```yaml title=".hephconfig"
caches:
  shared:
    uri: s3://acme-build/heph-cache
    endpoint: https://<account-id>.r2.cloudflarestorage.com
    region: auto
    credential: //auth:r2
    write: false
```

```python title="auth/BUILD"
target(
    name = "r2",
    driver = "auth.credential",
    sources = [
        heph.auth.env(
            fields = {
                "access_key_id": "R2_ACCESS_KEY_ID",
                "secret_access_key": "R2_SECRET_ACCESS_KEY",
            },
            kind = "aws",
        ),
    ],
    present = heph.aws.process(),
)
```

- Set `R2_ACCESS_KEY_ID` and `R2_SECRET_ACCESS_KEY` from your CI's secrets,
  and in each laptop's environment. Never commit them.
- A bucket created in a jurisdiction has its own endpoint. For the EU it is
  `https://<account-id>.eu.r2.cloudflarestorage.com`.
- To stay inside the free tier, add an object lifecycle rule to the bucket
  that deletes old objects. See
  [Keeping the store small](/docs/guides/shared-cache#keeping-the-store-small).

The full setups for each store are on the plugin pages:
[S3](/docs/plugins/aws#remote-cache), [GCS](/docs/plugins/gcp#remote-cache),
[Azure](/docs/plugins/azure#remote-cache).

:::note
A build never fails because the cache is unreachable or the credential is
missing. heph warns, turns that cache off for the run, and builds locally. It does
fail when a target the credential needs, such as its CLI, fails to build. See
[When a target the credential needs fails](/docs/concepts/remote-cache#when-a-target-the-credential-needs-fails).
:::

## 5. Check that it works

Build in CI, then on a machine that has never built the target:

```bash title="terminal"
$ heph run test //... --jq '.[] | {addr, outcome, cache, remote}'
{"addr":"//:test","outcome":"cached","cache":"remote","remote":"shared"}
```

`"cache":"remote"` is a result another machine produced. If you get
`"outcome":"ran"` instead, the two machines computed different inputs. Find
which one:

```bash title="terminal"
heph inspect hashin --inputs //:test > here.txt    # run on both machines, then diff
```

The usual causes are an unpinned tool, a `pass_env` variable that differs, or
an untracked file a `glob()` picked up. See
[When something goes wrong](/docs/guides/debugging#it-rebuilt-and-i-didnt-expect-it).

```bash title="terminal"
heph tool cache measure-latency    # each cache, its read/write flags, its round trip
```

## What gets downloaded

A hit is decided from the cache entry alone. Output bytes are downloaded only
when something reads them: a target that has to run and depends on them, or
`--copy-out`. A run where everything is cached downloads close to nothing.

## More than one cache

List several and heph reads the fastest first and writes to all that allow it:

```yaml title=".hephconfig"
caches:
  office:
    uri: https://cache.office.example.com/heph
  central:
    uri: s3://acme-build/heph-cache
    credential: //auth:cache
    write: false
```

## Tool caches

A compiler cache or a module download cache is a
[scratch cache](/docs/concepts/scratch), not an output. Scratch caches can be
published to the same store, when declared with `remote = True`, so a cold
runner starts warm. CI pushes them as its last step:

```bash title="terminal"
heph tool scratch push --all
```

## Keeping the store small

heph never deletes from a remote cache. Set a rule on the bucket that deletes
objects by age. An entry that is gone is a cache miss, and the target is built
again.

## Checklist

- [ ] Tools are pinned, and side-effect targets have `cache = False`.
- [ ] `.hephconfig` has the cache with `write: false`.
- [ ] `ci.hephconfig` sets `write: true`, and CI sets `HEPH_PROFILES=ci`.
- [ ] `heph auth explain` shows a source on a laptop and in CI.
- [ ] A fresh machine reports `"cache":"remote"`.
