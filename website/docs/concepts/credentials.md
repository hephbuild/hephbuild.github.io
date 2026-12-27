---
title: "Credentials"
description: Declare an identity a build needs as a target, and let heph obtain it from whatever environment the build is running in.
---

# Credentials

A **credential** is a target — `driver = "auth.credential"` — that declares an
identity a build needs: an ordered list of ways to obtain it, and the shape
it's handed to consumers in. A consuming target names it with
`credentials = [...]` and never learns which of the ways supplied it.

## The contract

> A credential grants **access**; it is not an **input**. A target's outputs
> must be identical whichever identity satisfied its credential requirement.
> A target whose output depends on *who* ran it is not cacheable, and says so
> with `cache = False`.

Nothing about a credential — the material, which source supplied it, the
declaration, even the names of the variables it presents — enters the
[input hash](/docs/concepts/caching). A cache hit acquires nothing: build the
same target twice with two different identities and the second run is still a
cache hit, never a re-acquire.

## Declaring one

```python title="BUILD"
aws = target(
    name = "aws",
    driver = "auth.credential",
    sources = [
        # CI: exchange the runner's own OIDC token for the role, no secret
        # stored anywhere.
        heph.auth.oidc(
            "gh.actions",
            audience = "sts.amazonaws.com",
            present = heph.aws.web_identity(
                role = "arn:aws:iam::123456789012:role/deployer",
            ),
        ),
        # Laptop: whatever's already logged in via the AWS CLI.
        heph.auth.exec(
            ["aws", "configure", "export-credentials", "--profile", "acme", "--format", "process"],
            fields = {
                "access_key_id": "AccessKeyId",
                "secret_access_key": "SecretAccessKey",
                "session_token": "SessionToken",
            },
            expires = "Expiration",
            login = [["aws", "sso", "login", "--profile", "acme"]],
            present = heph.aws.process(),
        ),
    ],
)

target(
    name = "deploy",
    driver = "bash",
    credentials = [aws],
    tools = ["//tools:terraform"],
    env = {"AWS_REGION": "eu-west-1"},   # selects bytes — stays an ordinary hashed input
    run = "terraform apply -auto-approve",
    cache = False,   # this target's output depends on which account it ran against
)
```

`//svc:deploy` says one word — `credentials = [aws]` — with no branching on CI
and no environment names. The declaration is environment-independent; the
chain inside it isn't. `AWS_REGION` stays on the consumer because it *selects*
which bytes come back, not because it's a secret.

## The chain

`sources` is ordered, and the **environment** picks the winner, not the
author. A source's **probe** answers *"is this applicable here?"*, not
*"will it succeed?"* — the first applicable source is the one used; if its
acquire step fails, that's a hard failure, not a fallthrough to the next
source. `heph auth explain <addr>` prints the walk: every source, why each
was skipped or chosen.

