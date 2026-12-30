---
title: "Build images and deploy"
description: Package what you built, publish it, and deploy it from the same graph, with the dangerous steps gated and never cached.
---

# Build images and deploy

**Your situation:** You have artifacts that build and test under heph, and a
release that is still a script someone runs.

**Where you end up:** One target deploys, after building and testing exactly
what it ships, and only when a person or a pipeline says so.

A release is a chain: build, test, package, publish, deploy. Put the whole
chain in the graph and the last step can't run on something the earlier steps
didn't produce.

The rule that shapes this guide: **artifacts are cached, actions are not.**

| Step | Kind | Cached |
| --- | --- | --- |
| Compile, test, package, assemble an image | Artifact. Same inputs, same result. | Yes |
| Compute a plan against live infrastructure | Reads the outside world. | No: `cache = False` |
| Push, publish, apply, migrate | Action. Changes the outside world. | No: `cache = False` |

[By example: Deploy](/docs/by-example/deploy) runs a complete small
version of this.

## 1. Package the artifact

Collect what ships into one target. Take only the outputs you need from each
dependency:

```python title="app/BUILD"
target(
    name = "dist",
    driver = "bash",
    labels = ["build"],
    deps = {
        "bin": ":build|bin",
        "conf": ":conf",
    },
    run = "mkdir -p dist && cp $SRC_BIN $SRC_CONF dist/ && tar -cf $OUT dist",
    out = "app.tar",
)
```

## 2. Build an image

With the [OCI plugin](/docs/plugins/oci), an image is assembled from targets.
No daemon runs, and the result is the same on every machine:

```python title="app/BUILD"
target(
    name = "img",
    driver = "oci.image",
    layers = [
        target(
            name = "bin_layer",
            driver = "oci.layer",
            srcs = [":server"],
            prefix = "/usr/bin",
        ),
    ],
    entrypoint = ["/usr/bin/server"],
    platforms = ["linux/amd64", "linux/arm64"],
)
```

A target can be declared right where it is used. The layer is still a target
of its own, `//app:bin_layer`, with its own cache entry.

