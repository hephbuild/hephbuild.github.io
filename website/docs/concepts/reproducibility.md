---
sidebar_position: 2
title: Reproducibility
description: How heph makes results repeatable, and how to write commands that stay that way.
---

# Reproducibility

A target is **reproducible** when running it again with the same inputs gives the
same result. heph helps by controlling what goes in: it gives each command the
same declared inputs, tools and environment, wherever it runs.

## What heph does

1. **Inputs are hashed before anything runs.** Sources, tool versions,
   environment and target definition all fold into one digest.
2. **Every run gets the same things.** A command runs in its own
   [sandbox](/docs/concepts/sandbox) with the tools and settings the repo
   declares. That lets you repeat a CI run at your desk.
3. **Results are reused.** The same digest returns the stored output instead of
   running the command again.

## Keeping commands repeatable

heph keeps the inputs the same. To get the same output too:

- Declare everything a command reads, so heph runs it again when any of it
  changes.
- Pin your tools, for example with [Nix](/docs/plugins/nix).
- Keep timestamps and random values out of outputs.

Set `cache = False` on a target that should run every time:

```python title="BUILD"
target(
    name = "stamp",
    driver = "bash",
    run = "date > $OUT",
    out = "stamp.txt",
    cache = False,
)
```

## Path names must be UTF-8

Every path heph reads — a package directory, a source file matched by a
`glob()`, an entry discovered while walking the tree — must be valid UTF-8.
A name that isn't fails the build instead of being silently skipped:

```text
directory entry name is not valid UTF-8: ... heph paths must be UTF-8 —
rename it, or `fs.skip` the containing directory
```

Rename the entry, or add its directory to
[`fs.skip`](/docs/reference/configuration#fs--workspace-ignore-patterns) to
exclude it from every walk.

heph does not apply Unicode normalization to path names either: two
differently-encoded spellings of the same characters (e.g. composed vs.
decomposed accents) are treated as distinct names, matching what the
filesystem itself stores.
