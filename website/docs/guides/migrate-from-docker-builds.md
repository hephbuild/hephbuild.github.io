---
title: "Migrate from Docker builds"
description: Lift compile, test and packaging steps out of a multi-stage Dockerfile into cached targets, and assemble the image from their results.
---

# Migrate from Docker builds

**Your situation:** You use a Dockerfile, Compose or Bake as your build
system, because it caches and because it works on every machine.

**Where you end up:** Your build steps are targets that cache one by one. The
image is a thin last step, and it can build without a Docker daemon.

**Compared on 28 December 2026.** Docker Engine 29.10.2, buildx 0.39.1,
BuildKit 0.35.2, Compose 5.8.1. Tools change: check the date before you rely
on a detail.

Docker is a good way to *ship* software. Many repos also use it to *build*
software, because a Dockerfile caches and brings its own tools. That works
until every change to a file reruns half of a stage. heph takes over the
building, and leaves Docker the running.

## What you get

|  | Build steps in a Dockerfile | Build steps in heph |
| --- | --- | --- |
| What a change reruns | The changed instruction and everything after it in the stage. Another stage is spared when the files it copies are the same. | Only targets whose own inputs changed. |
| Results you can use | An image, or files you export from a stage. | Every target's files: a binary, a report, a page. |
| Failed tests | A failed `RUN` fails the build, so its report isn't exported unless you mask the failure. | [`failure_out`](/docs/concepts/failures#keeping-diagnostics-with-failure_out) keeps the report and the log. |
| Sharing the cache | Between separate builders you configure an export and an import. Cache mounts aren't part of it. | One [shared cache](/docs/guides/shared-cache) for every target. |
| Images for two architectures | `RUN` for another architecture needs emulation, a native builder or a cross-compiler. | Assembling an image runs nothing, so it needs none of those. Compiling for the other architecture is still your compiler's job. |
| The same image twice | Not the default. You pin inputs and set two timestamp options. | An image assembled from the same files has the same digest. |
| A Docker daemon | Needed to build. | Not needed to assemble an image. |

## When to stay

- **Your Dockerfile mostly installs packages.** A base image plus
  `apt-get install` is what Dockerfiles are for. Keep it, and do step 1 only.
- **You rely on Docker's supply-chain features.** Buildx attaches provenance
  to images by default and can add an SBOM. heph documents no equivalent for
  the images it assembles.
- **Compose runs your local services.** Keep Compose for that. Databases and
  queues aren't builds.
- **You build Windows images.** heph runs on Linux and macOS.

## 1. Put the Dockerfile you have behind heph

Set heph up with [Set up a repo](/docs/guides/set-up-a-repo), and add the
[OCI plugin](/docs/plugins/oci):

```yaml title=".hephconfig"
plugins:
  - url: https://github.com/hephbuild/heph-artifacts-v1/releases/download/v<HEPH_VERSION_URL>/plugin-oci.json
    checksum: sha256:<hex>
```

Say this is the Dockerfile:

```docker title="web/Dockerfile"
FROM alpine:3.20 AS build
WORKDIR /src
COPY . .
RUN mkdir -p site && cp -r pages/. site/ && gzip -k site/*.html
RUN grep -q '<h1>' site/index.html

FROM scratch
COPY --from=build /src/site /srv
COPY serve.sh /usr/bin/serve.sh
ENTRYPOINT ["/usr/bin/serve.sh"]
```

Build it as it is:

```python title="web/BUILD"
target(
    name = "docker_img",
    driver = "oci.docker_build",
    context = [
        file("Dockerfile"),
        file("serve.sh"),
        glob("pages/**/*"),
    ],
    dockerfile = "Dockerfile",
    platforms = ["linux/amd64"],
)
```

You already gain something: when nothing in `context` changed, the image comes
from heph's cache and isn't rebuilt. Files you didn't list aren't in the
context, so a stray file can't invalidate it.