Add `base = ":base"` with an [`oci.pull`](/docs/plugins/oci#ocipull) target
pinned by digest to build on an existing image. If you already have a
Dockerfile and want to keep it,
[`oci.docker_build`](/docs/plugins/oci#ocidocker_build) builds it instead.

## 3. Publish it

```python title="app/BUILD"
target(
    name = "version",
    driver = "bash",
    deps = [file("VERSION")],
    run = "tr -d '\\n' < $SRC > $OUT",
    out = "version.txt",
)

target(
    name = "publish",
    driver = "oci.push",
    image = ":img",
    ref = "registry.example.com/acme/server:${read://:version}",
    credentials = ["//auth:registry"],
    resources = {"registry_write": 1},
)
```

```python title="auth/BUILD"
target(
    name = "registry",
    driver = "auth.credential",
    sources = [
        heph.auth.env(
            fields = {
                "username": "REGISTRY_USERNAME",
                "password": "REGISTRY_PASSWORD",
            },
            kind = "basic",
        ),
    ],
    present = heph.oci.docker(["registry.example.com"]),
)
```

- `${read://:version}` is the content of another target's output, read when
  the push runs. See [Deferred values](/docs/concepts/deferred-values).
- The push signs in with the `//auth:registry` credential, which lists the
  registries it covers. See
  [Registry authentication](/docs/plugins/oci#registry-authentication).
- A push is never cached. It runs each time it is asked for, and skips what
  the registry already has.
- `resources` limits how many pushes run at once. Declare the pool in
  `.hephconfig`:

```yaml title=".hephconfig"
resources:
  registry_write: 2
```

## 4. Give it an identity, not a secret in `env`

A token is access, not an input. Declare a
[credential](/docs/concepts/credentials) and name it from the targets that
need it. It never enters a cache key and is redacted from logs.

```python title="auth/BUILD"
target(
    name = "deployer",
    driver = "auth.credential",
    sources = [
        heph.auth.env(
            fields = {"token": "DEPLOY_TOKEN"},
            kind = "bearer",
        ),
    ],
    present = {"env": {"DEPLOY_TOKEN": "${token}"}},
)
```

```bash title="terminal"
$ heph auth explain //auth:deployer
//auth:deployer
  1. env(DEPLOY_TOKEN)        applies here
                            yields bearer
```

A credential lists a source per situation: a token CI exchanges for its own
identity first, the CLI a person is logged in with second. The consuming
target says `credentials = [...]` and never branches on where it runs. What
selects *which* system to talk to, such as a region or a cluster name, stays
in `env` on the consumer.

## 5. Plan, then deploy behind a gate

```python title="infra/BUILD"
target(
    name = "plan",
    driver = "bash",
    cache = False,
    credentials = ["//auth:deployer"],
    env = {"REGION": "eu-west-1"},
    run = 'echo "would roll out to $REGION" > $OUT',
    out = "plan.txt",
)

target(
    name = "deploy",
    driver = "bash",
    approval = {
        "required": True,
        "notice": ["plan"],
    },
    cache = False,
    credentials = ["//auth:deployer"],
    deps = {
        "plan": ":plan",
        "test": "//app:test",
        "ref": "//app:publish",
    },
    env = {"REGION": "eu-west-1"},
    run = 'echo "rolled out to $REGION" > $OUT',
    out = "deploy.log",
)
```

- **`approval`** stops the run before the command and shows the plan. In a
  terminal you answer the prompt. See
  [Approval gates](/docs/concepts/approval).
- **`deps`** carry the release order. `deploy` depends on the tests and the
  publish, so it can't run before them, and a failing test stops it.
- **`cache = False`** on both: a plan describes the world now, and a deploy
  must happen every time it is asked for.

```bash title="terminal"
$ heph run //infra:deploy
 INFO approval: what //infra:deploy shows before it runs
    ╭─[plan · 1 line]
  1 │ would roll out to eu-west-1
    ╰────
 WARN approval: //infra:deploy requires approval; pass --auto-approve to proceed
✗ //infra:deploy
  approval //infra:deploy: approval denied for //infra:deploy
```

Without a terminal the gate shows the notice and refuses, as above. That is
the default you want: nothing deploys because a script, a wildcard or an agent
reached the target.

## 6. Deploy from CI

The pipeline that is allowed to deploy says so explicitly:

```bash title="terminal"
$ heph run //infra:deploy --auto-approve
 INFO approval: what //infra:deploy shows before it runs
    ╭─[plan · 1 line]
  1 │ would roll out to eu-west-1
    ╰────
 INFO approval: auto-approved //infra:deploy (--auto-approve)
```

Keep `--auto-approve` in the one job that deploys, give only that job the
credential, and protect it the way your CI protects production (a protected
branch, a manual environment approval).

## Operate what you deployed

For things people do by hand around a release (open a database shell, tail
logs, roll back), write [entrypoints](/docs/concepts/entrypoints) with a `doc`
line, and [params](/docs/concepts/params) for the choices:

```python title="infra/BUILD"
target(
    name = "logs",
    driver = "bash",
    entrypoint = True,
    doc = "Tail the service logs",
    params = {
        "env": heph.core.param(default = "staging"),
    },
    run = 'echo "tailing ${param:env}"',
)
```

```bash title="terminal"
heph run --raw //infra:logs@env=production
```

## Checklist

- [ ] Everything that ships is an output of a cached target.
- [ ] Push, plan and deploy targets have `cache = False` (pushes already do).
- [ ] The deploy target depends on the tests and has an approval gate.
- [ ] Secrets arrive through `credentials`, never `env` or `pass_env`.
- [ ] `--auto-approve` appears in one CI job and nowhere else.
