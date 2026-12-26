---
title: "Relocate"
sidebar_position: 12
description: Give a target's files new paths, or leave some of them out, without copying them.
---

# Relocate

Gives the files of a target other paths, or leaves some of them out, without
copying a byte. Use it to pick one binary out of a larger output, rename a
tool, or lay files out for packaging.

To put several targets under one name without moving anything, use a
[`group`](./group.md).

## Driver

A driver is the engine that interprets a target and knows how to execute it.
This plugin registers the `relocate` driver, for the files of one target, and
the `heph.relocate.files` function, for those of [several](#relocating-several-targets).

## Enabling it

Built-in; always available. No configuration needed.

## Usage

```python title="app/BUILD"
# :lib outputs build/out/lib.txt and build/out/notes.md
target(
    name = "dist",
    driver = "relocate",
    dep = ":lib",
    strip_prefix = "app/build/out",
    prefix = "release",
    rename = {"app/build/out/notes.md": "release/README.md"},
)
```

| From                     | To                  |
|--------------------------|---------------------|
| `app/build/out/lib.txt`  | `release/lib.txt`   |
| `app/build/out/notes.md` | `release/README.md` |

## Paths

Every path in an option is written **from the workspace root**, package
included: `out = "build/server"` in package `app` is `app/build/server`.

`heph inspect outputs` prints the paths to match, and the resulting ones:

```bash title="terminal"
heph inspect outputs //app:lib
heph inspect outputs //app:dist
```

## Options

They apply in this order. Set at least one besides `dep` and `resources`.

| Key | Type | Meaning |
|-----|------|---------|
| `dep` | `string` | Required. The one target whose files get new paths. `\|group` and `[filter]` work. A `group` counts as one set of files. |
| `include` | `string` or `string[]` | Glob patterns of the files to keep: `*` within a path component, `**` across them, `{a,b}`, `[…]`. Default: every file. |
| `exclude` | `string` or `string[]` | Glob patterns of the files to leave out, after `include`. |
| `rename` | `string` or `map[string, string]` | New paths; see [below](#renaming). |
| `strip_prefix` | `string` | Leading directory removed from each path. Matches whole components: `a/out` is not a prefix of `a/output/x`. |
| `prefix` | `string` | Directory the files are put under, after `strip_prefix`. |
| `resources` | `dict` | What the target reserves while it runs. Default: nothing. See [Resources](/docs/concepts/resources). |

### Renaming

```python title="BUILD"
# String: the whole new path of the one file that is left.
rename = "bin/server"

# Map: exact paths to new ones. The other files follow strip_prefix and prefix.
rename = {"app/build/server": "bin/server"}
```

The string form needs exactly one file left after `include` and `exclude`, and
cannot be combined with `strip_prefix` or `prefix`.

## Relocating several targets

`heph.relocate.files` declares a target holding the files of many deps, and
returns its address:

```python title="BUILD"
heph.relocate.files(
    name = "etc",
    deps = ["//a:conf", "//b/c:conf"],
    strip_prefix = "{package}/out",
    prefix = "etc/{package}",
)
```

| From            | To                |
|-----------------|-------------------|
| `a/out/a.yml`   | `etc/a/a.yml`     |
| `b/c/out/c.yml` | `etc/b/c/c.yml`   |

It takes the driver's options, with these differences:

| Argument | Meaning |
|----------|---------|
| `name`   | Required. |
| `deps`   | Required. A list, or a dict of named deps so that `:etc\|lib` takes one name's files. |
| `rename` | Works on one set of files only. |
| `labels`, `doc` | Set on the target called `name`. |

A list is one **set** of files. A dict makes one set per name, and using
`{package}` splits each set by package. Options are checked against each set:
an `include` pattern must match a file in every one of them.

### The package placeholder

`{package}` stands for the package of each dep (`b/c` for `//b/c:conf`). It
works in `include`, `exclude`, `strip_prefix`, `prefix` and `rename`, in this
function only; the driver refuses it.

- For a dep in the root package it is empty and takes one `/` with it:
  `etc/{package}/x` becomes `etc/x`.
- It is refused for a `glob()` or a `file()` dep. Write the package out
  instead: `strip_prefix = "app/conf"`.

:::note
The function can declare helper targets named `<name>_relocate_…`. Depend on
`name`, not on them: their names can change.
:::

## Using it as a tool

A `relocate` that gives **one file** works in `tools`, run by its new file name.
Use it to put one binary of an
[unpacked archive](./archive.md#picking-one-file-from-a-larger-output) on a
target's `PATH`, or to rename a tool:

```python title="BUILD"
target(name = "tool2", driver = "relocate", dep = ":bin", rename = "tool2")

target(name = "use", driver = "bash", run = "tool2 > $OUT", out = "out.txt",
       tools = [":tool2"])
```

The one-file rule is checked when the consumer runs, not by `heph query` or
`heph validate`.

## Errors

An option that applies to nothing is an error, so a typo doesn't pass unseen:

- an `include` pattern or a `rename` key that matches no file;
- an `exclude` pattern that matches no file, unless it starts with `**`
  (`**/*.md`);
- a file left outside `strip_prefix` that `rename` doesn't place.

Also refused:

- two different files on one path, or a file under another's path (`etc` and
  `etc/x`);
- two new paths that differ only by case (`README` and `readme`), which are one
  file on macOS and two on Linux;
- a destination that is absolute or contains `..`.

## What does not move

- **Support files** keep their paths, and no option leaves them out.
- **Symlinks are not rewritten.** A relative link dangles unless its target
  moves with it. A link whose new location makes it point outside the
  workspace is an error in the target that reads it.
- **`transitive`** settings of the dep still reach the consumers, so a
  relocated tool keeps the tools and environment it needs.

## Caching

A `relocate` stores nothing in the cache; the dep stays cached as it was.
Consumers rerun when the dep's content or a resulting path changes. Rewriting
the options so they give the same paths keeps consumers cached.

The dep's content counts as a whole: a change to a file `include` left out can
still rerun consumers. Select an output group (`dep = ":bin|x"`) to depend on
that group alone.
