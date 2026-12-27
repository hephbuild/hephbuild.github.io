---
title: "GitHub"
sidebar_position: 11
description: GitHub credentials for your targets — a GitHub App, the Actions job token or your own login — for private repositories and release assets.
---

# GitHub

The `gh` plugin gives targets access to GitHub: private release assets, and
private repositories over HTTPS. Its functions slot into a
[credential](/docs/concepts/credentials): some say where a token comes from,
the others how a target receives it.

## Enabling it

The GitHub plugin is an **external plugin**: a shared library with a manifest
file (`heph-gh-plugin.json`).

```yaml title=".hephconfig"
plugins:
  - url: https://github.com/hephbuild/heph-artifacts-v1/releases/download/v<HEPH_VERSION_URL>/heph-gh-plugin.json
    checksum: sha256:<hex>   # optional; pin from heph-gh-plugin.json.sha256
```

See [Pinning manifests with checksums](/docs/reference/configuration#pinning-manifests-with-checksums)
for details.

## Usage

Fetch a release asset from a private repository, with a GitHub App in CI and
your own login on a laptop:

```python title="auth/BUILD"
target(
    name = "acme_api",
    driver = "auth.credential",
    sources = [
        # CI: the app's private key is a secret of this repository.
        heph.gh.app_token(
            app_id = "123456",
            private_key_env = "GH_APP_PRIVATE_KEY",
            owner = "acme",
            repositories = ["private-tool"],
            permissions = {"contents": "read"},
            when = "ci",
        ),
        # Laptop: whatever `gh auth login` stored.
        heph.gh.cli_token(tools = "//@heph/bin:gh"),
    ],
    present = heph.gh.netrc(),
)
```

```python title="tools/BUILD"
heph.gh.release_asset(
    name = "private_tool",
    repo = "acme/private-tool",
    tag = "v1.0",
    asset = "tool-linux-amd64",
    sha256 = "<sha256>",
    executable = True,
    credentials = ["//auth:acme_api"],
)
```

```yaml title=".github/workflows/build.yml"
env:
  GH_APP_PRIVATE_KEY: ${{ secrets.GH_APP_PRIVATE_KEY }}
```

Check which source applies on this machine, and why the others don't:

```bash title="terminal"
heph auth explain //auth:acme_api
```

## Getting a token

| Function | Token | Applies |
|---|---|---|
| [`heph.gh.app_token(...)`](#github-app) | An installation token of a GitHub App. | Where the variable holding the app's private key is set. |
| `heph.gh.job_token()` | The `GITHUB_TOKEN` of the Actions job. It only reaches the repository the workflow runs in. | Inside GitHub Actions. The workflow must export `GITHUB_TOKEN`. |
| `heph.gh.cli_token(tools, hostname=None)` | The login `gh auth login` stored, read with the `gh` found in `tools`. `hostname` picks a GitHub Enterprise server. | Where `gh` is available. |

Each also takes the `when`, `present` and `hint` options of
[every source](/docs/concepts/credentials#the-chain).

## GitHub App

`heph.gh.app_token` creates a short-lived token for a
[GitHub App](https://docs.github.com/en/apps/overview). Use it to reach private
repositories the job token can't, including those of another organization, with
no personal token and no extra workflow step.

Set the app up once:

1. [Register an app](https://docs.github.com/en/apps/creating-github-apps/registering-a-github-app/registering-a-github-app)
   with the repository permissions your targets need. **Contents: read** covers
   release assets and `git` fetches.
2. Install it on the organization or user that owns the repositories, and select
   the repositories it may reach.
3. On the app's settings page, note its App ID and generate a private key.
4. Store the content of the `.pem` file as a secret, and export it as an
   environment variable wherever heph runs.

| Argument | Default | Description |
|---|---|---|
| `app_id` | required | The app's ID or client ID, as a string. |
| `private_key_env` | required | The **name** of the environment variable holding the private key, never the key itself. The key's line breaks may be written as `\n`. |
| `owner` | required | The organization or user the app is installed on. |
| `repositories` | every repository the installation can access | One repository name or a list, without the owner. |
| `permissions` | every permission the installation has | Permission name to `read`, `write` or `admin`, such as `{"contents": "read"}`. |
| `api_url` | `https://api.github.com` | The REST API to call. On GitHub Enterprise Server, `https://<host>/api/v3`. |

An empty `repositories` or `permissions` is refused; leave the argument out to
mean "everything". Unlike other sources, `app_token` doesn't take `credentials`:
the key only comes from its environment variable.

The token expires after an hour, and heph gets another as that nears. `git`
always receives a current one, but a variable such as `GH_TOKEN` keeps the token
the target started with.

heph never saves the key or the token in its credential store, so each heph
process gets its own token.

:::note
GitHub doesn't pass secrets to pull requests from forks. The variable is empty
there, so the source is skipped and heph tries the next one.
:::

## Handing it to a target

Set one of these as the credential's `present`:

| Function | The target gets | Use it for |
|---|---|---|
| `heph.gh.netrc(hosts="api.github.com")` | A generated netrc file, and `NETRC` pointing at it. | `heph.gh.release_asset` and [`http_fetch`](./http-fetch.md). |
| `heph.gh.git(hosts)` | A git credential callback for `hosts`. | `git` over HTTPS. |
| `heph.gh.present(hosts="github.com")` | `GH_TOKEN`, and the git callback for `hosts`. | `gh`, `git`, and Go modules fetched with git. |

`hosts` is one host or a list. For `heph.gh.netrc`, write each host alone, with
no scheme, port or path. Its default is the API's host, `api.github.com`, which is
where private release assets are fetched from, not `github.com`.

To use one identity both ways, share the list of sources between two
credentials:

```python title="auth/BUILD"
ACME = [
    heph.gh.app_token(
        app_id = "123456",
        private_key_env = "GH_APP_PRIVATE_KEY",
        owner = "acme",
        when = "ci",
    ),
    heph.gh.cli_token(tools = "//@heph/bin:gh"),
]

# For heph.gh.release_asset and http_fetch.
target(name = "acme_api", driver = "auth.credential", sources = ACME, present = heph.gh.netrc())

# For git and gh.
target(name = "acme", driver = "auth.credential", sources = ACME, present = heph.gh.present())
```

## GitHub Enterprise Server

Name your server in each source, in the presentation, and on the asset. The app
must be registered on that server; one from github.com doesn't work there.

```python title="auth/BUILD"
target(
    name = "ghe_api",
    driver = "auth.credential",
    sources = [
        heph.gh.app_token(
            app_id = "12",
            private_key_env = "GHE_APP_PRIVATE_KEY",
            owner = "acme",
            permissions = {"contents": "read"},
            api_url = "https://github.acme.com/api/v3",
            when = "ci",
        ),
        heph.gh.cli_token(tools = "//@heph/bin:gh", hostname = "github.acme.com"),
    ],
    present = heph.gh.netrc("github.acme.com"),
)
```

```python title="tools/BUILD"
heph.gh.release_asset(
    name = "tool",
    repo = "acme/private-tool",
    tag = "v1.0",
    asset = "tool-linux-amd64",
    sha256 = "<sha256>",
    server_url = "https://github.acme.com",
    credentials = ["//auth:ghe_api"],
)
```

## Troubleshooting a GitHub App

| Message | Fix |
|---|---|
| `GH_APP_PRIVATE_KEY unset` | The variable is unset or empty. In Actions, export the secret in the job's `env`. |
| `holds no PEM private key` | Store the whole `.pem` file, including its `BEGIN` and `END` lines and its line breaks. |
| `does not decode as an RSA key` | The key may be cut short, or isn't the app's. |
| `GitHub did not accept the app's signature` | Check that the key belongs to `app_id` and wasn't deleted, and that the machine's clock is right. |
| `is not installed on` | Install the app on `owner`, or fix `owner` or `app_id`. |
| `does not grant` | Add the permission to the app, then have the owner accept the change. |
| `has no access to at least one of the` | Check the names, and give the installation access to each repository. |
