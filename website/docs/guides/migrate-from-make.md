---
title: "Migrate from Make"
description: Turn Makefile rules into cached targets, what you gain from it, and how each Make idea translates.
---

# Migrate from Make

**Your situation:** You have a Makefile that grew. Someone's fix for odd
results is "run make clean first".

**Where you end up:** The same steps run as targets that rebuild when content
changes, on any machine, with nothing to clean.

**Compared on 28 December 2026.** GNU Make 4.4.1 (and Apple's bundled 3.81).
Tools change: check the date before you rely on a detail.

Make asks one question: is this file older than the files it came from? heph
asks a different one: have I already run this exact command on this exact
content? Most of what you gain follows from that.

## What you get

|  | Make | heph |
| --- | --- | --- |
| Decides by | File times. `touch` rebuilds. New content with an old timestamp is missed. | Content. |
| You edit a recipe or `CFLAGS` | "Up to date", unless you made the Makefile a prerequisite or keep a stamp file. | Everything that used it reruns. |
| You forget a prerequisite | No warning. You get a stale result, or a failure that comes and goes. | The file isn't in the [sandbox](/docs/concepts/sandbox), so the command fails the first time. |
| A step produces the same bytes as before | Later steps rerun: the file is newer. | Later steps stay cached. |
| A colleague or CI already built it | Built again. Make keeps no store of results. | Downloaded, with a [shared cache](/docs/guides/shared-cache). |
| The version of each tool | Whatever is on `PATH`, unless the Makefile sets it. | An input you can [pin](/docs/guides/pin-your-tools). |
| Parallel | `-j`, safe only if every prerequisite is written down. | Always, from the same declarations that make it correct. |

## When to stay

- **Your Makefile is a short list of commands**, none is slow, and CI speed
  and reproducibility don't matter to you. Make is almost everywhere already,
  starts instantly and needs no explanation.
- **It is a C project with generated header dependencies** (`-MMD` and
  `-include`), and `ccache`. That fixes the worst of the table above.

## How the ideas translate

| Make | heph |
| --- | --- |
| `target: prerequisites` | `out` and `deps` |
| `$@`, `$<`, `$^` | `$OUT`, `$SRC`, or `$SRC_<name>` for a named group |
| `%.o: %.c` | A function that declares one target per name |
| `include common.mk` | `load()` |
| `VAR = value` | A variable in the `BUILD` file |
| `make test VAR=value` | A [param](/docs/concepts/params) |
| `.PHONY: test` | A target with no `out`. It is cached too: passing tests don't rerun. |
| `.PHONY: serve` | An [entrypoint](/docs/concepts/entrypoints) |
| `.PHONY: deploy` | `cache = False`, with an [approval gate](/docs/concepts/approval) |
| `make -j8` | Nothing to pass. `--jobs` lowers the limit. |
| `make -B` | `heph run --force`, which you should rarely need |
| `make clean` | Nothing. Outputs aren't in your tree. |
| Order-only prerequisites, `mkdir -p` rules | Nothing. The sandbox starts empty, with the output's directory ready. |

## 1. Start from the Makefile

```makefile title="Makefile"
CFLAGS = -O2
OBJECTS = main.o greet.o

app: $(OBJECTS)
	cc $^ -o $@

%.o: src/%.c src/greet.h
	cc $(CFLAGS) -c $< -o $@

.PHONY: test clean
test: app
	[ "$$(./app)" = hello ]
clean:
	rm -f app $(OBJECTS)
```

Set heph up with [Set up a repo](/docs/guides/set-up-a-repo). If the Makefile
is large, don't translate it in one go:
[Adopt heph in an existing repo](/docs/guides/adopt-an-existing-repo) shows
how to run it from heph first and move one rule at a time.

## 2. Turn the pattern rule into a function

```python title="rules.BUILD"
def c_object(name):
    return target(
        name = name + ".o",
        driver = "bash",
        deps = {
            "hdrs": glob("src/*.h"),
            "src": file("src/" + name + ".c"),
        },
        tools = ["//@heph/bin:cc"],
        run = "cc -O2 -c $SRC_SRC -o $OUT",
        out = name + ".o",
    )
```

`cc` is still the one on your machine. That is fine for the first pass.

## 3. Turn the other rules into targets

```python title="BUILD"
load("//rules.BUILD", "c_object")

target(
    name = "app",
    driver = "bash",
    deps = [c_object(n) for n in ["main", "greet"]],
    labels = ["build"],
    tools = ["//@heph/bin:cc"],
    run = "cc $SRC -o $OUT",
    out = "app",
)

target(
    name = "test",
    driver = "bash",
    deps = {"app": ":app"},
    labels = ["test"],
    run = '[ "$($SRC_APP)" = hello ]',
)
```

```bash title="terminal"
$ heph run test //...
 INFO matched 1 targets
 INFO matched 1 / 1, done 8, err 0, running 0, cache 0 hit / 4 miss
```

## 4. See the difference

Touch a file. Make would rebuild:

```bash title="terminal"
$ touch src/greet.c
$ heph run test //...
 INFO matched 1 targets
 INFO matched 1 / 1, done 8, err 0, running 0, cache 4 hit / 0 miss
```

Add a comment to `src/greet.c`. The compiler runs again and produces the same
object file, so nothing after it does:

```bash title="terminal"
$ heph run test //...
 INFO matched 1 targets
 INFO matched 1 / 1, done 8, err 0, running 0, cache 3 hit / 1 miss
```

One miss, for `greet.o`. The link and the test are hits.

:::note
heph keeps the latest result of each target on your machine. To go back and
forth between branches without rebuilding, keep more with
`cache = {"history": 5}` on the slow targets, or use a
[shared cache](/docs/guides/shared-cache).
:::

## 5. Keep the old command working

```makefile title="Makefile"
.PHONY: app test
app:
	heph run //:app --copy-out .
test:
	heph run test //...
```

People keep typing `make test`. Delete the file when they stop.

## Checklist

- [ ] No target wraps a whole `make all`.
- [ ] `make clean` is gone from the README and from CI.
- [ ] Anything that changes the world has `cache = False`.
- [ ] Compilers and generators are [pinned](/docs/guides/pin-your-tools).

## Sources

[GNU Make: rule syntax](https://www.gnu.org/software/make/manual/html_node/Rule-Syntax.html)
·
[GNU Make: parallel execution](https://www.gnu.org/software/make/manual/html_node/Parallel.html)
·
[GNU Make 4.4.1 announcement](https://lists.gnu.org/archive/html/info-gnu/2023-02/msg00011.html)
