---
title: "Migrate from asdf and nvm"
description: Move the tool versions in .tool-versions and .nvmrc into the build itself, so a version change reaches everyone and re-runs exactly what it affects.
---

# Migrate from asdf and nvm

**Your situation:** You have a .tool-versions or .nvmrc file, and builds that
still differ between machines.

**Where you end up:** Each tool is a pinned, checksummed part of the build.
Nobody runs an install step after a pull.

**Compared on 28 December 2026.** asdf 0.20.3, nvm 0.42.0, mise 2026.12.20.
Tools change: check the date before you rely on a detail.

A version manager puts the right tool on your shell's `PATH`. It stops there:
your build doesn't know which version it ran with. heph makes the tool an
input of the build, like a source file.

## What you get

|  | With asdf or nvm | With heph |
| --- | --- | --- |
| A teammate bumps a version | Unless they added a shell hook, everyone runs `asdf install` or `nvm install`. | Nothing to run. The next `heph run` fetches the tool. |
| What the version affects | Nothing records it. Old build results stay as they are. | Every target that uses the tool runs again. The others stay cached. |
| Checking the download | asdf leaves it to each plugin. nvm checks the hash published by the mirror it downloads from. | The hash is in your repo, reviewed with the version. |
| A tool nobody declared | Found on `PATH` on some machines, missing on others. | `command not found`, on every machine. |
| Two versions in one repo | One per directory. | One per target. |
| Running and caching the build | Not their job. | Included, with a [cache you can share](/docs/guides/shared-cache). |

## When to stay

- **You only want tools in your shell.** heph doesn't change your interactive
  `PATH`. Typing `node` still finds whatever your shell finds, and so do many
  editors. You can keep the version manager for that and let heph own the
  build.
- **You need native Windows.** heph runs on Linux and macOS.

## If you use mise

mise is more than a version manager, so compare it on its own terms. It has
tasks with dependencies, skips tasks whose files haven't changed, and can
write a lock file with checksums.

|  | mise | heph |
| --- | --- | --- |
| Reusing earlier results by content | An artifact cache, marked experimental and switched on per task or project. | On for every target. |
| Sharing results | A remote cache, also experimental, on a server you host. | An S3, GCS or Azure bucket, an HTTP server or a shared directory. |
| A task reads a file it didn't declare | Runs anyway by default. `cache.sandbox` makes it fail, on Linux only. | The file isn't in the [sandbox](/docs/concepts/sandbox), so a path inside the repo fails, on Linux and macOS. Absolute paths to the host still work. |
| Tools on your interactive shell | Yes, installed on demand. | No. |

If mise's tasks are fast enough for you and nobody has been bitten by a stale
result, stay. heph earns its place when the graph and the cache are the point.

## 1. List what is pinned

```text title=".tool-versions"
jq 1.7.1
nodejs 22.12.0
terraform 1.10.2
```

Pick the provider for each line. [Pin your tools](/docs/guides/pin-your-tools)
has the full table; the short version:

