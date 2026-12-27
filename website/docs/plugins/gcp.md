---
title: "GCP"
description: "Store a remote cache in Google Cloud Storage, and give targets Google Cloud credentials."
---

# GCP

The GCP plugin serves `gs://` [remote caches](/docs/concepts/remote-cache) and
adds functions that get [credentials](/docs/concepts/credentials) from Google
Cloud and hand them to a target.

## Enabling it

```yaml title=".hephconfig"
plugins:
  - url: https://github.com/hephbuild/heph-artifacts-v1/releases/download/v<HEPH_VERSION_URL>/heph-gcp-plugin.json
    checksum: sha256:<hex>   # optional; pin from heph-gcp-plugin.json.sha256
```

## Remote cache

```yaml title=".hephconfig"
caches:
  shared:
    uri: gs://my-bucket/heph-cache
    credential: //auth:cache
```

```python title="auth/BUILD"
target(
    name = "cache",
    driver = "auth.credential",
    sources = [
        heph.gcp.access_token(tools = "//@heph/bin:gcloud"),
    ],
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

## Credentials

| Function | Does |
|---|---|
| `heph.gcp.access_token(tools)` | A source: an access token from the `gcloud` in `tools`. |
| `heph.gcp.token_env(adc=…)` | A presentation: the token, in the variables Google Cloud tools read. |
| `heph.gcp.workload_identity(audience, impersonate=…)` | A presentation: a generated `external_account` file and `GOOGLE_APPLICATION_CREDENTIALS`, for a job's own identity token. |
