---
title: "AWS"
description: "Store a remote cache in S3 or an S3-compatible store, and give targets AWS credentials."
---

# AWS

The AWS plugin serves `s3://` [remote caches](/docs/concepts/remote-cache) and
adds functions that get [credentials](/docs/concepts/credentials) from AWS and
hand them to a target.

## Enabling it

```yaml title=".hephconfig"
plugins:
  - url: https://github.com/hephbuild/heph-artifacts-v1/releases/download/v<HEPH_VERSION_URL>/heph-aws-plugin.json
    checksum: sha256:<hex>   # optional; pin from heph-aws-plugin.json.sha256
```

## Remote cache

Name the bucket in `.hephconfig`, and the credential that signs its requests:

```yaml title=".hephconfig"
caches:
  shared:
    uri: s3://my-bucket/heph-cache
    region: eu-west-1
    credential: //auth:cache
```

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
            [
                "aws",
                "configure",
                "export-credentials",
                "--format",
                "process",
            ],
            fields = {
                "access_key_id": "AccessKeyId",
                "secret_access_key": "SecretAccessKey",
                "session_token": "SessionToken",
            },
            expires = "Expiration",
            kind = "aws",
            login = [["aws", "sso", "login"]],
            pass_env = [
                "AWS_PROFILE",
                "AWS_CONFIG_FILE",
                "AWS_SHARED_CREDENTIALS_FILE",
            ],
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

`endpoint` and `region` override the standard `AWS_ENDPOINT_URL` /
`AWS_REGION` environment variables when set. Both are for `s3://` caches only:
any other cache refuses them.

A plain `http://` endpoint (a local MinIO, a test double) opts that cache into
plaintext requests.

## Credentials

Two kinds of function: a **source** gets material, a **presentation** hands it
to the target.

| Source | Gets |
|---|---|
| `heph.aws.sso_profile(profile, tools)` | The credentials of an SSO profile in `~/.aws/config`, through the AWS CLI in `tools`. |
| `heph.aws.sso_account(account_id, start_url, sso_region, tools, role=…)` | The credentials of a role in an account, from an SSO start URL. Needs nothing in `~/.aws/config`. |
| `heph.aws.ecr_login(tools, registry=…)` | A username and password for an ECR registry. Present it with [`heph.oci.docker`](/docs/plugins/oci#registry-authentication). |

| Presentation | Hands over |
|---|---|
| `heph.aws.process(profile=…, default=…)` | A generated AWS config that calls heph back for fresh credentials. |
| `heph.aws.web_identity(role, session_name=…, profile=…, default=…)` | A web identity token file and the variables AWS tools read it from. |

In CI, exchange the job's own token for a role. On a laptop, use the SSO
session:

```python title="auth/BUILD"
target(
    name = "aws",
    driver = "auth.credential",
    sources = [
        heph.auth.oidc(
            "gh.actions",
            audience = "sts.amazonaws.com",
            present = heph.aws.web_identity(role = "arn:aws:iam::123456789012:role/deployer"),
        ),
        heph.aws.sso_profile(
            profile = "acme",
            tools = "//tools:aws",
            present = heph.aws.process(),
        ),
    ],
)
```

`gh.actions` comes from the [GitHub plugin](/docs/plugins/gh). For several
accounts on one target, see
[Several AWS accounts](/docs/concepts/credentials#several-aws-accounts-on-one-target).
