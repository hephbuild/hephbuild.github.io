---
title: "Inspecting the graph"
description: Use heph inspect to answer why a target rebuilt, what it depends on, and what a provider produced.
---

# Inspecting the graph

When a build does something surprising — a target rebuilds when you expected a
[cache hit](/docs/concepts/caching), or a dependency isn't where you think — the
`heph inspect` subcommands show you the engine's view. See the
[CLI reference](/docs/reference/cli) for full flag detail.

The `hashin`, `hashout`, `spec`, `def`, and `deps` subcommands accept both
absolute addresses (`//pkg:name`) and
[relative](/docs/reference/addresses#relative-forms) forms resolved against the
current working directory's package.

## "Why did this rebuild?"

A target rebuilds when its input hash changes. Compare the hash across runs to
find what moved:

```bash title="terminal"
heph inspect hashin //app:server
heph inspect hashin :server        # same, from inside app/
```

The input hash (`hashin`) folds in every declared input. If it changed, an input
changed. To see what each input contributed, add `--inputs`:

```bash title="terminal"
heph inspect hashin --inputs //app:server
```

A dependency marked `keyed_on=inputs` counts by its own input hash rather than
its output. See
[What dependents are keyed on](/docs/concepts/caching#what-dependents-are-keyed-on).

Pair the input hash with the output hash to confirm what the target produced:

```bash title="terminal"
heph inspect hashout //app:server
```

## "What does this depend on?"

Print a target's dependency edges, or explore them interactively:

```bash title="terminal"
heph inspect deps //app:server
heph inspect deps //app:server -i      # interactive explorer
```

## "Where is this target used?"

The reverse of `deps`: scan the workspace for every target that declares a given
target as a direct input.

```bash title="terminal"
heph inspect revdeps //lib:core
```

Output is one address per line. To narrow the search to a subset of packages,
pass `--scope` with a package matcher:

```bash title="terminal"
heph inspect revdeps //lib:core --scope //cmd/...
```

You can also pass a file path instead of a target address — heph resolves it to
the corresponding file target automatically:

```bash title="terminal"
heph inspect revdeps ./config/defaults.yaml
```

A file matched only by a `glob()` has no edge of its own: the command prints
nothing for it. Look for the targets that use the glob instead.

Only direct edges are checked; transitive users are not included. A target that
uses `//lib:core` indirectly (through another library) does not appear unless it
also declares `//lib:core` as an explicit input.

## "How are these two targets connected?"

`deps` and `revdeps` show a target's immediate neighbors. When you need to know
*how* two targets relate several hops apart, `path` prints the shortest chain
linking them:

```bash title="terminal"
heph inspect path //cmd/server:bin //lib:core
```

Argument order doesn't matter — heph searches both directions and always prints
the chain from the dependent to the dependency, one address per line. Like
`revdeps`, it also accepts a file path in place of either address.

If the two targets aren't connected, stdout stays empty and the reason is
logged instead — useful when scripting a check for "is A reachable from B?".

## "What provider_state applies to this package?"

A BUILD file can call `provider_state(provider="X", ...)` to configure a
provider for its package — and, depending on the provider, for descendant
packages too. `heph inspect states` shows where those declarations live and
what reaches a given package:

```bash title="terminal"
heph inspect states                           # every declaration in the workspace
heph inspect states //cmd/...                 # scoped to a matcher
heph inspect states //cmd/server --inherited  # the whole chain //cmd/server is handed
heph inspect states -p go --json              # narrow to one provider, machine-readable
```

Packages that declare nothing are omitted, so empty output means "no state
here". Add `--inherited` to also see what a package picks up from its
ancestors — each line is tagged with the package that declared it, root
first. Which of two declarations wins when they share a key is the
provider's own policy (the [Go plugin](/docs/plugins/go#provider_state--per-package-configuration),
for example, applies its own `recursive` and closest-wins rules); this
command only reports what applies, not who wins.

## "What did the provider produce?"

A [provider](/docs/plugins) turns BUILD files (or generated sources) into target
specs, which a [driver](/docs/plugins) then resolves into a definition. Inspect
each stage:

```bash title="terminal"
heph inspect spec //app:server     # the raw spec the provider emitted
heph inspect def //app:server      # the resolved definition (inputs, outputs, sandbox)
```

`spec` is what the provider produced before any driver interpreted it; `def` is
the fully resolved form the engine executes.

## Listing what exists

```bash title="terminal"
heph inspect packages              # all packages
heph inspect packages cmd/...      # packages under a matcher
heph inspect functions             # provider-exposed BUILD functions
heph inspect labels                # every label declared across the workspace
heph inspect labels //cmd/...      # labels scoped to a matcher
heph inspect labels --exact        # only labels of targets that exist
```

`functions` lists every provider function available in BUILD files, with its
typed signature — for example `fs.glob(pattern: string) -> list[string]`.
Useful when a provider adds its own callable beyond the core
[builtins](/docs/plugins/buildfile#authoring-build-files), or to check argument
names and types before writing a call.

`labels` prints the sorted, deduplicated set of labels declared across every
matching target — a quick way to see what labels exist in a package before
writing a [query](/docs/plugins/query) predicate against them.

By default the labels come from what providers list, without resolving any
target. That is fast, but a target that is listed and does not exist can still
contribute a label — for example a Go `test` target in a package with no tests.
`--exact` resolves every matching target and prints only the labels of targets
that exist, at the cost of a slower run.

## "Where did my failure's log and traces go?"

After a failed run, `heph inspect failure` prints what went wrong, at which
stage, and where the target's log, [`failure_out`](/docs/concepts/failures)
files and written-back fixes were kept. It builds nothing, and works for a
failure before the run too (a BUILD file that does not evaluate, a definition
that does not parse):

```bash title="terminal"
heph inspect failure //web:e2e
heph inspect failure //web:e2e --json   # null when nothing is recorded
```

See [Failed targets](/docs/concepts/failures#finding-a-failure).

## Reproducing the environment

To go past inspection and actually poke at a failing target, open its
[sandbox](/docs/concepts/sandbox):

```bash title="terminal"
heph run //app:server --shell
```
