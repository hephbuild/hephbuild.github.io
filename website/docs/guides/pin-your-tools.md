---
title: "Pin your tools"
description: Give every person, agent and CI job the same version of each tool, chosen by the repo.
---

# Pin your tools

**Your situation:** You have targets that work on your machine because of what
is installed on it.

**Where you end up:** Each tool is a target with a version in the repo, and
switching branch switches tools.

A build that calls "whatever `protoc` is installed" gives different results on
different machines. In heph a tool is a target, so its version is a line in a
`BUILD` file: reviewed, branched and cached like everything else.

## Choose how each tool is provided

| The tool | Provide it with | Pinned? |
| --- | --- | --- |
| Is already installed everywhere, and its version doesn't matter | [`//@heph/bin:<name>`](/docs/plugins/hostbin) | No. Each machine uses its own. |
| Is packaged in nixpkgs | A [`nix`](/docs/plugins/nix) target | Yes, by a nixpkgs commit. |
| Ships as a release binary or archive | [`http_fetch`](/docs/plugins/http-fetch), with [`archive.extract`](/docs/plugins/archive) for an archive | Yes, by `sha256`. |
| Ships as a GitHub release asset, possibly private | [`heph.gh.release_asset`](/docs/plugins/gh) | Yes, by `sha256`. |
| Is built from this repo | An ordinary target. Its output is the tool. | Yes, by its sources. |
| Is the Go toolchain | The Go plugin's [`gotool`](/docs/plugins/go#toolchain-modes) option | Yes, by version and checksum. |
| Is a whole environment: dozens of programs, services, shell setup | A [runner](/docs/concepts/runners) | Yes, by the environment's lock file or image digest. |

## Give every tool one address

Put tools in one package and let consumers name the address, never the
mechanism. You can then change how a tool is provided in one place.

```python title="tools/BUILD"
target(
    name = "jq",
    driver = "nix",
    nixpkgs = "github:NixOS/nixpkgs/b6018f87da91d19d0ab4cf979885689b469cdd41",
    packages = ["pkgs.jq"],
    programs = ["jq"],
)
```

```python title="app/BUILD"
target(
    name = "tags",
    driver = "bash",
    tools = ["//tools:jq"],
    deps = [file("data.json")],
    run = "jq -r '.tags[]' data.json > $OUT",
    out = "tags.txt",
)
```

```bash title="terminal"
heph run //app:tags --cat-out
```

## From nixpkgs

Write the **full 40-character commit** in `nixpkgs`, as above. A branch or a
tag still works, but each machine resolves it when it first runs, so two
machines can hold different versions. With a full commit, a machine whose
results are all in the [shared cache](/docs/guides/shared-cache) doesn't run
Nix at all.

Find the commit a branch is at:

```bash title="terminal"
nix flake metadata github:NixOS/nixpkgs/nixos-unstable
```

Nix has to be installed on every machine, CI included.

## From a release download

`http_fetch` downloads one file and checks its `sha256`. Releases differ per
platform, so declare one download per platform with a
[matrix](/docs/plugins/buildfile-matrix), and let `default` pick the one for
this machine:

```python title="tools/BUILD"
ASSETS = {
    "darwin/arm64": "jq-macos-arm64",
    "linux/amd64": "jq-linux-amd64",
    "linux/arm64": "jq-linux-arm64",
}
SHA256 = {
    "darwin/arm64": "0bbe619e663e0de2c550be2fe0d240d076799d6f8a652b70fa04aea8a8362e8a",
    "linux/amd64": "5942c9b0934e510ee61eb3e30273f1b3fe2590df93933a93d7c58b81d19c8ff5",
    "linux/arm64": "4dd2d8a0661df0b22f1bb9a1f9830f06b6f3b8f7d91211a1ef5d7c4f06a8b4a5",
}

def _download(platform):
    return target(
        name = "jq_download." + platform.replace("/", "-"),
        driver = "http_fetch",
        url = "https://github.com/jqlang/jq/releases/download/jq-1.7.1/" + ASSETS[platform],
        sha256 = SHA256[platform],
        executable = True,
    )

JQ = heph.core.matrix(
    axes = {"platform": ["darwin/arm64", "linux/amd64", "linux/arm64"]},
    cell = _download,
    default = {"platform": heph.core.os() + "/" + heph.core.arch()},
)

target(
    name = "jq",
    driver = "relocate",
    dep = JQ.default,
    rename = "jq",
)
```

- Each platform is a target of its own, such as
  `//tools:jq_download.linux-amd64`, so a laptop can package another
  platform's binary. `//tools:jq` is the one for this machine.
- On a platform that isn't in the list, `default` matches nothing and the
  `BUILD` file fails to load, listing the platforms it has.
- A tool is called by its file name. `relocate` renames `jq-macos-arm64` to
  `jq` without copying it.
- Leave `sha256` out on the first run and heph warns with the hash of what it
  downloaded. Paste it in.
- For an archive, add an `archive.extract` target with `include` naming the
  one binary. See
  [Using an unpacked binary as a tool](/docs/plugins/archive#using-an-unpacked-binary-as-a-tool).

:::warning
Don't download with `curl` in a `bash` target. Nothing checks the bytes, and
the target only re-runs when its command text changes.
:::

## From the machine, for now

`//@heph/bin:<name>` is the program of that name on the host `PATH`. It needs
no setup, and it is honest: the tool is declared, and a machine without it
fails with a clear error. It is not pinned. Use it for programs whose version
never matters, and as a first step for the rest.

```python title="BUILD"
tools = ["//@heph/bin:git"],
```

## A whole environment

When targets need an environment and not a list of programs, describe it once
as a **runner** and run targets inside it:

```python title="tools/devenv/BUILD"
target(
    name = "runner",
    driver = "devenv.runner",
    deps = glob("devenv.*"),
)
```

```yaml title=".hephconfig"
plugins:
  - builtin: bash
    options:
      runner: "//tools/devenv:runner"
```

Every `bash` target now runs inside that devenv shell. A target's own `tools`
still come first on `PATH`, and `runner = "local"` opts one target out. See
[Runners](/docs/concepts/runners), [Devenv](/docs/plugins/devenv) and, for a
container, [OCI](/docs/plugins/oci#running-targets-inside-a-container).

Prefer `tools` when a target needs two or three programs: the edge is narrow,
and changing one tool re-runs only its users. A runner is one input shared by
everything under it.

## Check what a target really runs

```bash title="terminal"
heph inspect deps //app:tags            # the tools are listed with the deps
heph tool coreutils which sed           # is this one of heph's builtins?
heph run //app:tags --shell             # then: type -a jq
```

`sed`, `tar`, `grep` and the other
[builtin utilities](/docs/concepts/builtin-tools) ship with heph and behave
the same on Linux and macOS. You don't pin those.

## When a tool keeps its own cache

A compiler cache or a package download cache is not an output and not an
input. Declare it as a [scratch cache](/docs/concepts/scratch), so it survives
between runs without entering any cache key.