| The tool | Use |
| --- | --- |
| Ships one binary per platform (jq, terraform, kubectl) | `http_fetch`, as below. |
| Is a runtime with its own files (Node, Python, Ruby) | [`nix`](/docs/plugins/nix), pinned to a nixpkgs commit. |
| Is the Go toolchain | The [Go plugin](/docs/plugins/go#toolchain-modes), which manages it. |

## 2. Move one tool

Give tools their own package, so every target names the same address:

```python title="tools/BUILD"
JQ_VERSION = "1.7.1"
JQ = {
    "darwin/arm64": (
        "macos-arm64",
        "0bbe619e663e0de2c550be2fe0d240d076799d6f8a652b70fa04aea8a8362e8a",
    ),
    "linux/amd64": (
        "linux-amd64",
        "5942c9b0934e510ee61eb3e30273f1b3fe2590df93933a93d7c58b81d19c8ff5",
    ),
    "linux/arm64": (
        "linux-arm64",
        "4dd2d8a0661df0b22f1bb9a1f9830f06b6f3b8f7d91211a1ef5d7c4f06a8b4a5",
    ),
}

def _download(platform):
    return target(
        name = "jq_download." + platform.replace("/", "-"),
        driver = "http_fetch",
        executable = True,
        sha256 = JQ[platform][1],
        url = "https://github.com/jqlang/jq/releases/download/jq-" + JQ_VERSION + "/jq-" + JQ[platform][0],
    )

JQ_DOWNLOAD = heph.core.matrix(
    axes = {"platform": ["darwin/arm64", "linux/amd64", "linux/arm64"]},
    cell = _download,
    default = {"platform": heph.core.os() + "/" + heph.core.arch()},
)

target(
    name = "jq",
    driver = "relocate",
    dep = JQ_DOWNLOAD.default,
    rename = "jq",
)
```

## 3. Use it in the build

```python title="app/BUILD"
target(
    name = "tags",
    driver = "bash",
    deps = [file("data.json")],
    labels = ["build"],
    tools = ["//tools:jq"],
    run = "jq -r '.tags[]' $SRC > $OUT",
    out = "tags.txt",
)
```

```bash title="terminal"
$ heph run //app:tags --cat-out
a
b
 INFO matched 1 targets
 INFO matched 1 / 1, done 4, err 0, running 0, cache 0 hit / 2 miss
```

There was no install step. A download that doesn't match its hash stops the
build before the tool runs:

```text title="output"
✗ //tools:jq_download.darwin-arm64
  fetch https://github.com/jqlang/jq/releases/download/jq-1.7.1/jq-macos-arm64: http_fetch: checksum mismatch …
  reached by: //app:tags → //tools:jq → //tools:jq_download.darwin-arm64
```

Before you change a version, ask what it touches:

```bash title="terminal"
$ heph inspect revdeps //tools:jq
//app:tags
```

## 4. Keep the tool within reach by hand

For the times you do want to type the command, add an
[entrypoint](/docs/concepts/entrypoints). It runs the repo's version in your
terminal:

```python title="tools/BUILD"
target(
    name = "jq-cli",
    driver = "bash",
    args = True,
    entrypoint = True,
    doc = "The repo's jq, for your terminal",
    tools = [":jq"],
    run = 'jq "$@"',
)
```

```bash title="terminal"
$ heph run //tools:jq-cli --raw -- --version
jq-1.7.1
```

## 5. Shrink the version file

Delete a line from `.tool-versions` once no script and no editor needs it.
While a tool is listed in both places, the two versions can differ: change
them in the same commit.

## From a whole environment

Devbox, Flox, devenv and dev containers describe an environment, not a list of
tools.

- **devenv** plugs in as it is. A [`devenv.runner`](/docs/plugins/devenv)
  target runs your commands inside the shell you already have.
- **Devbox and Flox** take their packages from nixpkgs. Move each one to a
  [`nix`](/docs/plugins/nix) target, or the lot to devenv.
- **Dev containers** can stay your editor's environment. To build in the same
  image, see
  [running targets inside a container](/docs/plugins/oci#running-targets-inside-a-container).

## Checklist

- [ ] Every tool the build calls is in `tools`, not on the host's `PATH`.
- [ ] Every download has a `sha256`, for each platform you build on.
- [ ] The install step is gone from the README and from CI.
- [ ] `.tool-versions` holds only what people type by hand, or is deleted.

## Sources

[asdf configuration](https://asdf-vm.com/manage/configuration.html) ·
[nvm](https://github.com/nvm-sh/nvm) ·
[mise task caching](https://mise.jdx.dev/tasks/caching.html) ·
[mise remote cache](https://mise.jdx.dev/tasks/remote-cache.html) ·
[mise lock file](https://mise.jdx.dev/dev-tools/mise-lock.html)
