---
title: "Query"
sidebar_position: 9
description: Dynamic target selection with a composable query language — boolean operators, label/package predicates, and the query() BUILD-file builtin.
---

# Query

The query plugin selects targets dynamically. Instead of listing targets by
address, you write a predicate — a boolean expression over labels, package
paths, and addresses — and heph resolves the matching set for you. New targets
that satisfy the predicate are picked up automatically as the repo grows;
targets that no longer match drop out without anyone editing a list.

A query expands into a **group** of matching targets, so you can pass it
anywhere a list of targets is accepted. See [group](/docs/plugins/group) for
how groups execute.

## Provider

A **provider** is a plugin that contributes targets to the graph without
registering its own execution driver — the targets it emits run on an existing
driver. The query plugin is a provider: it emits group targets that run on the
`group` driver. It registers **no** driver of its own.

## Enabling it

Built-in and always-on; no registration required in `.hephconfig`.

## Query language

Queries are written in a small expression language.

### Patterns

| Pattern | Matches |
|---------|---------|
| `//pkg` | exactly package `//pkg` |
| `//pkg/...` | `//pkg` and every package beneath it |
| `//pkg:name` | the single target `//pkg:name` |
| `.` | the current package |
| `./sub` | the sub-package relative to the current directory |
| `../sibling` | a sibling package |

A bare `//foo` (no `:`) is a **package** matcher. To match a specific target
address, include the colon: `//foo:bar`.

### Functions

| Function | Matches |
|----------|---------|
| `label(x)` | targets that carry label `x` |
| `driver(x)` | targets run by driver `x` — whole name, case-sensitive (e.g. `driver(credential)`) |
| `addr(//pkg:name)` | the target at that address |
| `package(//pkg)` | targets in exactly that package |
| `package_prefix(//pkg)` | targets in `//pkg` or any sub-package |
| `tree_output(pkg)` | targets whose codegen tree writes into `pkg` |

A label matches `[A-Za-z0-9_-]+` — ASCII letters, digits, `-`, and `_`. This
excludes `//`, `:`, `@` (address syntax), the query operators (`&& || ! ( )`),
and whitespace, so a label is never ambiguous with the syntax around it.
`label(x)` rejects an argument outside that grammar as a parse error, rather
than compiling into a predicate that quietly matches nothing.

### Operators

| Operator | Meaning |
|----------|---------|
| `a && b` | both must match |
| `a \|\| b` | either must match |
| `!a` | negate |
| `(…)` | grouping |

Precedence: `!` binds tightest, then `&&`, then `||`. Use parentheses to
override.

### Grammar

```text
or   := and ( "||" and )*
and  := not ( "&&" not )*
not  := "!" not | atom
atom := "(" or ")" | func | pattern
```

### Examples

```bash
# All lint targets under //cmd, excluding the vendor subtree
heph run -e '//cmd/... && label(lint) && !//cmd/vendor/...'

# Every target in either //a or //b
heph query -e '//a/... || //b/...'

# Targets generating code for the gen package
heph run -e 'tree_output(gen)'

# Combine group membership with a codegen scope
heph run -e '(//a/... || //b/...) && tree_output(gen)'

# Every credential target
heph query -e 'driver(credential)'
```

## Faster queries

`label()`, `driver()` and `tree_output()` are decided from what providers list,
without resolving each target they rule out. `heph query` then resolves every
match and prints only targets that exist.

Pass `--candidates` to skip that last step. It is faster, but may print a listed
target that does not exist.

```bash
heph query --candidates -e '//... && label(lint)'
```

## CLI: `-e` / `--expr`

`heph run` and `heph query` accept `-e <EXPR>` (long form `--expr`) as an
alternative to a positional target address. The flag and the positional
arguments are mutually exclusive — use one or the other.

```bash
heph run //pkg:name                  # positional address (unchanged)
heph run lint //pkg/...              # label + package matcher (unchanged)
heph run -e '//pkg/... && label(ci)' # query expression

heph query -e '//... && !//vendor/...'
```

The positional `<label> <package>` form takes one bare label — it has no
delimiters, so the label argument is checked against the label grammar. An
argument that isn't a valid label errors, and if it contains `&&`, `||`, `!`,
parentheses, or whitespace the error points at `-e` as the form to use
instead:

