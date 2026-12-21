---
slug: /
sidebar_position: 1
title: Introduction
description: What heph is, and how one set of commands serves people, agents and CI.
---

# Introduction

heph is the runtime for your repo. You, your agents and your CI all run the same
commands, and heph handles the tools, caching and credentials. You define targets; heph
hashes their declared inputs, runs what changed in a sandbox, and reuses the rest.

> **The way to run everything.**

:::warning
Documentation for deprecated v0 can be found [here](https://hephbuild.github.io/heph).
:::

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

## Next steps

- [Your first build](./guides/first-build.md) — from empty repo to a cached
  build in four steps.
- [Targets &amp; rules](./concepts/targets.md) — how the graph is defined.
- [Reproducibility](./concepts/reproducibility.md) — what a reused
  result does and does not guarantee.
- [CLI reference](./reference/cli.md) — the commands you'll use daily.
