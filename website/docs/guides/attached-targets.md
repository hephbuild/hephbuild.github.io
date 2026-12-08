---
title: "Attached targets"
sidebar_position: 5
description: Document a target, give it params, and attach it to the files and lines it runs for, so editors and agents can find the right command.
---

# Attached targets

An **attached target** says what it is for and which files and lines it
belongs to. heph then answers "how do I run or test this file?" with a ready
command: `heph inspect file` prints it, and an editor shows it as a **Run** or
**Debug** lens above the line.

A target describes itself with four optional fields:

| Field | What it is |
|---|---|
| `doc` | A title and a body, shown on a lens, a hover and a completion. |
| `params` | Named values the target reads as `${param:<name>}`. A param with no default makes the target a **family**: one target per value. |
| `attach` | The files, lines and pattern matches the target sits on, and which param values a match binds. |
| `endpoints` | The named ports an entrypoint serves a debugger on. Entrypoints only. |

```python title="db/BUILD"
target(name = "seed", driver = "bash", entrypoint = True,
    doc = "Seed the dev database",
    run = '"$SRC_seed" fixtures.yaml', deps = {"seed": "//tools:seed"},
    attach = [heph.core.attach("fixtures.yaml", line = 1)])

target(name = "migrate", driver = "bash", entrypoint = True,
    doc = """Apply migrations

    Runs every pending migration against $DATABASE_URL.""",
    run = '"$SRC_migrate" up', deps = {"migrate": "//tools:migrate"},
    attach = ["migrations/*.sql"])                  # a lens on every migration
```

`doc`, `attach` and `endpoints` never change a target's cache key: editing a
doc or an attach entry rebuilds nothing. A param's **value** does: `//p:t@test=A`
and `//p:t@test=B` are two targets.

The four names are reserved: no driver option may use them.

## `doc`

A string, dedented like a Python docstring. The first non-empty line is the
title; the lines after it are the body. Without a `doc`, the title is the
target's name.

heph never refuses a doc. It strips a leading Markdown heading marker, cuts the
title at 120 characters and the whole doc at 16 KiB, with a warning.

## Params

```python title="go/BUILD"
target(name = "test_one", driver = "bash", entrypoint = True,
    doc = "Run one test",
    params = {
        "test": heph.core.param(),                 # required
        "count": heph.core.param(default = "1"),   # optional
    },
    attach = ["*_test.go"],
    run = 'go test -run "^(${param:test})$" -count ${param:count} ./...')
```

- Names match `[a-z][a-z0-9_]{0,31}`, at most 8 per target.
- `${param:<name>}` is substituted only in `run` and `env` of the
  [`exec`/`bash`](/docs/plugins/exec) drivers, and in the
  [`http_fetch`](/docs/plugins/http-fetch) `url`. Anywhere else (a dep, an
  output, a label) it is refused, so a value never picks an edge or an output.
- A target that declares no params is left alone: bash's own
  `${param:offset}` survives.

### Binding a param

Bind a value in the [address](/docs/reference/addresses#address-arguments), or
with `--param`, which needs no quoting:

```bash title="terminal"
heph run //go:test_one@test=TestParse
heph run --param test=TestParse //go:test_one          # the same run
heph run --param test=TestParse --param count=3 //go:test_one
```

`--param KEY=VALUE` is repeatable, one param per flag, and binds the **one**
address `heph run` names. It is refused with a selection (`//pkg/...`, `-e`, a
label), with a key given twice, and with a key the address already binds to
another value.

A value is 1 to 65,536 bytes and must not contain `"`, a control or format
character, or `${`, and must not start with `-`. The same rule holds for a
value in an address and for a default.

A target only takes the arguments it is known to take: the params it declares,
and its provider's own address arguments (the Go plugin's `v`, for one). A
BUILD target with no `params` takes no argument at all:

```text
//p:t@x=1: `x` is not an arg of this target; it takes no args
```

### Families

A target with a required param (no `default`) is a **family**. Nothing builds
until the value is given:

```text
error: //pkg:t is a family: param `test` has no value
  give it one: //pkg:t@test=<value>
  its values come from pkg/a_test.go (heph inspect file pkg/a_test.go lists them)
```