```bash
$ heph run 'lint && !go-lint' //...
× the first positional argument is a bare label, not a query expression — for
  `&&`, `||`, `!` or grouping use `-e`, e.g.
  -e 'label(lint) && !label(go-lint) && //...'

$ heph run -e 'label(lint) && !label(go-lint) && //...'
```

### Selecting whole packages

`heph run` refuses an expression that takes every target of whole packages
unless you pass `--dangerously-allow-all`. That is an expression bounded only
by package paths or a negation: `//pkg`, `//pkg/...`, `//... && !//vendor/...`,
`!label(slow)`. An address, `label()`, `driver()` or `tree_output()` joined
with `&&` bounds it, and needs no flag.

```bash
heph run -e '//app/...'                                  # refused
heph run -e '//app/...' --dangerously-allow-all          # every target under //app
heph run -e '//app/... && label(test)'                   # bounded by a label, no flag
heph run -e '//... && !//vendor/...' --dangerously-allow-all
```

:::warning
`--dangerously-allow-all` runs every target the selection matches, whatever
each one does — which is probably not what you meant. For example, `//...`
runs every package's `build-format`, which rewrites its `BUILD` files. Prefer
bounding the expression with a label instead.
:::

A union is bounded only if each branch is: `label(test) || //c/...` needs the
flag. The check reads the expression as written, so `!!label(x)` counts as
unbounded too. The refusal happens before anything builds. The positional
`all <PACKAGE_MATCHER>` form (`heph run all //app/...`) needs
`--dangerously-allow-all` as well. `heph query` never asks for the flag.

:::note
The old `-e`/`--exclude` flag was removed. Use `!` inside a query expression
to exclude targets — for example `//... && !//vendor/...` (on `heph run`,
with `--dangerously-allow-all`).
:::

:::note
`heph run` fails if a selector — whether a label, a package matcher, or a
`-e` expression — matches no targets, instead of silently building nothing.
`heph query` has no such check: an empty result is a valid answer.
:::

## `query()` in BUILD files

The `query()` builtin lets a BUILD file select targets dynamically, the same
way `file()` and `glob()` select files. Pass a query expression; `query()`
returns an address that the engine expands at build time.

```python title="BUILD"
# Build every target with the lint label in this subtree
target(
    name = "lint-all",
    driver = "group",
    deps = [query("//... && label(lint)")],
)
```

Relative patterns in a `query()` expression resolve against the package that
contains the BUILD file. `query()` sees sibling targets in the same BUILD
file — it opts out of the engine's automatic provider exclusion so the query
can enumerate its own package.

```python title="app/BUILD"
lib  = target(name = "lib",  driver = "bash", run = "...", out = "lib",  labels = ["lint"])
test = target(name = "test", driver = "bash", run = "...", out = "test", labels = ["lint"])
util = target(name = "util", driver = "bash", run = "...", out = "util")

# Selects //app:lib and //app:test; //app:util has no lint label.
target(
    name = "lint",
    driver = "group",
    deps = [query("label(lint)")],
)
```

### Targets that depend back on the query

A query can match a target that itself depends on the target holding the query.
Taking it would create a dependency cycle, so when heph meets the cycle while
resolving the query, it leaves the target out and prints a warning.

```python title="tools/BUILD"
target(
    name = "dep",
    driver = "bash",
    deps = [query("tree_output(inner)")],
    run = "cat $SRC > $OUT",
    out = "dep.txt",
)
```

```python title="inner/BUILD"
target(
    name = "c",
    driver = "bash",
    deps = ["//tools:dep"],     # leads back to the query
    codegen = "copy",
    run = "cat $SRC > $OUT",
    out = "c.txt",
)
```

```text
//tools:dep: query `tree_output(inner)` skips //inner:c, which would create a dependency cycle: //tools:dep → //inner:c → //tools:dep. If unintended, break the cycle; to silence this, exclude the target in the query
```

- **You need the target:** break the cycle, by removing one of the dependencies
  the warning lists.
- **You don't:** exclude it, and the warning goes away:
  `query("tree_output(inner) && !//inner:c")`.

A query that skips several targets prints one warning naming them, with the
first cycle.

## `@heph/query` addresses

Under the hood, `query()` and `-e` both produce `@heph/query` addresses. The
address format is:

```text
//@heph/query:query@expr=<expression>
```

You rarely need to write these by hand — `query()` and `-e` generate them for
you. The table in [Addresses → Built-in `@heph/*` packages](/docs/reference/addresses#built-in-heph-packages)
lists them for reference.