| Source | Constructor | Probe |
|---|---|---|
| Environment variables | `heph.auth.env(names)` | Every named variable is set |
| A file | `heph.auth.file(path, fields=None, expires=None)` | The path exists |
| A command | `heph.auth.exec(run, fields=None, expires=None, login=None, runner=None, env=None, timeout=None)` | `run`'s program resolves |
| Host paths, in place | `heph.auth.passthrough(paths, env=None, login=None)` | Every named path exists |
| A CI provider's own token | `heph.auth.oidc(provider="gh.actions", audience=None)` | That CI provider is detected |
| A GitHub App | [`heph.gh.app_token(app_id, private_key_env, owner)`](/docs/plugins/gh#github-app) | The variable holding the app's private key is set |
| A service | `heph.auth.http(url, fields=None, headers=None, expires=None)` | none: it applies wherever `when` allows. With `probe = "connect"`, the address accepts a connection |
| A local socket | `heph.auth.socket(path, request=None, fields=None)` | The path exists |
| Another target | a bare target address (no wrapper) | none — selected by `when` instead |

`heph.auth.exec`'s command must print JSON to stdout; `fields` maps a material
field name to a key in that JSON, and `expires` names the key holding an
absolute timestamp or a duration in seconds. `heph.auth.file` uses the same
`fields`/`expires` shape against a file's contents instead of a command's
stdout, or presents the whole file as `${value}` when `fields` is omitted.
`heph.auth.passthrough` exposes existing host paths without copying them,
each reachable in a presentation as `${file:<name>}`.

`heph.auth.exec`'s `env` sets variables for its command and its `login`
commands. `${workspace}` in a value is the workspace root, so a source can
point a vendor CLI at a config the repository commits:

```python
env = {"AWS_CONFIG_FILE": "${workspace}/tools/aws/config"}
```

`env` is the command's environment only — it is never presented to the
consuming target. Setting `PATH` is refused.

`heph.auth.exec`'s `timeout` (a duration, default `5m`) bounds its command. A
command still running then is stopped, and the source fails with
`` `<program>` timed out after <timeout> ``, like a command that exited non-zero.
The default leaves time for a command that itself runs a browser or
device-code sign-in; one that can wait on a person longer sets a longer one
(`timeout = "30m"`), or moves that wait to `login`, which has no bound.
`timeout = "0s"` is refused, and there is no value meaning "no limit".
Changing `timeout` keeps the source's cached material.

When a source command fails, the last 20 lines of its stderr (at most 4 KiB)
are kept with the error and shown wherever the failure is, `--json` output
included. Declared material is [redacted](#redaction) from it, but a secret the
command prints that heph didn't hand it is not. Its stdout is the credential
and is never recorded.

:::note
heph keys cached material on the declaration, not on the contents of the
files the command reads. If a committed config like `tools/aws/config`
changes, run `heph auth login --force <addr>` to drop the cached material, or
wait for it to expire.
:::

Every source also accepts:

| Option | Meaning |
|---|---|
| `when` | Restrict this source to a condition instead of probing for one — see below. |
| `credentials` | Credentials this source's own acquire step needs (a command that must itself authenticate to a secret manager, say). |
| `present` | Override the credential's presentation for material from this source only. |
| `hint` | Text shown by `heph auth explain` for this source. |

### `when`

A closed vocabulary, not an expression language:

| Value | Matches |
|---|---|
| `"ci"` | Any detected CI provider |
| `"ci:<provider>"` | One named provider — `"ci:github_actions"`, `"ci:gitlab_ci"`, `"ci:buildkite"`, `"ci:circleci"`, `"ci:jenkins"` |
| `"interactive"` | A terminal is attached |
| `"env:NAME"` | A named host environment variable is set and non-empty |
| `"os:linux"` / `"os:darwin"` | The build host's OS |

A source that is a target address has no cheap probe — you can't ask "is this
applicable?" of a target without running it — so it's always selected by
`when` rather than probed.

## A source that's a target

When acquiring needs tools, dependencies, or more than one command, make it an
ordinary target instead of an inline `heph.auth.exec`:

```python title="BUILD"
mint = target(
    name = "mint",
    driver = "bash",
    cache = False,                       # required of every credential source
    out = {"credential": "cred.json"},   # the reserved group, read as JSON
    run = 'vault kv get -format=json -field=data secret/cloudflare > $OUT_CREDENTIAL',
)

cf = target(
    name = "cf",
    driver = "auth.credential",
    sources = [mint],
    present = {"env": {"CLOUDFLARE_API_TOKEN": "${token}"}},
)
```

An output group named `credential` is read as JSON and its top-level keys
become material fields; every other output group becomes a named file,
reachable in a presentation as `${file:<group>}`. Expiry comes from an
`expires_at` or `expires_in` key in that same JSON, or from the credential's
own `ttl`.

The target **must** be `cache = False` — its output is material, and heph
refuses to let it become a cached, shareable artifact.

When the target's process fails, the failure is reported on it, like any failed
dependency. The targets that needed the credential never ran, so they are
skipped:

```text
✗ //auth:mint · exit status 1
  reached by: //app:use → //auth:cf → //auth:mint
  took down: //app:use
    ╭─[log · 1 line]
  1 │ mint: the session expired, sign in again
    ╰────
  log: none kept (credential material)
```

Its log is never written to disk, so `heph log` has nothing to show: the box
carries its last lines.
[`heph run --json`](/docs/reference/output#machine-readable-results) says the same: a
`failed` entry for `//auth:mint`, and a `skipped` one for `//app:use` whose
`root` is `//auth:mint`.

## Presentation

`present` decides how material reaches a consumer's sandbox — set on the
credential target itself, or per source to override it for that source's
material:

```python
present = {
    "env": {"NAME": "${field}"},        # environment variables
    "files": {"name": "${field}"},      # files, written mode 0600
    "helper": "dialect",                # a callback the consuming tool invokes
}
```

At least one of the three is required. Only material and the handles needed
to use it belong here — a region, an account id, a profile name all *select*
which bytes a tool talks to, so they stay ordinary hashed config on the
consumer, not the credential. The exception is the `profile` an AWS preset
takes (see [several AWS accounts](#several-aws-accounts-on-one-target)): it
names a section in a config heph generates for the target, and the
consumer's own command selects it.

| Shape | Survives the material expiring mid-run? |
|---|---|
| `helper` | Yes — the consuming tool calls back for a fresh credential whenever it needs one. |
| `files` | Sometimes — depends on whether the tool re-reads the file on refresh. |
| `env` | No — handed over once; the target fails if it expires while still running. |

### Template vocabulary

Values inside `present` are templates:

| Written | Resolves to |
|---|---|
| `${<field>}` | A material field, by name. |
| `${file:<name>}` | The absolute path of a presented file. |
| `${helper:command}` / `${helper:args}` | How to invoke the callback (for a hand-written `helper` config). |
| `$$` | A literal `$`. |

A `present` value is also a [deferred-value](/docs/concepts/deferred-values)
field, so `role = "${read://infra/aws:role-arn}"` works the same way it does
anywhere else that accepts one — read the owner of the value from another
target instead of copying it into the BUILD file.

### Presentation presets

Presets named after a vendor come from its plugin: [AWS](/docs/plugins/aws),
[GCP](/docs/plugins/gcp), [Azure](/docs/plugins/azure), [OCI](/docs/plugins/oci)
and [GitHub](/docs/plugins/gh). `heph inspect functions` lists what your
workspace has.

Hand-rolling a third-party wire format is how you get a subtly wrong one, so
common ones ship as presets. Each returns a `present` dict — use one directly
in a source's or credential's `present =`:

| Preset | Parameters | Produces |
|---|---|---|
| `heph.aws.process(profile=None, default=False)` | `profile`, `default` | An AWS credential-process callback, in the `[default]` section or, with `profile`, in `[profile <name>]`. |
| `heph.aws.web_identity(role, session_name="heph", profile=None, default=False)` | `role`, `session_name`, `profile`, `default` | A web-identity token file plus `AWS_WEB_IDENTITY_TOKEN_FILE`/`AWS_ROLE_ARN`/`AWS_ROLE_SESSION_NAME`. With `profile`, a `[profile <name>]` web-identity section in the target's generated AWS config instead of those variables. |
| `heph.gcp.workload_identity(audience, impersonate=None)` | `audience`, `impersonate` | A generated `external_account` file plus `GOOGLE_APPLICATION_CREDENTIALS`. |
| `heph.azure.workload(client_id, tenant_id)` | `client_id`, `tenant_id` | A federated token file plus `AZURE_FEDERATED_TOKEN_FILE`/`AZURE_CLIENT_ID`/`AZURE_TENANT_ID`. |
| `heph.gh.present(hosts="github.com")` | `hosts` | `GH_TOKEN` plus a git credential callback for the named host(s). Needs the [GitHub plugin](/docs/plugins/gh). |
| `heph.oci.docker(registries)` | `registries` | A Docker credential-helper callback for the named registries. |
| `heph.gh.git(hosts)` | `hosts` | A git credential callback for the named hosts. Needs the [GitHub plugin](/docs/plugins/gh). |
| `heph.gh.netrc(hosts="api.github.com")` | `hosts` | A `netrc` holding a GitHub token, for private release assets. Needs the [GitHub plugin](/docs/plugins/gh). |
| `heph.auth.netrc(machines, login="${username}", password="${token}")` | `machines`, `login`, `password` | A generated `netrc` file plus `NETRC`. A material field used in `login` or `password` that is empty, holds whitespace or starts with `"` is refused when presented, naming the field, never the value. |

### Several AWS accounts on one target

Give each AWS credential a `profile`. Every AWS credential on a target is
written into **one** generated config, so the target can talk to several
accounts and picks one per command. `default = True` also makes a profile the
`[default]` section, which is what a tool naming no profile uses.

```python title="auth/BUILD"
ecr = target(
    name = "ecr",
    driver = "auth.credential",
    sources = [
        # CI: same profile name as the laptop half.
        heph.auth.oidc(
            "gh.actions",
            audience = "sts.amazonaws.com",
            present = heph.aws.web_identity(
                role = "arn:aws:iam::111111111111:role/ecr-push",
                profile = "ecr",
            ),
        ),
        # Laptop: the repository commits tools/aws/config with an
        # `sso-session` block and one profile per account.
        heph.auth.exec(
            ["aws", "configure", "export-credentials", "--profile", "ecr", "--format", "process"],
            fields = {
                "access_key_id": "AccessKeyId",
                "secret_access_key": "SecretAccessKey",
                "session_token": "SessionToken",
            },
            expires = "Expiration",
            env = {"AWS_CONFIG_FILE": "${workspace}/tools/aws/config"},
            login = [["aws", "sso", "login", "--sso-session", "corp"]],
            present = heph.aws.process(profile = "ecr"),
        ),
    ],
)
# `env` is declared the same way, with profile = "env", default = True.
```

```python title="svc/BUILD"
target(
    name = "push",
    driver = "bash",
    credentials = ["//auth:ecr", "//auth:env"],
    run = "aws --profile ecr ecr describe-repositories && aws s3 ls",  # the second uses [default]
    cache = False,
)
```

A tool must name its profile — `aws --profile ecr`, or `profile` on a
Terraform provider. `cat "$AWS_CONFIG_FILE"` inside the target shows each
section, under a comment naming its credential.

| Rule | Why |
|---|---|
| Every source of one credential presents the same AWS profile. | Otherwise the target would select a different section in CI than on a laptop. Refused when the credential is parsed. |
| Two credentials on one target can't claim the same profile, `[default]` included. | Checked across every source, so a clash only the laptop source would hit also fails in CI. |
| A credential presenting AWS variables through `env` (`aws_web_identity` without `profile`) counts as `[default]` and can't share a target with another AWS credential. | AWS tools read those variables before any profile, so `--profile ecr` would get the wrong identity. Give both credentials a `profile`. |
| `AWS_PROFILE` is always set: `default` when some credential is `[default]`, otherwise a name no section has. | A tool naming no profile fails instead of reaching an identity nothing declared. |
| `AWS_SHARED_CREDENTIALS_FILE` points at an empty file. | `~/.aws/credentials` can't shadow a section. |

:::warning
Instance metadata on a cloud runner is not blocked. A tool that names no
profile and ignores `AWS_PROFILE` can still reach the runner's own role —
name the profile.
:::

## Using a credential

Reference it by address on a consuming target:

```python title="BUILD"
target(
    name = "fetch",
    driver = "bash",
    credentials = ["//auth:github"],
    run = 'curl -sf -H "Authorization: token $GH_TOKEN" https://api.github.com/user > $OUT',
    out = "response.json",
)
```

Whether the target should still cache depends on the contract above, not on
the fact that it uses a credential: if the output would be identical
regardless of which identity ran it, leave caching on; if the output embeds
the identity — a plan naming an account, a presigned URL — set
`cache = False`.

A [remote cache](/docs/concepts/remote-cache#setting-up-a-cloud-cache) names one with `credential:` in `.hephconfig`.

[`oci.pull`, `oci.push`, `oci.exists` and `oci.tag`](/docs/plugins/oci#registry-authentication) take `credentials` too, presented with `heph.oci.docker`; they are anonymous unless one is named.

A target cannot reference the same credential twice, and two credentials
can't both present the same variable name to one target — both are rejected
at parse time rather than silently picked between. Two AWS credentials
claiming the same profile are rejected too; two with different profiles share
one generated config. Likewise, two `heph.auth.netrc` credentials claiming the
same machine are rejected; with different machines they share one generated
netrc, and `NETRC` points at it.

A credential is not an input: naming one in `deps` or `tools` is refused, since
the target would run without the identity. `heph run //auth:github` is refused
too — a credential is acquired for the targets that name it, never run on its
own. Use `heph auth explain` to see which source it would use.

A source may not need, directly or through other credentials, the credential it
is acquired for. Such a loop fails as
`credential loop: //auth:a → //auth:b → //auth:a`, reported on the credential
whose source closes the loop (`//auth:b` here). The usual fix is a bootstrap
credential that reads no state of its own.

## The CLI

| Command | Does |
|---|---|
| `heph auth status` | One row per declared credential, its state, source, and expiry. `--json` for machine-readable output. |
| `heph auth explain <addr>` | Walks the whole chain: every source, why each was skipped, which won. |
| `heph auth login [addr] [--force]` | Runs the login commands of sources that are stale: skipped because their tool is missing, or the chosen source failing to produce the credential (an expired session). `--force` signs in to the chosen source anyway and discards the credential's cached material — to switch accounts, or when a session is broken in a way heph can't see. Credentials are signed in one at a time, and a login several of them share (same command, same `runner`, same source `env`) runs once — so several accounts behind one SSO session sign in once. |
| `heph auth logout` | Clears cached material from disk. |

A build never signs you in on its own — it fails, naming the exact
`heph auth login` command to run.

## Redaction

Declared credential material is scrubbed from a target's captured output
before it's written anywhere, so a build step that echoes its own token
prints `[redacted]` instead. It's best-effort: material shorter than 8 bytes
isn't scrubbed, a secret the target transformed (base64, URL-encoded) isn't
recognized, and only material *fields* are scrubbed — the contents of a
presented file are not, so `cat`-ing a credential file still leaks it.

A consumer's recorded failure (its failure box, `heph run --json`'s `error`,
`heph inspect failure`) and its log are scrubbed of every credential acquired
for it, including the credentials its credentials' sources needed. One gap:
when a credential's source is a target, the credentials *that target* declares
are scrubbed from its own failures and log, not from the consumer's.