A selection (`//...`, a package, a label, `-e`) skips a family it doesn't name
and counts it in the summary (`1 family skipped`). `heph query` still lists it.

## `attach`

Paths are relative to the declaring package and stay inside it: no `..`, no
absolute path. Globs work as in [`glob()`](/docs/plugins/buildfile): `*` stops
at `/`, `**` does not. Matching is case-sensitive on every OS. At most 32
entries.

| Entry | Rows for a file it matches |
|---|---|
| `"charge_test.go"`, `"migrations/*.sql"`, `"**/*.test.ts"` | one file row |
| `heph.core.attach("fixtures.yaml", line = 12)` | one row at line 12 (one literal file, no glob) |
| `heph.core.attach(files, pattern = r"…")` | one row per matching line |
| `heph.core.attach(files, pattern = r"…", bind = {...})` | one row per matching line, its params bound from the match |
| `heph.core.attach(files, bind = {"p": "{file}"})` | one file row per file, its params bound |

A **pattern** is a regular expression matched against each line on its own,
with at most one capture group: the symbol. A pattern that doesn't compile
fails the BUILD file.

```python title="cmd/server/BUILD"
# A run lens on `func main(`
target(name = "dev", driver = "exec", entrypoint = True, args = True,
    doc = """Run the API server

    Starts cmd/server on :8080. Pass flags after `--`, e.g. `-- --port 9000`.""",
    run = ["${src://cmd/server:build}"],
    attach = [heph.core.attach("main.go", pattern = r"^func (main)\(")])
```

### Binding values from a match

Each key of `bind` is a declared param, and its value is a template:

| Placeholder | Value |
|---|---|
| `{file}` | the file's path, relative to the declaring package |
| `{symbol}` | this match's capture |
| `{symbols}` | every capture in the file, in order, deduplicated, joined with `\|`. Gives one file row |
| `{symbol\|re}`, `{symbols\|re}` | the same, each capture regex-escaped |
| `{{`, `}}` | a literal brace |

```python title="go/BUILD"
target(name = "test_one", driver = "bash", entrypoint = True,
    doc = "Run test",
    params = {"test": heph.core.param()},
    attach = [heph.core.attach("*_test.go",
        pattern = r"^func (Test\w+)\(",
        bind = {"test": "{symbol}"})],
    run = 'go test -run "^(${param:test})$" ./...')
```

Each `func TestX(` line gets a row for `//go:test_one@test=TestX`.

A line number never reaches an address.

:::note
A row's range is approximate: heph doesn't parse the language. A `symbol` row
runs from its line to the next match, or to the end of the file. What runs is
the row's address, and only that.
:::

## Endpoints

An entrypoint that serves a debugger declares a named **endpoint**. The
command reads it as `${endpoint:<name>}`, which renders `127.0.0.1:<port>` when
the run starts.

```python title="parser/BUILD"
target(name = "parser_test_debug", driver = "bash", entrypoint = True,
    deps = {"test_bin": "//parser:test_bin"},
    params = {"test": heph.core.param()},
    endpoints = {
        "debug": heph.core.endpoint(
            protocol = "gdb-remote",
            port = 1234,                    # the default port
            program = "//parser:test_bin",  # optional: a dep with one output file
        ),
    },
    run = 'gdbserver ${endpoint:debug} "$SRC_test_bin" --exact ${param:test}')
```

| Part | Rule |
|---|---|
| name | `[a-z][a-z0-9_]{0,31}`. At most 8 per target, each with its own default port. |
| `protocol` | `[a-z0-9-]{1,32}`. A label an editor acts on; heph never reads it (see below). |
| `port` | The default, 1 to 65535. `heph run --endpoint <name>=<port>` overrides it for one run. |
| `program` | Optional: a dep of the target with a single output file, the program the debugger runs. |

Only an entrypoint declares endpoints. Every declared endpoint must appear as
`${endpoint:<name>}` in `run` or `env`, and every reference must name a
declared endpoint. Spellings that aren't an endpoint name (`${endpoint:-x}`,
`${endpoint:0:3}`) are left to the shell.

heph never binds, probes or proxies the port: the program binds it, and a port
already in use fails at the program's own bind.

