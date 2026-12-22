---
slug: /
sidebar_position: 1
title: Introduction
description: What heph is, and how one set of commands serves people, agents and CI.
---

# Introduction

heph is the runtime for your repo. You, your agents and your CI all run the same
commands with the same tools, at the versions the repo pins. You define targets; heph
hashes their declared inputs, runs what changed in a sandbox, and reuses the rest.

> **The way to run everything.**

:::warning
Documentation for deprecated v0 can be found [here](https://hephbuild.github.io/heph).
:::

## What you get

- **Portable.** The repo pins its tools, so everyone runs the same versions, and
  switching branch switches them too.
- **Fast.** The same inputs reuse the last result, even one from another
  machine when you share a [remote cache](./guides/remote-cache.md).
- **Reproducible.** Repeat a CI run at your desk, with the same inputs and the
  same tools. OS-level isolation is on the roadmap. See
  [Reproducibility](./concepts/reproducibility.md).
- **Provable.** Look up the inputs behind any result. Signed results are on the
  roadmap.

## The model in one minute

A build is a directed graph of **targets**. Each target declares its inputs and
the action that produces its outputs. Before running anything, heph hashes the
inputs. A matching digest is a **cache hit** — heph returns the cached output
instead of rebuilding.

```python title="BUILD"
target(
    name = "server",
    driver = "bash",
    run = "go build -o $OUT .",
    deps = [glob("**/*.go"), "//gen:assets"],
    out = "server",
)
```

:::note

Every input you declare — sources, deps, the toolchain — is tracked. heph can't
track what you don't declare, so list everything a command reads. See
[Sandbox](./concepts/sandbox.md#what-the-sandbox-does-not-block).

:::

Build it, and watch heph rebuild only what changed:

```bash title="terminal"
$ heph run //app:server
0.565s · 1 / 1 done · 1 cached · 0 failed
```

## The same tools everywhere

Running the same command isn't enough if each machine has a different version
of the tool behind it. In heph, a tool is a target too, so its version lives in
the repo. This one comes from [Nix](./plugins/nix.md):

```python title="BUILD"
tools = target(
    name = "tools",
    driver = "nix",
    nixpkgs = "github:NixOS/nixpkgs/25.05",
    packages = ["pkgs.ripgrep"],
    programs = ["rg"],
)

target(
    name = "version",
    driver = "bash",
    tools = tools,
    run = "rg --version | head -1 > $OUT",
    out = "version.txt",
)
```

```bash title="terminal"
$ heph run //:version --cat-out
ripgrep 14.1.1
```

That is the version the repo pins, whatever `rg` the machine has, if any. On a
branch that pins an older one, the same command uses the older one. There is
nothing to upgrade or downgrade when you switch.

To run commands inside a whole environment instead of naming tools one by one,
use a [runner](./concepts/runners.md): a devenv shell or a container.

Nix, devenv or a container engine has to be installed on the machine first.

## Next steps

- [Your first build](./guides/first-build.md) — from empty repo to a cached
  build in four steps.
- [Targets &amp; rules](./concepts/targets.md) — how the graph is defined.
- [Reproducibility](./concepts/reproducibility.md) — what a reused
  result does and does not guarantee.
- [CLI reference](./reference/cli.md) — the commands you'll use daily.