:::warning
heph can't see what the Dockerfile downloads. Pin each `FROM` by digest, or
pull it with [`oci.pull`](/docs/plugins/oci#ocipull). The build also needs a
Docker builder that can write an image to a file: see
[The builder](/docs/plugins/oci#the-builder).
:::

## 2. Lift the build steps out

Each `RUN` that builds or tests becomes a target. Start from the last build
stage and work up:

```python title="web/BUILD"
target(
    name = "site",
    driver = "bash",
    deps = [glob("pages/**/*")],
    labels = ["build"],
    run = "mkdir -p site && cp -r pages/. site/ && gzip -kn site/*.html",
    out = "site/",
)

target(
    name = "test",
    driver = "bash",
    deps = {"site": ":site"},
    labels = ["test"],
    run = "grep -q '<h1>' site/index.html",
)
```

`COPY . .` became `glob("pages/**/*")`. Editing `serve.sh` no longer reruns
the site or its test.

You can run the parts on their own now:

```bash title="terminal"
heph run test //...
heph run //web:site --copy-out /tmp/site
```

## 3. Bring the tools

A build stage's base image was also where the tools came from. Choose per
target:

| The stage relied on | Use |
| --- | --- |
| A few programs | [`tools`](/docs/guides/pin-your-tools). The most precise choice: a new version reruns only the targets that use it. |
| A whole distribution, or packages from `apt` | [`oci.runner`](/docs/plugins/oci#running-targets-inside-a-container). The target runs inside the image you use today. This needs a Docker daemon. |
| `RUN --mount=type=cache` | A [scratch cache](/docs/concepts/scratch). |
| `RUN --mount=type=secret` | A [credential](/docs/concepts/credentials). |

## 4. Assemble the image

The final stage only copied files. That is a list of layers:

```python title="web/BUILD"
target(
    name = "img",
    driver = "oci.image",
    entrypoint = ["/usr/bin/serve.sh"],
    labels = ["build"],
    layers = [
        target(
            name = "bin_layer",
            driver = "oci.layer",
            prefix = "/usr/bin",
            srcs = [file("serve.sh")],
            strip = "web",
        ),
        target(
            name = "site_layer",
            driver = "oci.layer",
            prefix = "/srv",
            srcs = [":site"],
            strip = "web/site",
        ),
    ],
    platforms = ["linux/amd64", "linux/arm64"],
)
```

```bash title="terminal"
$ heph run //web:img --output digest --cat-out
sha256:175985174f40e2f6ac5a8d17ecea068743d2ac7be77a477a7a34d2b13bc2421d
```

Forcing the build again gives the same digest. For a base other than an empty
one, add `base =` with an `oci.pull` target. The files here suit both
platforms; when a binary differs per platform, use `layers_by_platform`.

Load it into Docker to run it, or push it from the graph:
[Build images and deploy](/docs/guides/deploy).

## 5. Delete the build stages

When `:img` replaces `:docker_img` everywhere, remove the old target and the
stages it used. Keep a Dockerfile only where something still needs `apt-get`.

## From Bake, Compose or Earthly

- **Bake.** Each target in the Bake file becomes a target. `contexts` that
  name another target become `deps`. A `matrix` becomes a
  [matrix](/docs/plugins/buildfile-matrix).
- **Compose.** Move `build:` out and point `image:` at what heph loaded. Keep
  the services. An [entrypoint](/docs/concepts/entrypoints) can build the
  images and then start them.
- **Earthly.** Earthly's company ended active maintenance in April 2025, and
  the community continues it as
  [EarthBuild](https://github.com/EarthBuild/earthbuild). If you move anyway,
  an Earthfile target becomes a heph target, `COPY +dep/file` becomes `deps`,
  and `SAVE ARTIFACT` becomes `out`.

## Checklist

- [ ] Tests run with `heph run test //...`, with no image build.
- [ ] Editing one source file doesn't rerun an unrelated step.
- [ ] Every base image is pinned by digest.
- [ ] Any Dockerfile left only installs packages.

## Sources

[Docker build cache](https://docs.docker.com/build/cache/) ·
[Cache backends](https://docs.docker.com/build/cache/backends/) ·
[Multi-platform builds](https://docs.docker.com/build/building/multi-platform/)
·
[Reproducible builds](https://docs.docker.com/build/building/reproducible-builds/)
·
[Exporting from a failed build](https://github.com/moby/buildkit/issues/1421)
·
[Earthly's announcement](https://earthly.dev/blog/shutting-down-earthfiles-cloud/)
