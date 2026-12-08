---
title: "Addresses"
sidebar_position: 3
description: How targets are named — package, name, output-group selector, and the built-in @heph packages.
---

# Addresses

Every target has an **address**: the `//`-prefixed path that names it across the
whole workspace. You use addresses on the command line and wherever one target
references another.

```text
//app:server
//lib/auth:lib
//proto:api
```

## Anatomy

```text
//lib/auth:lib
  └──┬──┘ └┬┘
  package  name
```

- **package** — the workspace-relative directory, after the `//`. The root
  package is the empty string, written `//:name`.
- **name** — the target's name within that package, after the `:`. A name
  may not contain `@`, `:`, `|`, `/` or a space; a BUILD file that declares one
  fails to evaluate.

## Relative forms

You can write addresses relative to the current package instead of spelling out
the full `//package:name` path. In BUILD files heph resolves them against the
package that owns the file; on the command line they resolve against the package
that matches the current working directory.

| Form | Resolves to |
|------|-------------|
| `:name` | `//current/pkg:name` |
| `./sub:name` | `//current/pkg/sub:name` |
| `../sibling:name` | `//current/sibling:name` |

See [Buildfile → Relative addresses](/docs/plugins/buildfile#relative-addresses) for examples in BUILD files.

## Package matchers

Some commands (such as `heph inspect packages`) accept a **package matcher**
instead of a single address. Matchers select one or more packages at once.

| Pattern | Selects |
|---------|---------|
| `//pkg` | exactly `//pkg` |
| `//pkg/...` | `//pkg` and every package beneath it |
| `.` | the package matching the current working directory |
| `...` | the current package and every package beneath it |
| `./sub` | `//current/pkg/sub` |
| `./sub/...` | `//current/pkg/sub` and everything beneath it |
| `../sibling` | `//current/sibling` |

```bash
# All packages rooted at //lib:
heph inspect packages //lib/...

# Packages in and below the current directory:
heph inspect packages ...
```

## Address arguments

An address can carry arguments after `@`, comma-separated:

```text
//go/payments:test_run@test=TestCharge,v=host
'//go/payments:test_file@test="TestCharge|TestChargeDeclined",v=host'
```

Put a value that holds a `,`, a `|` or a space in double quotes, and quote the
whole address for your shell. A target takes only the arguments it is known to take: its
[params](/docs/guides/attached-targets#params), and its provider's own
arguments (the Go plugin's `v`, the filesystem plugin's `f`, `p`, `e`, …).
Any other argument is refused, and the message names what the target does
take. A target declared with `target()` and no `params` takes none.

`heph run --param KEY=VALUE` adds an argument to the one address it runs, with
no quoting needed.

## Output-group selector

A target can publish several [output groups](/docs/plugins/exec#output-groups).
Append `|group` to an address to depend on just one of them:

```text
//app:compile|bin     # only the "bin" group of //app:compile
```

Without a selector, the address refers to the target's default output group.

## Built-in `@heph/*` packages

Some plugins expose targets under reserved `@heph/*` packages. They are resolved
on demand — you reference them, you don't define them.

| Address | Owned by | Purpose |
|---------|----------|---------|
| `//@heph/bin:<tool>` | [Hostbin](/docs/plugins/hostbin) | Wrap a binary already on the host `PATH`. |
| `//@heph/fs:file@f=<path>` | [Filesystem](/docs/plugins/fs) | Reference a single workspace file. |
| `//@heph/fs:glob@p=<pattern>@e=<excludes>` | [Filesystem](/docs/plugins/fs) | Reference files by glob. |
| `//@heph/query:query@expr=<expr>` | [Query](/docs/plugins/query) | Group targets matching a query expression. |
| `//@heph/go/std/<pkg>` | [Go](/docs/plugins/go) | A Go standard-library package. |
| `//@heph/go/thirdparty/<module>@<version>` | [Go](/docs/plugins/go) | A pinned third-party Go module. |
| `//@heph/introspect:outputs` | engine | A target's own declared outputs, used by in-place [codegen](/docs/concepts/codegen). |

:::tip
You rarely type the `@heph/fs` or `@heph/query` addresses by hand. Use the
`file()`, `glob()`, and `query()` [builtins](/docs/plugins/buildfile#authoring-build-files)
to generate them, or pass `-e <expr>` directly to `heph run` / `heph query`.
The table is here so you can recognize them in a dependency graph.
:::
