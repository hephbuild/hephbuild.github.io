---
title: "OCI"
sidebar_position: 13
description: Build, assemble, pull, push, and load OCI/Docker container images — with or without a Dockerfile, with or without a daemon.
---

# OCI

The OCI plugin builds and moves container images. `oci.docker_build` builds one
from a Dockerfile with `docker buildx`; `oci.image` assembles one directly
from target outputs, with no Dockerfile, no daemon, and nothing executed.
`oci.pull`, `oci.push`, and `oci.load` move an image between a registry,
heph's cache, and a local docker daemon; `oci.exists` and `oci.tag` check
and retag an image already in a registry. `oci.index` groups images built
separately, one per platform, into a single multi-platform image. `oci.runner`
turns a running container into a [runner](/docs/concepts/runners) other
targets can execute inside.

## Driver

A **driver** is the component that knows how to execute a target's action.
This plugin registers ten drivers: `oci.docker_build`, `oci.image`,
`oci.layer`, `oci.index`, `oci.pull`, `oci.push`, `oci.load`, `oci.exists`,
`oci.tag`, and `oci.runner`.

## Enabling it

The OCI plugin is an **external plugin** — it is not compiled into the heph
binary. It ships as a shared library (cdylib) with a manifest file
(`heph-oci-plugin.json`) and takes no options.

```yaml title=".hephconfig"
plugins:
  - url: https://github.com/hephbuild/heph-artifacts-v1/releases/download/v<HEPH_VERSION_URL>/heph-oci-plugin.json
    checksum: sha256:<hex>   # optional; pin from heph-oci-plugin.json.sha256
```

