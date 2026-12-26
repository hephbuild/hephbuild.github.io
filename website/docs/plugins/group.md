---
title: "Group"
sidebar_position: 6
description: Bundle targets under one address.
---

# Group

Groups multiple targets under one address. A group is **transparent**: it never
runs and has no outputs of its own. A target that depends on it gets its
members instead.

To give files other paths or leave some out, use
[`relocate`](./relocate.md).

## Driver

A driver is the engine that interprets a target and knows how to execute it.
This plugin registers the `group` driver.

## Enabling it

Built-in; always registered by the heph engine. No configuration or plugin
registration needed — the `group` driver is automatically available to all
builds.

## Usage

```python title="BUILD"
target(
    name = "g",
    driver = "group",
    deps = [":t1", ":t2"],
)
```

`deps` is the driver's only option.

## Naming deps

Give `deps` a dict to let consumers take part of the group:

```python title="BUILD"
target(
    name = "g",
    driver = "group",
    deps = {
        "lib": [":a", ":b"],
        "data": [":c"],
    },
)

target(
    name = "app",
    driver = "bash",
    deps = [":g|lib"],   # :a and :b only; a change to :c keeps app cached
    run = "cat $SRC > $OUT",
    out = "app.txt",
)
```

`:g` still takes every dep. A name the group doesn't declare is an error.

## Upgrading from a group that moved files

`include`, `exclude`, `strip_prefix`, `prefix`, `rename` and `resources` are no
longer accepted on a `group`: setting one is an error. Replace the group with:

- **one dep:** `driver = "relocate"`, with `deps` changed to `dep`;
- **several deps:** [`heph.relocate.files`](./relocate.md#relocating-several-targets).

```python title="BUILD"
# before
target(
    name = "etc",
    driver = "group",
    deps = ["//a:conf", "//b:conf"],
    strip_prefix = "out",
    prefix = "etc",
)

# after
heph.relocate.files(
    name = "etc",
    deps = ["//a:conf", "//b:conf"],
    strip_prefix = "{package}/out",
    prefix = "etc",
)
```

Check these when you move one over:

- **Paths start at the workspace root only.** Patterns relative to the dep's
  package no longer match: `exclude = ["out/secret"]` on a dep in `app` becomes
  `["app/out/secret"]`.
- **`strip_prefix` must fit every file that is left.** It used to skip the
  ones it didn't fit.
- **An `exclude` pattern must match a file**, unless it starts with `**`.
- **`resources`** moves to the `relocate`. On a group that only collects, drop
  it.