```bash title="terminal"
heph run --param test=parses_empty //parser:parser_test_debug              # port 1234
heph run --param test=parses_empty --endpoint debug=41234 //parser:parser_test_debug
```

### Protocol labels

| Label | Server the target starts | Attach from a terminal |
|---|---|---|
| `delve` | `dlv --headless --accept-multiclient` | `dlv connect 127.0.0.1:P` |
| `v8-inspector` | `node --inspect-brk`, `deno --inspect-brk` | `node inspect 127.0.0.1:P` |
| `bun-inspector` | `bun --inspect-wait=${endpoint:debug}/heph` | none; connect to `ws://127.0.0.1:P/heph` |
| `gdb-remote` | `gdbserver`; `debugserver` on macOS | `gdb -ex 'target remote 127.0.0.1:P'`, `lldb -o 'gdb-remote 127.0.0.1:P'` |
| `debugpy` | `python -m debugpy --listen ${endpoint:debug} --wait-for-client` | none; use a DAP client |

A label's rules never change; a changed rule is a new label. An editor that
doesn't know a label shows the row as a plain run, with no Debug button.

:::tip
For a compiled program, strip the sandbox prefix from its debug info so source
paths map back to your workspace: Go's `-trimpath`, rustc's
`--remap-path-prefix`, cc's `-ffile-prefix-map`. The Go plugin does this for
its own targets.
:::

## Finding what's attached to a file

```console
$ heph inspect file go/payments/charge_test.go
go/payments/charge_test.go — 6 targets
  file  Test package            heph run --force //go/payments:test@v=host
  file  Run this file's tests   heph run '//go/payments:test_file@test="TestCharge|TestChargeDeclined",v=host'
  12    Run test                heph run //go/payments:test_run@test=TestCharge,v=host
  12    Debug test              heph run //go/payments:test_debug@test=TestCharge,v=host    (debug: delve on port 2345)
  31    Run test                heph run //go/payments:test_run@test=TestChargeDeclined,v=host
  31    Debug test              heph run //go/payments:test_debug@test=TestChargeDeclined,v=host    (debug: delve on port 2345)
```

- The path is relative to the current directory, or absolute, and must be a
  file in the workspace. Anything else exits 1.
- `PATH:N` keeps only the rows line `N` falls in, plus every file row.
- Each command is quoted to paste into a shell as-is. A cacheable target's row
  carries `--force`, so running it on unchanged code runs it instead of
  replaying a cache hit.
- `--explain` lists the packages consulted, each target with attach entries and
  why it did or didn't attach, and the cached targets attached to the file
  (what CI runs).
- `--json` prints the rows for a script or an agent. Each row has `addr`,
  `title`, `doc`, `at`, `argv` (ready to exec), `cwd`, `entrypoint`, `cached`
  and `endpoints`.

Rows heph couldn't produce are never dropped silently: each prints a
`skipped (<code>): …` line on stderr, or appears under `skipped` in `--json`.
For example, a file over 8 MiB or a binary file gets no pattern rows.

:::warning
A lens pass is not a CI pass. Most attached targets that bind a value are
[entrypoints](/docs/guides/entrypoints): they run in your terminal, with your
environment, uncached. Every row says which kind it is (`"entrypoint": true,
"cached": false` in the JSON), and `--explain` lists the cached targets CI runs.
:::

`heph query` and `heph inspect spec` show the same declarations:

```bash title="terminal"
heph query --fields addr,doc,params -e 'label(test-entrypoint)'
heph query --fields addr,attach,endpoints //go/payments:test_debug@v=host
```

## In your editor

The [language server](/docs/guides/editor-setup) answers from the same rows as
`heph inspect file`, so the two never disagree. An editor integration that
opts in shows each row as a code lens above its line; clicking it runs the
row's command in a terminal. A **Debug** lens picks free ports, builds
everything first, starts the run and attaches the debugger by the endpoint's
protocol label.

Hovering a target address or a `target(name = …)` in a BUILD file shows its
doc title and body, and the outline shows each target's doc title.

## Go

The [Go plugin](/docs/plugins/go#running-one-test-from-your-editor) declares all
of this for every Go package with tests: run, file and debug lenses on each
test function, and a run lens on each benchmark. A Go workspace writes nothing.
