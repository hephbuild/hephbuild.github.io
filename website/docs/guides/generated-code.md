---
title: "Generated code and formatters"
description: Run generators and formatters as targets that write into your tree, keep generated files out of git, and catch drift in CI.
---

# Generated code and formatters

**Your situation:** You have generators or formatters people run by hand, and
generated files that go stale or get committed by accident.

**Where you end up:** One command regenerates and formats everything, and CI
fails with a diff when someone forgot.

Most targets keep their outputs in the cache. A **codegen target** also writes
them into your source tree, where your editor, your compiler and `grep` can
see them. There are two kinds, and choosing between them is one question: who
owns the file?

| The file | Mode | In git? |
| --- | --- | --- |
| Is created by the build. Nobody edits it. | `codegen = "copy"` | No. heph keeps it in `.gitignore`. |
| Is yours. A tool rewrites it. | `codegen = "in_place"` | Yes. The rewrite is a diff you commit. |

Codegen needs a git repository: heph tells generated files from sources by
what git ignores.

## Generate files you don't commit

```python title="api/BUILD"
target(
    name = "gen",
    driver = "bash",
    codegen = "copy",
    labels = ["gen"],
    deps = [file("colors.txt")],
    run = "tr a-z A-Z < colors.txt > $OUT",
    out = "colors.gen.txt",
)
```

```bash title="terminal"
heph run //api:gen               # writes api/colors.gen.txt into the tree
heph tool codegen gitignore      # lists it in the managed block of .gitignore
```

Commit the `.gitignore` change. Run `heph tool codegen gitignore` again
whenever you add or remove a `copy` target.

Three things follow from a file being generated:

- **Globs skip it.** `glob("*.txt")` in the same package does not match
  `colors.gen.txt`, so a generated file never becomes an accidental input.
- **Consumers depend on the target, not the file.** `file("colors.gen.txt")`
  is refused, naming the target to depend on. With `deps = [":gen"]` the file
  arrives in the sandbox at the same path.
- **You rarely run it by name.** A codegen target writes to the tree whenever
  it is part of a run. Build something that depends on it and the tree is
  updated too.

Give generators a label, as `gen` above, so one command regenerates
everything:

```bash title="terminal"
heph run gen //...
```

## Format and fix files you do commit

```python title="notes/BUILD"
target(
    name = "fmt",
    driver = "bash",
    codegen = "in_place",
    labels = ["format"],
    deps = {"src": glob("*.txt")},
    out = "*.txt",
    run = 'for f in $SRC_SRC; do tr a-z A-Z < "$f" > "$f.up" && mv "$f.up" "$f"; done',
)
```

The same files are the input and the output. `out` is a glob pattern, relative
to the package.

```bash title="terminal"
heph run -e 'label(format)'      # every formatter in the repo
```

- **Make it idempotent.** Running the tool over its own output must change
  nothing. heph then sees a tree that already equals the output, and the next
  run is a cache hit.
- **Use the shared labels.** `format` and `fix` are the labels every package's
  `BUILD` formatter carries, so `label(fix)` runs yours with it.
- **Fixes survive a failure.** A fixer that exits 1 to 127 after fixing what
  it could still has those fixes written back, and the target still fails. For
  a tool that can leave a half-written file when it fails, use
  `codegen = "in_place_on_success"`. See
  [Fixes written back on failure](/docs/concepts/failures#fixes-written-back-on-failure).

:::warning
Don't point a `copy` target and an `in_place` target at the same file. Keep
generated and hand-written files apart, by name or by directory.
:::

## Verify in CI

Locally, running a codegen target fixes the tree. In CI, add `--frozen`: heph
computes the output, writes nothing, and fails with a diff when the tree
differs.

```bash title="terminal"
$ heph run -e 'label(format)' --frozen
✗ //notes:fmt · generated output differs from tree
  ╭─[diff]
  │ --- a/notes/a.txt
  │ +++ b/notes/a.txt
  │ @@ -1,2 +1,2 @@
  │  HELLO WORLD
  │ -hello again
  │ +HELLO AGAIN
  ╰────
```

`--frozen` applies to every codegen target the run reaches, named or not. So
the test run already checks the generators the tests depend on:

```bash title="terminal"
heph run test //... --frozen
heph run -e 'label(format) || label(fix) || label(gen)' --frozen
```

Two more checks belong next to it:

```bash title="terminal"
heph validate                          # two copy targets claiming one path, a stale .gitignore block
heph tool codegen gitignore --check    # the block alone
```

## When a file stops being generated

Remove a `copy` target and its file stays in your tree, still ignored, until
you say what it is:

```bash title="terminal"
heph tool codegen status                      # what needs a decision
heph tool codegen keep api/colors.gen.txt     # it is a source file from now on
heph tool codegen discard api/colors.gen.txt  # delete it
heph tool codegen why api/colors.gen.txt      # how heph classifies a path
```

## Generated Go code

Label the generator `go_src` and the Go plugin compiles its output with the
package, with no `deps` to write. See
[Set up a Go monorepo](/docs/guides/go-monorepo#5-wire-in-generated-code).

## Checklist

- [ ] Each generator is a `copy` target; each formatter an `in_place` target.
- [ ] Generators and formatters carry labels (`gen`, `format`, `fix`).
- [ ] The managed `.gitignore` block is committed.
- [ ] Nothing names a generated file with `file()`.
- [ ] CI runs with `--frozen`, and runs `heph validate`.