The `checksum` field is optional but recommended — it pins the manifest to a
known digest so a tampered or misdelivered manifest is rejected before
loading. See [Pinning manifests with checksums](/docs/reference/configuration#pinning-manifests-with-checksums)
for details.

## Building an image

Two drivers build an image. Pick by whether the image needs to run a command.

| Driver | Use when | Needs |
|---|---|---|
| [`oci.docker_build`](#ocidocker_build) | The image needs a `RUN` step — installing packages, compiling, a multi-stage build. | A running docker daemon and a `docker buildx` builder that can export to a file. |
| [`oci.image`](#ociimage-and-ocilayer) | The image is a base plus files on top — a static binary, a few assets. Nothing needs to execute. | Nothing. No daemon, no `docker` binary, no execution of any kind. |

Prefer `oci.image` when it fits. Its cache key covers everything that can
change the image: there is no base resolved from the network at build time,
no un-hashed toolchain version, no secret value that can't be hashed. It also
cross-builds for free — assembling a `linux/arm64` image on an `amd64` machine
needs no emulation, because nothing runs. `oci.docker_build` is the escape hatch
for a real build step, at the cost of leaving some of those factors outside
the cache key — see [What `oci.docker_build` does not hash](#what-ocidocker_build-does-not-hash).

### `oci.docker_build`

```python title="BUILD"
target(
    name = "img",
    driver = "oci.docker_build",
    dockerfile = "Dockerfile",
    context = [":srcs"],
    build_args = {"VERSION": "1.2.3"},
    platforms = ["linux/amd64", "linux/arm64"],
)
```

| Field | Type | Default | Description |
|-------|------|---------|-------------|
| `dockerfile` | `string` | `"Dockerfile"` | The Dockerfile, as either a **target address** or a path. An address (starting with `:` or `//`) makes the target that produces it a dependency, hashed on its own. A path is relative to the target's package and must be produced by a `context` dependency (a plain checked-in `Dockerfile` comes from the [Filesystem](./fs.md) provider). Absolute paths are rejected. |
| `context` | list or dict of `string` → target addresses | `{}` | Build-context dependencies. A bare list is the default group, exported to the build as the `SRC` build arg; a dict names groups, each exported as `SRC_<GROUP>` (context-relative paths of that group's outputs). Group names are uppercased and non-alphanumerics become `_`. |
| `context_by_platform` | dict of platform → (list or dict as `context`) | `{}` | Context dependencies that differ **per platform**, keyed `"os/arch"` — e.g. `{"linux/amd64": {"bin": [":bin_amd64"]}, "linux/arm64": {"bin": [":bin_arm64"]}}`. One buildx invocation builds every platform from one context, so a dependency that differs by architecture (a cross-compiled binary, for example) can't go in `context` — it stages under a per-platform prefix instead, and the Dockerfile selects with BuildKit's `TARGETPLATFORM` build arg. Group names must not collide with `context`; every platform in `platforms` needs an entry and vice versa; requires `platforms` to be set explicitly. |
| `bases` | dict of `string` → target address | `{}` | Base images, by build-context name → a single `oci.pull(layout = True)` (or `oci.image`/`oci.docker_build`) target. Wired to `docker buildx --build-context <name>=…`, so the Dockerfile does `FROM <name>` (and can `COPY --from=<name>` for multi-stage). A multi-platform build needs the base pulled with `all_platforms = True` too. |
| `format` | `string` | `"oci"` | Archive format: `oci` or `docker`. |
| `build_args` | dict of `string` → `string` | `{}` | `--build-arg` values. Hashed — they change the image. A key may not contain `=`. |
| `stage` | `string` | unset | Build a specific stage (`--target`) of a multi-stage Dockerfile — the name in `FROM … AS <stage>`. Named `stage` rather than buildx's `target`, since a heph *target* is a different thing. |
| `out` | `string` | `<target name>.tar` | Output archive filename, relative to the target's package. Must be a bare filename. |
| `platforms` | `string[]` | the builder's own default | Target platforms (`--platform`), e.g. `["linux/amd64", "linux/arm64"]`. Left empty, the builder's default platform is resolved at parse time (`docker buildx inspect --bootstrap`) and folded into the cache key, so an arm64 laptop and an amd64 CI runner don't compute the same key for different images. A multi-platform build needs a container-driver builder — see [The builder](#the-builder) — the default daemon builder only builds one platform, and `format = "docker"` can't hold more than one image at all. |
| `builder` | `string` | buildx's current builder | The `docker buildx` builder to build on (`--builder`). A hashed input — and the reason `BUILDX_BUILDER` is stripped from the build's environment: what matters is the *name* written here, not whatever the host happens to have selected. |
| `secrets` | `string[]` | `[]` | BuildKit build secrets, as raw `--secret` specs, e.g. `["id=token,env=TOKEN"]`, consumed in the Dockerfile via `RUN --mount=type=secret`. The spec **string** is hashed; the secret's *value* is not (and cannot be). `src=` sources are rejected — they'd resolve against a working directory outside the sandbox; use `env=`, or stage the file through `context`. |
| `ssh` | `string[]` | `[]` | SSH forwarding, as raw `--ssh` specs, e.g. `["default"]`, consumed via `RUN --mount=type=ssh`. Same hashing caveat and `src=` restriction as `secrets`. |
| `cache_from` | `string[]` | `[]` | BuildKit `--cache-from` refs, e.g. `["type=registry,ref=reg/img:cache"]`. A build optimization, excluded from the input hash — never busts the heph cache. |
| `cache_to` | `string[]` | `[]` | BuildKit `--cache-to` refs, e.g. `["type=registry,ref=reg/img:cache,mode=max"]`. Also excluded from the input hash. |
| `cache` | bool or dict | both tiers on | Caching for the built archive. See [Cache control](#cache-control). |

Two output groups: the default group (`""`) is the archive; `digest` is a
plain-text file holding the built image's digest, for a downstream target to
read without unpacking the archive:

```python title="BUILD"
target(
    name = "deploy",
    driver = "bash",
    deps = {"digest": "//app:img|digest"},
    run = "envsubst < manifest.tmpl.yaml > $OUT",
    out = "manifest.yaml",
)
```

#### The builder

`oci.docker_build` needs `docker buildx` with a builder that can **write an image
archive to a file**. The plain `docker` driver — what a stock Docker Engine
selects by default — cannot: `--output type=oci,dest=…` and
`type=docker,dest=…` both fail on it, and with them every `oci.docker_build`
target regardless of `format`. Either turn on the daemon's containerd image
store, or create a container-driver builder and name it:

```console title="terminal"
$ docker buildx create --name heph --driver docker-container
```

```python title="BUILD"
target(name = "img", driver = "oci.docker_build", builder = "heph", ...)
```

Multi-platform builds have the same requirement, plus a container-driver
builder specifically — the default daemon builder only builds one platform at
a time.

#### What `oci.docker_build` does not hash

`oci.docker_build`'s cache key covers the build context, Dockerfile, build args,
stage, platforms, and base-image contexts — an unchanged context is a cache
hit, and the archive is served from cache without rebuilding. It does **not**
cover everything that can change the resulting image bytes:

- **`FROM` base images** not passed through `bases`. BuildKit resolves a plain
  `FROM alpine:3.20` itself, from the network — whatever that tag pointed at
  when the machine that populated the cache last resolved it. Pin `FROM` by
  `@sha256:`, or pull the base with [`oci.pull`](#ocipull) and wire it
  through `bases`, which *is* a hashed input.
- **Anything `RUN` fetches** — `apt-get`, `curl`, `npm ci`. Execution-time
  downloads are neither content-addressed nor verified.
- **Secret and SSH *values***. The spec strings are hashed; what the agent or
  environment actually hands the build is not.
- **The host `docker` / `buildx` version.** BuildKit changes output-visible
  defaults across releases (attestations, compression), so two machines on
  different versions can produce different archives from an identical cache
  key.
- **`.dockerignore`.** Nothing stages one, so unless a `context` target
  produces it the build sees none — a heph-built image can differ from the
  same `docker build` run by hand in the repo.

The build's environment is not on this list: every `oci.docker_build` runs with a
cleared environment and an explicit passthrough allowlist, so a stray
`BUILDX_BUILDER` or `SOURCE_DATE_EPOCH` on the host cannot change the build
behind the cache key's back.

#### The build log

`docker buildx build`'s output goes to the target's log as Docker writes it, so
`heph log -f <addr>` follows a build while it runs. The values of the target's
credentials are scrubbed from the log. The answers heph reads back from
Docker, the image ID and the builder's platforms, are not written to it.

### `oci.image` and `oci.layer`

`oci.layer` turns target outputs into one image layer — a tar of a file tree,
nothing executes — or adopts a tar another target already built. `oci.image` stacks `oci.layer` targets on an optional base
into a built image. Splitting the two means a big shared layer (static
assets, a CA bundle) is built and cached once and reused by every image that
lists it.

```python title="BUILD"
target(
    name = "bin_layer",
    driver = "oci.layer",
    srcs = [":server"],
    prefix = "/usr/bin",
)

target(
    name = "img",
    driver = "oci.image",
    base = ":base_alpine",   # an oci.pull(layout = True) target
    layers = [":bin_layer"],
    entrypoint = ["/usr/bin/server"],
    platforms = ["linux/amd64", "linux/arm64"],
)
```

#### `oci.layer` fields

| Field | Type | Default | Description |
|-------|------|---------|-------------|
| `srcs` | `string[]` | `[]` | Targets whose files go into this layer, at their workspace-relative path, rewritten by `strip` and `prefix`. A `srcs` that produces no files is an error, not an empty layer — an image missing its binary would otherwise build, push, and start, and only fail when something tries to run it. Exactly one of `srcs` and `tar`. |
| `tar` | `string` | unset | A target producing one uncompressed tar, adopted as the layer as it is. See [Adopting a prebuilt tar](#adopting-a-prebuilt-tar). Exactly one of `srcs` and `tar`. |
| `prefix` | `string` | **required** with `srcs` | Where the `srcs` files land inside the image, e.g. `"/usr/bin"`. Required deliberately — a default of `/` (files at their workspace-relative path, e.g. `/cmd/server/bin`) is never what anyone wants, and would fail silently at `docker run` time instead of at build time. Refused with `tar`. |
| `strip` | `string` | unset | A leading workspace-relative path to drop before applying `prefix` — e.g. `strip = "cmd/server"` puts `cmd/server/bin` at `<prefix>/bin`. A `strip` that matches nothing is an error, not a silent no-op. `srcs` only; refused with `tar`. |
| `mode` | `string` (octal) | `"0755"` for executable files, `"0644"` otherwise | File mode as an octal string, e.g. `"0755"`. A string because Starlark has no octal literal — `mode = 755` would silently mean decimal 755. Setuid, setgid, and the sticky bit are rejected: heph's artifact hash records only the executable bit, so those permissions can't survive a rebuild from cache. `srcs` only; refused with `tar`. |
| `compress` | `bool` | `true` | Gzip the layer. It is compressed once, and every image that lists it reuses the compressed blob. Set `False` for a layer of already-compressed files (archives, images, a packed binary), where gzip costs time and saves nothing. Flipping it changes the layer's digest, and so the digest of every image that lists it. |
| `cache` | bool or dict | both tiers on | Caching for the layer. See [Cache control](#cache-control). |
| `resources` | dict | `{"cpu": 1}` gzipped, `{"cpu": 0.1}` with `compress = False` | What the target reserves while it runs. See [Resources](/docs/concepts/resources). |

A layer built from `srcs` is reproducible regardless of the host: file
timestamps, uid, and gid are zeroed; entries are sorted by path; and symlinks
are preserved (never followed). Gzip is applied deterministically, so the
layer's digest depends only on its contents.

##### Adopting a prebuilt tar

When something else builds the file tree — a rootfs, a vendor's archive, a
`docker export` — point `tar` at the target that produces it:

```python title="BUILD"
target(
    name = "rootfs_layer",
    driver = "oci.layer",
    tar = ":rootfs",   # produces one uncompressed .tar
)
```

The tar's bytes are used unchanged: entries keep their names, modes, owners
and times, and are gzipped per `compress`. Symlinks are kept whatever they
point at (an absolute symlink resolves against the image's root), and
whiteout entries are kept, so an adopted layer can express deletions.

The layer target fails when it runs if the tar is:

- not a tar, or truncated;
- gzipped (decompress it first);
- empty (no entries);
- carrying an entry with an absolute path or a `..` component, a hardlink to
  one, or a hardlink with no target;
- followed by anything but zero padding (two tars concatenated, say).

:::warning
Reproducibility is the producing target's job. The layer's digest follows the
tar's bytes, so a tar carrying a build time or the builder's uid makes a new
layer, and a new image, on every build.
:::

#### `oci.image` fields

| Field | Type | Default | Description |
|-------|------|---------|-------------|
| `base` | `string` | unset | Base image — an `oci.pull(layout = True)` (or another `oci.image`) target. Omitted, the image starts from scratch. This target's layers go on top; the base's config (`Env`, `Entrypoint`, `Cmd`, `User`, `WorkingDir`, `Labels`, `ExposedPorts`) is inherited, and anything set below wins. A multi-platform build needs a base with an instance per platform: `oci.pull(layout = True, all_platforms = True)`. |
| `layers` | `string[]` | `[]` | `oci.layer` targets, bottom to top. Order matters — a later layer's file shadows the same path in an earlier one. Only `oci.layer` targets (or a `group` re-exporting exactly one) are accepted; see [Layers must be `oci.layer` targets](#layers-must-be-ocilayer-targets). |
| `layers_by_platform` | dict of platform → `string` or `string[]` | `{}` | Layers that differ per platform, appended after `layers`. Each value is one `oci.layer` target or a list of them. Every platform in `platforms` needs an entry and vice versa — a missing one would silently ship an image without its binary for that platform. |
| `platforms` | `string[]` | **required** | Target platforms, e.g. `["linux/amd64", "linux/arm64"]`. No default: `platforms` is a label written into the image config with nothing relating it to `layers`, so defaulting to the host's architecture would let an `amd64` laptop and an `arm64` CI runner build different images from one BUILD file, or let an `amd64` binary ship inside a config claiming `arm64` — an `exec format error` at run time, correctly cached, with no build-time error. |
| `entrypoint` | `string[]` | `[]` | The image's entrypoint (`ENTRYPOINT`). Setting it clears any `cmd` inherited from the base, mirroring a Dockerfile's `ENTRYPOINT`. |
| `cmd` | `string[]` | `[]` | The image's default arguments (`CMD`). |
| `env` | dict of `string` → `string` | `{}` | Environment variables, merged over the base's by name. |
| `user` | `string` | unset | The user to run as (`USER`), e.g. `"65532:65532"`. |
| `workdir` | `string` | unset | The working directory (`WORKDIR`). |
| `labels` | dict of `string` → `string` | `{}` | Image labels, merged over the base's. |
| `exposed_ports` | `string[]` | `[]` | Ports the image declares (`EXPOSE`), e.g. `["8080/tcp"]`. |
| `format` | `string` | `"oci"` | Archive format: `oci` or `docker`. |
| `layout` | `bool` | `false` | Write an OCI **layout directory** instead of a single archive file — the shape another image's `base`, and `oci.docker_build`'s `bases`, consume. |
| `out` | `string` | `<target name>.tar`, or `.oci` with `layout = True` | Output filename (or directory name), relative to the target's package. Must be a bare name. |
| `cache` | bool or dict | both tiers on | Caching for the built image. See [Cache control](#cache-control). |

Like `oci.docker_build`, `oci.image` has a default output group (the
archive/layout) plus a `digest` group holding the image digest as text.

#### Layers must be `oci.layer` targets

Every entry in `layers` and `layers_by_platform` must be an `oci.layer`
target, or a `group` re-exporting exactly one. Anything else — a binary, a
config file, a tar written by a script — fails the image build, naming the
entry. Without this check its output would be shipped as a layer blob as it
is, and a container runtime would only reject it at deploy.

The check runs when the image target runs, not at `heph query` or
`heph validate`. To fix it, put an `oci.layer` in between: wrap the files with
`srcs` and `prefix`, or, when the target already produces a tar, adopt it with
`tar`.

## Multi-platform images

`oci.docker_build(platforms = [...])` and `oci.image(platforms = [...])` build
every platform from one recipe — one Dockerfile (or one set of layers), with
per-platform differences limited to `context_by_platform` /
`layers_by_platform`. When the platforms genuinely need different recipes — a
different base, a different package manager, a stage that only exists on one
architecture — build them as separate targets and group the results with
`oci.index`.

```python title="BUILD"
target(
    name = "amd64",
    driver = "oci.docker_build",
    dockerfile = "Dockerfile.amd64",
    context = [":srcs"],
    platforms = ["linux/amd64"],
)

target(
    name = "arm64",
    driver = "oci.docker_build",
    dockerfile = "Dockerfile.arm64",
    context = [":srcs"],
    platforms = ["linux/arm64"],
)

target(
    name = "img",
    driver = "oci.index",
    images = [":amd64", ":arm64"],
)
```

`//pkg:img` is then one image everywhere downstream: `oci.push` sends the
whole manifest list under one tag, `oci.load` picks the instance for the
host, and `oci.docker_build`'s `bases` resolves the right platform out of it.

Nothing is rebuilt or re-hashed by `oci.index` — it reads the layouts its
inputs already produced and writes one index over them, copying blobs by
reference. Each input still caches on its own inputs, so changing the arm64
Dockerfile doesn't rebuild amd64.

### `oci.index` fields

| Field | Type | Default | Description |
|-------|------|---------|-------------|
| `images` | `string[]` | **required** | The images to group, one per platform — `oci.docker_build`, `oci.image`, `oci.pull`, or another `oci.index` target. Each contributes every instance it holds, so grouping two single-platform builds is the common case, but a multi-platform input is merged rather than rejected. Two inputs claiming the same platform is an error. |
| `format` | `string` | `"oci"` | `docker` is rejected — a docker-format archive holds a single image, which is the one thing this rule doesn't produce. |
| `layout` | `bool` | `false` | Write an OCI **layout directory** instead of a single archive file. |
| `out` | `string` | `<target name>.tar`, or `.oci` with `layout = True` | Output filename (or directory name), relative to the target's package. Must be a bare name. |
| `cache` | bool or dict | both tiers on | Caching for the grouped image. See [Cache control](#cache-control). |

## Moving images

### `oci.pull`

Pulls an image from a registry into a cacheable archive output — the
image-world analogue of [HTTP Fetch](./http-fetch.md): bytes come from the
network, not from other targets, and the pulled archive is a cacheable
target output, so a base image shared by many `oci.docker_build` or `oci.image`
targets is pulled once and served from cache thereafter.

```python title="BUILD"
target(
    name = "alpine",
    driver = "oci.pull",
    ref = "alpine:3.20",
    layout = True,
)
```

| Field | Type | Default | Description |
|-------|------|---------|-------------|
| `ref` | `string` | **required** | Source image reference, e.g. `docker.io/library/alpine:3.20` or, pinned, `alpine@sha256:…`. |
| `layout` | `bool` | `false` | Write an OCI **layout directory** instead of a single archive file — the shape `oci.docker_build`'s `bases` and another image's `base` consume. Without it the pulled archive can only be pushed or loaded. |
| `platforms` | `string[]` | Linux on the host's architecture | Which platforms to pull out of a multi-platform manifest list, as `"os/arch"`. One entry selects one instance; several keep an index holding exactly those. Always part of the cache key. Mutually exclusive with `all_platforms`. |
| `all_platforms` | `bool` | `false` | Pull **every** instance of the manifest list instead of naming them, keeping the whole index. This is what a base for a multi-platform `oci.docker_build`/`oci.image` needs. |
| `out` | `string` | `<target name>.tar`, or `.oci` with `layout = True` | Output filename (or directory name), relative to the target's package. Must be a bare name. |
| `insecure` | `bool` | `false` | Pull from an insecure (HTTP / self-signed) registry: plain HTTP, certificate validation off. |
| `credentials` | `string[]` | `[]` | [Credential](/docs/concepts/credentials) targets to pull with, presented with `heph.auth.docker([...])`. See [Registry authentication](#registry-authentication). |
| `ambient_credentials` | `bool` | `false` | Pull with the host's own `docker login`. Not combinable with `credentials`. |
| `cache` | bool or dict | both tiers on | Caching for the pulled archive. A pull is content-addressed only when `ref` is digest-pinned. See [Cache control](#cache-control). |

The platform is always resolved to a concrete `os/arch` and always hashed,
even when `platforms` is left at its default — leaving it implicit would make
an arm64 and an amd64 machine share one cache entry for two different images,
and would fail outright on macOS, where there's no `darwin` instance to pull
from a Linux image.

#### Pinning for reproducibility

heph caches a pull on the **ref string**, not on registry content — a
`docker.io/library/alpine:3.20` moving to point at new bytes still serves the
stale, already-cached archive. Pin by digest for a reproducible pull:

```python title="BUILD"
target(
    name = "alpine",
    driver = "oci.pull",
    ref = "alpine@sha256:9f2c4e1b7a0d38560c1a4c9b6e...",
    layout = True,
)
```

Leaving `ref` on a mutable tag logs a warning at parse time, on every run. It
gives the command that finds the digest for you:

```text
WARN oci_pull: "alpine:3.20" is a mutable tag. heph caches on the ref string,
     so a moved tag serves the stale archive. Pin `ref` to a digest:
     `heph run //base:alpine --force` pulls it and prints the pinned ref
```

On an actual pull a second warning prints the digest the tag currently
resolves to, as a `ref` line ready to paste into the target:

```text
WARN oci_pull: "alpine:3.20" resolves to a digest. Pin it with:
     ref = "docker.io/library/alpine@sha256:9f2c4e1b7a0d38560c1a4c9b6e..."
```

A cache hit never pulls, so it never prints the second warning — that is why
the first one suggests `--force`.

See [Reproducibility](/docs/concepts/reproducibility) for the same principle
applied elsewhere in heph.

#### Shared blob cache

Every `oci.pull` target draws downloaded registry blobs from one shared
[scratch cache](/docs/concepts/scratch), keyed by nothing but its own
address — blobs are content-addressed by digest, so one store holds `amd64`
and `arm64` layers side by side. Two images sharing a base layer download it
once, not once per pull target. Nothing to configure; inspect or reclaim it
like any other scratch:

```bash title="terminal"
heph tool scratch ls          # the blob store shows up alongside your own caches
heph tool scratch rm --all    # drop it if it ever needs a clean slate
```

### `oci.push`

Pushes an image archive to a registry. An **action**, not an artifact — it
has an external side effect (the upload) and is therefore never cached; it
runs every time it's requested.

```python title="BUILD"
target(
    name = "publish",
    driver = "oci.push",
    image = ":img",
    ref = "registry.io/me/app:1.2",
)
```

| Field | Type | Default | Description |
|-------|------|---------|-------------|
| `image` | `string` | **required** | Target address of the image to push — a `oci.docker_build`, `oci.image`, or `oci.index` target. Only its archive output is consumed. |
| `ref` | `string` | **required** | Destination registry reference, e.g. `registry.io/me/app:1.2`. May use `${read://pkg:name}` and `${image_hashout}`, see [Computed references](#computed-references). |
| `insecure` | `bool` | `false` | Push to an insecure (HTTP / self-signed) registry: plain HTTP, certificate validation off. |
| `credentials` | `string[]` | `[]` | [Credential](/docs/concepts/credentials) targets to push with, presented with `heph.auth.docker([...])`. See [Registry authentication](#registry-authentication). |
| `ambient_credentials` | `bool` | `false` | Push with the host's own `docker login`. Not combinable with `credentials`. |

A multi-platform archive pushes every instance plus the manifest list that
ties them together. Blobs the registry already has are skipped.

#### Computed references

`ref` can take its repository from another target and its tag from the image
itself:

```python title="BUILD"
target(name = "registry", driver = "bash", run = "echo registry.io/me/app > $OUT", out = "registry.txt")

target(
    name = "publish",
    driver = "oci.push",
    image = ":img",
    ref = "${read://pkg:registry}:${image_hashout}",
)
```

| Variable | Value |
|----------|-------|
| `${read://pkg:name}` | The contents of that target's single output. See [Deferred values](/docs/concepts/deferred-values). |
| `${image_hashout}` | The hash of the `image` archive, so every distinct image gets its own tag. |

`${image_hashout}` is heph's content hash of the image, **not** the registry
digest, so it won't match what `docker images` or the registry reports. Any
other `${…}` in `ref` is refused before anything runs, and a value produced by
a `${read://…}` target must not contain `$`. On success, the run logs the
reference it pushed along with the registry digest.

### `oci.load`

Loads an image archive into the local docker daemon. Also an action, not
cached — it mutates the daemon's image store and runs every time. When the
daemon already holds this exact image under the ref (compared by content, not
by name), the run loads nothing and only writes its output, so a rerun is
cheap. A ref that points at a different image — e.g. a fixed `tag` someone
moved — is loaded over. Its output
is the ref it tagged in the daemon — needed because the derived tag (see
`tag` below) carries an input hash and can't be written down by hand, so a
downstream target reads the ref instead of reconstructing it.

```python title="BUILD"
target(
    name = "load",
    driver = "oci.load",
    image = ":img",
)
```

```console title="terminal"
$ heph run --cat-out //app:load
app_img:9f2c4e1b7a0d3856
$ docker run --rm "$(heph run --cat-out //app:load)"
```

A downstream target reads the ref the same way it reads any other
dependency's output:

```python title="BUILD"
target(
    name = "smoke_test",
    driver = "bash",
    deps = [":load"],
    run = "docker run --rm \"$(cat $SRC)\"",
)
```

| Field | Type | Default | Description |
|-------|------|---------|-------------|
| `image` | `string` | **required** | Target address of the image to load — a `oci.docker_build`, `oci.image`, or `oci.index` target. Only its archive output is consumed. |
| `tag` | `string` | derived | Local ref to give the loaded image. Takes either half of a ref, or both — whichever half is left out is derived. See below. |
| `platform` | `string` | Linux on the host's architecture | Which instance to load out of a multi-platform archive, as `"os/arch"`. A daemon holds one image per tag, so a multi-arch archive must be narrowed to one instance on the way in. |

`tag` splits into a **repository** and a **tag**. Naming only one leaves the
other derived — the derived tag changes if and only if the image changes, so
two people building the same commit get the same tag, and it never points at
whichever image happened to load last; the derived repository is the image
target's address turned into a docker-legal name (`//cmd/server:img` becomes
`cmd_server_img`). Whichever half is written is carried through as-is:

```python title="BUILD"
target(driver = "oci.load", image = ":img")                          # app_img:9f2c4e1b7a0d3856
target(driver = "oci.load", image = ":img", tag = "app")              # app:9f2c4e1b7a0d3856
target(driver = "oci.load", image = ":img", tag = "ghcr.io/me/app")   # ghcr.io/me/app:9f2c4e1b7a0d3856
target(driver = "oci.load", image = ":img", tag = "app:dev")          # app:dev
```

A `tag` with no `:` after its last `/` names a repository only — this
includes a repository on a registry port, e.g. `localhost:5000/app`, which
keeps a derived tag rather than being read as tag `5000/app`. A `tag` that
can't identify an image to load — empty, `:dev`, `app:`, or pinned to a
digest (`app@sha256:…`) — is rejected at parse.

## Checking and retagging images

Two drivers act on an image that is already in a registry, without
downloading it. Both look at the registry as it is when they run, so neither
is cached: they run every time they're requested.

Each writes one output, `<name>.ref`: the image's reference pinned by digest,
`registry/repository@sha256:…`. That is what `${read://pkg:name}` hands a later
target, such as a deploy step. (`oci.push`'s `<name>.ref` holds the
`registry/repository:tag` it pushed to instead.)

### `oci.exists`

Checks that an image reference resolves in a registry, and fails when it
doesn't.

```python title="BUILD"
target(
    name = "published",
    driver = "oci.exists",
    ref = "${read://app:publish}",   # what an oci.push target pushed
)
```

| Field | Type | Default | Description |
|-------|------|---------|-------------|
| `ref` | `string` | **required** | The image reference to look up, by tag or digest, e.g. `registry.io/me/app:1.2` or `registry.io/me/app@sha256:…`. May use `${read://pkg:name}`; any other `${…}` is refused at parse. |
| `insecure` | `bool` | `false` | Look up in an insecure (HTTP / self-signed) registry: plain HTTP, certificate validation off. |
| `credentials` | `string[]` | `[]` | [Credential](/docs/concepts/credentials) targets to look up with, presented with `heph.auth.docker([...])`. See [Registry authentication](#registry-authentication). |
| `ambient_credentials` | `bool` | `false` | Look up with the host's own `docker login`. Not combinable with `credentials`. |

The image counts as missing only when the registry says it is unknown (a 404,
`MANIFEST_UNKNOWN` or `NAME_UNKNOWN`); the error quotes the registry's answer.
A refused login, a 401, a 403 or a network failure is a separate error, so an
expired credential never reads as an unpublished image.

:::note
`oci.exists` is a check, not a cache gate: a target that depends on it does
not skip any work because the image exists. A registry that hides private
repositories behind a 404 answers an identity that can't read the image
exactly as it answers for an image that isn't there.
:::

### `oci.tag`

Points more tags at an image already in a registry. The image's manifest is
pushed back unchanged under each tag, so every tag resolves to the same digest
as `ref`, and a multi-platform image is retagged whole. Nothing is rebuilt or
downloaded beyond the manifest.

```python title="BUILD"
target(
    name = "release",
    driver = "oci.tag",
    ref = "${read://app:publish}",
    tags = ["1.2", "latest"],
    credentials = [":ghcr"],
)
```

| Field | Type | Default | Description |
|-------|------|---------|-------------|
| `ref` | `string` | **required** | The image to tag, by tag or digest, e.g. `registry.io/me/app:sha-abc` or `registry.io/me/app@sha256:…`. May use `${read://pkg:name}`; any other `${…}` is refused at parse. |
| `tags` | `string[]` | **required** | The tags to add, bare (`["1.2", "latest"]`), in the repository `ref` names. At least one; repeats are dropped. Each may use `${read://pkg:name}`, alone or inside text (`"v${read://app:version}"`); any other `${…}` is refused at parse. |
| `insecure` | `bool` | `false` | Talk to an insecure (HTTP / self-signed) registry: plain HTTP, certificate validation off. |
| `credentials` | `string[]` | `[]` | [Credential](/docs/concepts/credentials) targets to tag with; they need push access to the repository. See [Registry authentication](#registry-authentication). |
| `ambient_credentials` | `bool` | `false` | Tag with the host's own `docker login`. Not combinable with `credentials`. |

A tag must be up to 128 letters, digits, `_`, `.` and `-`, not starting with
`.` or `-`. A whole reference such as `other/app:1` is refused: a tag is added
where the image already is, and copying an image to another repository is an
`oci.push`.

A tag can come from a target's output, such as a version file:

```python title="BUILD"
target(
    name = "release",
    driver = "oci.tag",
    ref = "${read://app:publish}",
    tags = ["v${read://app:version}", "latest"],
)
```

A literal tag is checked at parse. A tag holding a `${read://…}` is checked
once its value is known, at run; two tags that read the same value are tagged
once.

:::warning
A tag that already exists is moved to this image, silently. Tags are moved one
at a time, so a failure partway leaves the earlier ones moved; the error names
them, and re-running moves the rest.
:::

A tag that already points at the image is checked and left alone, not written
again, so re-running a release costs the registry reads, not writes.

## Registry rate limits

`oci.push` and `oci.tag` retry a request the registry turns away for now: HTTP
429 (or an error coded `TOOMANYREQUESTS`), 502, 503 or 504. Each request is
tried up to six times, with waits growing from 0.5s to 8s (about 15s in all).
A 500 is not retried. A retried blob upload starts over.

A registry that meters writes tightly can still turn a large batch away: ECR
accepts about 10 manifest writes a second per account and region, and every
push and every tag writes at least one. When every attempt is rate-limited,
the error says so first, before the registry's raw answer.

Cap how many push and tag targets run at once with a custom
[resource pool](/docs/concepts/resources#configuring-pools), declared on both:

```yaml title=".hephconfig"
resources:
  registry_write: 4
```

```python title="BUILD"
target(
    name = "publish",
    driver = "oci.push",
    image = ":img",
    ref = "registry.io/me/app:${image_hashout}",
    resources = {"registry_write": 1},
)

target(
    name = "release",
    driver = "oci.tag",
    ref = "${read://app:publish}",
    tags = ["latest"],
    resources = {"registry_write": 1},
)
```

## Registry authentication

`oci.pull`, `oci.push`, `oci.exists` and `oci.tag` are **anonymous by default**. A target that needs a
registry login says which identity it uses, in the BUILD file:

| The target sets | It authenticates as |
|---|---|
| nothing (the default) | anonymous |
| `credentials = [...]` | those credentials only |
| `ambient_credentials = True` | the host's own Docker login (`~/.docker/config.json` or `$DOCKER_CONFIG`, and any `docker-credential-*` helper it names, or podman's `auth.json`); anonymous for a registry it has nothing for |

`credentials` and `ambient_credentials` are mutually exclusive; setting both
is an error.

### Declared credentials

Declare a [credential](/docs/concepts/credentials) presented with
`heph.auth.docker`, listing the registries it covers, and reference it from the
target:

```python title="BUILD"
ghcr = target(
    name    = "ghcr",
    driver  = "auth.credential",
    sources = [heph.auth.env(["USERNAME", "PASSWORD"])],
    present = heph.auth.docker(["ghcr.io"]),
)

target(driver = "oci.pull", name = "base", ref = "ghcr.io/acme/base@sha256:…", credentials = [ghcr])
target(driver = "oci.push", name = "push", image = ":img", ref = "ghcr.io/acme/app:1.2", credentials = [ghcr])
```

- The credential must provide a `username` and a secret (`password`). A credential with no `username` is refused. The username depends on the registry: ghcr.io and GitLab accept any name, Google Artifact Registry wants `oauth2accesstoken`, ECR wants `AWS`, Docker Hub wants your account name.
- The registry must be listed in `heph.auth.docker([...])`. Docker Hub aliases (`docker.io`, `index.docker.io`, `registry-1.docker.io`) are equivalent, so `["docker.io"]` covers `alpine`.
- A registry none of the listed credentials covers is an error naming the registry, and so are two credentials covering the same registry. A target never falls back to another identity.

### Using your own docker login

```python title="BUILD"
target(driver = "oci.pull", name = "base", ref = "registry.corp/base@sha256:…", ambient_credentials = True)
```

Handy for a developer's laptop. Because the result then depends on whoever runs
the build, prefer `credentials` for anything CI runs.

When a request fails, the error says whether it was anonymous and names both
attributes.

### Caching a credential-gated pull

Credentials never enter the cache key. A pull by tag (`ref = "registry.corp/base:1"`)
resolves against the identity that ran it, and a registry that filters tags by
permission can then hand one identity's image to another through a shared
cache. heph warns when a tag-referenced pull uses credentials. Pin the ref by
digest (`@sha256:…`), or set `cache = False`.

A digest-pinned pull is cached like any other: anyone who can read the remote
cache can read the image.

:::note
`oci.docker_build` doesn't take `credentials`. To build on a private base image,
pull it with `oci.pull(layout = True, credentials = [...])` and pass it as
`bases`.
:::

## Running targets inside a container

`oci.runner` describes a running container as a [runner](/docs/concepts/runners)
other targets execute inside:

```python title="BUILD"
target(
    name = "load",
    driver = "oci.load",
    image = ":img",
)

target(
    name = "runner",
    driver = "oci.runner",
    image = ":load",
)

target(
    name = "check",
    driver = "bash",
    runner = ":runner",
    run = ["python --version"],
)
```

| Field | Type | Default | Description |
|-------|------|---------|-------------|
| `image` | `string` | **required** | The image to run targets in: an `oci.load` target (`":load"`, `"//svc:load"`), or an image reference already in the local docker daemon (`"myimage:dev"`). |
| `run_args` | `string[]` | `[]` | Extra `docker run` arguments for the held container — `--network`, additional `-v` mounts, `--user`. The workspace root and heph's own home are mounted automatically; do not repeat them here. |

`image` is usually the `oci.load` target that puts the image in the daemon.
The runner depends on it and uses the ref it loaded, so the ref is stated
once, on the load, whether its `tag` is derived or fixed.

`image` may instead be a literal reference, for an image put in the daemon
from outside the build. The runner then depends on nothing.

The target named as `image` must write exactly one file holding one ref, as
`oci.load` does. Anything else fails the runner, naming the target.

One container is held open for the whole build and each target runs inside it
with `docker exec`. The runner's fingerprint is the image's content digest,
resolved from the daemon at build time — retagging the image moves the
digest, which re-keys every target that runs under it. The container is
launched by digest, so it is the image the fingerprint describes even if the
tag moves mid-build.

The runner is never cached: it asks the daemon for the digest on every build,
so a build that uses it fails when the daemon is down. Targets that run under
it stay cache hits until the digest changes.

:::warning
With a fixed `tag` on the `oci.load`, two builds sharing one daemon can race:
another build's load can retag the image between this build's load and its
runner's inspect. A derived tag (no `tag`, or a repository only) is immune.
:::

### Interactive shells

`heph run --shell` on a target that uses an `oci.runner` opens the shell
inside the container, with a terminal: typed input and Ctrl-C reach the tool,
and resizing your terminal resizes it. `heph run --raw` of an entrypoint gets
the same when stdin, stdout and stderr are all terminals; if any is
redirected, the tool gets plain pipes and no stdin. A captured run never gets
a terminal, so tools don't switch to colour or progress bars.

:::note
The terminal is allocated by docker, so `stty -a` inside the container shows
docker's defaults rather than your terminal's settings.
:::

## Cache control

`oci.docker_build`, `oci.image`, `oci.layer`, `oci.index`, and `oci.pull` all
accept `cache` as a bare bool or a dict with these keys:

| Key | Type | Default | Meaning |
|-----|------|---------|--------|
| `enabled` | bool | `true` | Enable local caching for this target. |
| `remote` | bool | `true` | Enable remote caching for this target. |
| `key_on` | `"output"` or `"inputs"` | `"output"` | What the target's dependents are keyed on. See [What dependents are keyed on](/docs/concepts/caching#what-dependents-are-keyed-on). |
| `history` | int | `1` | Number of past revisions to retain in the local cache (minimum `1`). |

A bare `True` sets both `enabled` and `remote` to `true`. A bare `False`
disables both. `oci.push`, `oci.load`, `oci.tag`, `oci.exists`, and
`oci.runner` have no `cache` field — as actions with an external side effect
(or, for `oci.exists`, a check of the registry's current state, and for
`oci.runner`, an answer scoped to this machine's own daemon), they're never
cached.
