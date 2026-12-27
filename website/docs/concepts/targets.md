---
title: Targets
description: What a target is made of, how it is addressed, and how to get at what it produces.
---

# Targets

A **target** is the unit of work in heph: a name, a set of inputs, and the
action that turns those inputs into outputs.

```python title="app/BUILD"
target(
    name = "bundle",
    driver = "bash",
    labels = ["build"],
    deps = [glob("src/**/*")],
    tools = ["//tools:esbuild"],
    run = "esbuild src/main.ts --bundle --outfile=$OUT",
    out = "bundle.js",
)
```

## What a target is made of

| Field | Says | More |
|---|---|---|
| `name` | What it is called in its package. | [Addresses](/docs/reference/addresses) |
| `driver` | What runs it: a shell command, a download, an image build. | [Plugins](/docs/plugins) |
| `deps` | The files and targets it reads. | [Dependencies](/docs/concepts/dependencies) |
| `tools` | The programs on its `PATH`. | [Tool files](/docs/plugins/exec#tool-files) |
| `out` | The files it produces. | [Output groups](/docs/plugins/exec#output-groups) |
| `labels` | What kind of target it is, so you can run a kind. | [Labels, by example](/docs/by-example/labels-and-queries) |
| `cache` | Whether and where its result is stored. | [Caching](/docs/concepts/caching) |

The rest of the fields belong to the driver. Each driver's page lists its own.

## Addresses

A target in the `BUILD` file of `lib/auth` named `lib` is `//lib/auth:lib`. `//`
is the root of the workspace:

```text
//app:server
//lib/auth:lib
//proto:api
```

See [Addresses and selection](/docs/reference/addresses) for relative forms,
patterns and expressions.

## The dependency graph

Naming a target in another's `deps` or `tools` makes an edge. A target runs only
once everything it depends on has produced its outputs, and targets that don't
depend on each other run at the same time.

| Term | Meaning |
|---|---|
| `target` | A named, cacheable unit of work. |
| `hashin` | The hash of a target's complete inputs. |
| `cache hit` | A hashin already present in the cache. |
| `sandbox` | The isolated directory an action runs in. |

:::tip
Keep targets small and explicit. The finer the graph, the more heph can cache
and parallelize.
:::

## Using a target's outputs

After `heph run`, a target's outputs are in the cache, not in your tree. A few
flags bring them to you.

### List output paths

Print each output file path to stdout, one per line:

```bash title="terminal"
heph run //app:bundle --list-out
```

### Print output contents

Stream the contents of every output artifact to stdout:

```bash title="terminal"
heph run //app:bundle --cat-out
```

`--cat-out` and `--list-out` are mutually exclusive.

### Copy outputs to a directory

Copy all output artifacts into a local directory, creating it if it does not
exist:

```bash title="terminal"
heph run //app:bundle --copy-out dist/
```

Relative paths resolve against the current directory; absolute paths are used
as-is. The copied tree mirrors the workspace-relative artifact paths — the
same layout `--list-out` prints.

If two targets, members of a `group` included, output different files at the
same path, the command fails, names both, and copies nothing. Copy each into its own
directory, or give one new paths with [`relocate`](/docs/plugins/relocate).
Identical files at one path are fine.

### Selecting specific output groups

When a target declares multiple named [output groups](/docs/plugins/exec#output-groups),
use `--output` to restrict any of the above flags to one or more groups:

```python title="BUILD"
target(
    name = "compile",
    driver = "bash",
    run = "go build -o $OUT_BIN .; go doc . > $OUT_DOC",
    out = {
        "bin": "app",
        "doc": "app.txt",
    },
)
```

```bash title="terminal"
heph run //app:compile --output bin --copy-out dist/
heph run //app:compile --output bin --output doc --list-out
```

`--output` is repeatable. When omitted, all groups are included. Requesting a
name the target does not declare is an error.
