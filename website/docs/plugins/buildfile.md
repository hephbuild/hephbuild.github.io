---
title: "Buildfile"
description: Package provider that scans the workspace for Starlark BUILD files and parses target definitions from them.
---

# Buildfile

The buildfile plugin is a package provider that scans the workspace for BUILD
files containing Starlark code and parses target definitions from them. It
evaluates each BUILD file as Starlark to extract targets along with their
drivers, configuration, labels, and transitive dependencies, then hands those
targets to the build engine. BUILD file naming is customizable through glob
patterns, and `load()` statements let you share symbols across BUILD files so
common definitions can be reused throughout the workspace.

## Provider

A provider discovers targets and makes them available to the build engine
without running any of the work itself; the actual execution is delegated to
whatever driver each target names.

## Enabling it

Built-in. Register in `.hephconfig` under `plugins` with `builtin: buildfile`.
The plugin scans the workspace for BUILD files (or custom patterns) and
automatically makes those targets available to the build engine.

## Configuration

Register the provider and, optionally, tune which file names it treats as BUILD
files:

```yaml title=".hephconfig"
plugins:
  - builtin: buildfile
    options:
      patterns:
        - BUILD
        - "*.BUILD"
```

### Options

| Option | Type | Default | Description |
|--------|------|---------|-------------|
| `patterns` | `string[]` | `["BUILD", "*.BUILD"]` | Glob patterns for BUILD file names to recognize. |
| `skip` | `string[]` | `[]` | Workspace-relative glob patterns for directories to exclude from the BUILD file walk. |
| `defaultDriver` | `string` | `""` | Driver name to use when a target omits `driver`. An explicit `driver` in `target()` always wins. |
| `indent` | number | `4` | Indentation width in spaces per level, used by [`heph tool build-fmt`](/docs/plugins/buildfile-checks#formatting). |
| `requireTypeAnnotations` | `bool` | `false` | Require a type on every `def` parameter in `build-lint-check`. See [Checking BUILD files](/docs/plugins/buildfile-checks#requiring-type-annotations). |

### Check targets

Every package with a BUILD file gets `build-lint-check`, `build-format-check`
and `build-format` targets. See [Checking BUILD files](/docs/plugins/buildfile-checks).

### Skipping directories

Use `skip` to prevent the provider from descending into directories you don't
want scanned — vendored code, generated output trees, large third-party
subtrees, etc. Each pattern is matched against the workspace-relative path of
the directory.

```yaml title=".hephconfig"
plugins:
  - builtin: buildfile
    options:
      skip:
        - vendor
        - "third_party/**"
        - "generated/*"
```

`skip` is a hard boundary: it applies to discovery *and* to direct target
resolution. Addressing a target inside a skipped subtree — for example
`heph run //vendor/pkg:lib` — returns not found, the same as if the BUILD
file were never there.

### Default driver

If most targets in your workspace use the same driver, set `defaultDriver` so
`target()` calls can omit the `driver` field:

```yaml title=".hephconfig"
plugins:
  - builtin: buildfile
    options:
      defaultDriver: bash
```

```python title="BUILD"
# driver is omitted — falls back to "bash"
target(
    name = "hello",
    run = ["echo hello"],
    out = "hello.txt",
)

# explicit driver always wins
target(
    name = "gen",
    driver = "exec",
    run = ["./gen.sh"],
    out = "gen.txt",
)
```

A target that omits `driver` when no `defaultDriver` is configured is an error.

## Usage

A matching BUILD file defines targets by calling `target()` in Starlark:

```python title="BUILD"
target(
    name = "hello",
    driver = "bash",
    run = ["echo hello"],
)
```

## Authoring BUILD files

BUILD files are written in Starlark — a small, deterministic dialect of Python.
The plugin exposes a fixed set of builtins:

| Builtin | Returns | Purpose |
|---------|---------|----------|
| `target(name, driver, **kwargs)` | the target's address | Declare a target. |
| `file(path, abs=False)` | a file address | Reference one workspace file as an input. |
| `glob(pattern, exclude=None, abs=False)` | a glob address | Reference many files by pattern. |
| `query(expr)` | a query address | Reference all targets matching a [query expression](/docs/plugins/query). |
| `struct(**kwargs)` | a struct | Bundle named values to pass into a field. |
| `get_pkg()` | the current package path | Compute addresses relative to where the BUILD file lives. Prefer `heph.core.pkg()`. |
| `provider_state(provider, **kwargs)` | — | Hand package-level state to a provider. |
| `heph.core` | namespace | Host platform info and current package. See [below](#hephcore--host-platform). |
| `heph.types` | namespace | Type aliases for `target()` fields, to annotate wrapper `def`s. See [`heph.types`](/docs/plugins/buildfile-checks#hephtypes). |
| `typing` | namespace | `typing.Callable`, `typing.Any`, `typing.Iterable`, `typing.Never`, to annotate `def` parameters. See [Functions and `Any`](/docs/plugins/buildfile-checks#functions-and-any). |

`file()` and `glob()` resolve to [filesystem](./fs.md) addresses; `query()`
resolves to a [query](./query.md) address. All three drop straight into a
dependency field:

```python title="BUILD"
target(
    name = "lint",
    driver = "group",
    deps = [query("//... && label(lint)")],
)

target(
    name = "lib",
    driver = "bash",
    deps = [glob("src/**/*.go", exclude = "src/**/*_test.go")],
    run = "go build -o $OUT ./src",
    out = "lib",
)
```

By default paths are resolved relative to the BUILD file's package; pass
`abs = True` to resolve from the workspace root instead. Paths are lexically
normalized — `./` prefixes and empty segments are collapsed, `..` components
resolve against the package path, and a path whose `..` segments escape the
workspace root is an error.

For `glob()`, `exclude` resolves exactly like `pattern` — package-relative by
default, workspace-root-relative under `abs = True`. A package-relative
`exclude = ["vendor/**"]` in `//pkg` excludes `pkg/vendor/**`, not a
root-level `vendor/**`; write `exclude = ["vendor/**"], abs = True` to exclude
from the workspace root instead.

### `target()` — what buildfile reads, and what it forwards

`target()` interprets only the fields that describe the target to the engine —
everything else is handed verbatim to the **driver**:

| Field | Required | Meaning |
|-------|----------|---------|
| `name` | yes | The target's name within its package. A string that may not contain `@`, `:`, `\|`, `/` or a space. |
| `driver` | no* | The driver that executes it (`bash`, `go.golist`, `group`, …). Required when `defaultDriver` is not set. |
| `labels` | no | A label or list of labels (`None` means none), used by [query](./query.md) and matchers. Each must match `[A-Za-z0-9_-]+` — a `target()` with a label outside that grammar fails to evaluate. |
| `transitive` | no | Sandbox settings propagated to targets that depend on this one. Refused on an [entrypoint](/docs/concepts/entrypoints#options). |
| `approval` | no | `True`, or `{"required": True, "notice": [...]}` to gate execution on explicit user confirmation. Refused on an entrypoint. See [Approval gates](/docs/concepts/approval). |

:::note
Any other keyword (`run`, `deps`, `out`, `env`, `cache`, `codegen`, …) is
**driver-defined**. buildfile does not interpret it — it forwards the value to
the named driver, which decides what it means. For the fields a given driver
accepts, see that driver's page, e.g. [Exec](./exec.md) for `bash`/`exec`.
:::

Declaring the same address twice in one package with different configs is an
error, in one BUILD file or across two. Identical declarations (the same helper
called twice) collapse into one.

`target()` returns the new target's address, so you can bind it to a variable
and reference it from another target instead of retyping the address:

```python title="BUILD"
lib = target(name = "lib", driver = "bash", run = "go build -o $OUT .", out = "lib")

target(
    name = "image",
    driver = "bash",
    deps = {"bin": lib},
    run = "cp $SRC_BIN $OUT",
    out = "image",
)
```

### Relative addresses

Inside a BUILD file, `deps` (and any other address field) accept relative
address forms resolved against the BUILD file's own package. This avoids
repeating the package path for targets that live nearby.

```python title="app/BUILD"
util = target(name = "util", driver = "exec", run = "...", out = "util")

target(
    name = "server",
    driver = "exec",
    deps = [
        ":util",          # same as //app:util
        "./proto:api",    # same as //app/proto:api
        "../shared:lib",  # same as //shared:lib
    ],
    run = "...",
    out = "server",
)
```

See [Addresses → Relative forms](/docs/reference/addresses#relative-forms) for the full reference table.

### `heph.core` — host platform

`heph.core` is a namespace available in every BUILD file. Use it to read the
host platform so targets can vary by operating system or CPU architecture.

| Function | Returns | Example values |
|----------|---------|----------------|
| `heph.core.os()` | normalized OS name | `"darwin"`, `"linux"`, `"windows"` |
| `heph.core.arch()` | normalized architecture | `"amd64"`, `"arm64"` |
| `heph.core.os_raw()` | host OS identifier | `"macos"`, `"linux"` |
| `heph.core.arch_raw()` | host architecture identifier | `"x86_64"`, `"aarch64"` |
| `heph.core.pkg()` | current package path | `"tools/build"` |
| `heph.core.num_cpu()` | CPUs available to the process | `8` |
| `heph.core.packages(matcher)` | matching workspace package paths | `["tools", "tools/build"]` |
| `heph.core.matrix(axes, cell, default, exclude, include)` | one value per combination of axis values | See [Matrices](/docs/plugins/buildfile-matrix). |
| `heph.core.json_encode(value)` | `value` as a compact JSON string | `'{"a":1}'` |
| `heph.core.json_decode(s)` | the value the JSON string `s` holds | `{"a": 1}` |

`heph.core.os()` and `heph.core.arch()` return normalized names that match
the conventions used by container registries and most package distribution
tools. `heph.core.os_raw()` and `heph.core.arch_raw()` return the exact
identifiers the host reports — use those when a tool or URL scheme expects
non-normalized names.

`heph.core.pkg()` returns the current package path — the same value as the
top-level `get_pkg()`, which still works but `heph.core.pkg()` is preferred.

```python title="BUILD"
# Download a platform-specific binary
target(
    name = "tool",
    driver = "exec",
    run = [
        "curl -fsSLo $OUT https://releases.example.com/tool/{}/{}/tool".format(
            heph.core.os(),
            heph.core.arch(),
        ),
    ],
    out = "tool",
)
```

```python title="BUILD"
# Build different targets per platform
if heph.core.os() == "linux":
    target(name = "bundle", driver = "exec", run = ["./package-linux.sh"], out = "bundle")
else:
    target(name = "bundle", driver = "exec", run = ["./package-mac.sh"], out = "bundle")
```

`heph.core.num_cpu()` returns the number of CPUs available to the process,
falling back to `1` if the host count can't be determined. Use it to size a
tool's own parallelism flag instead of hardcoding a number:

```python title="BUILD"
target(
    name = "test",
    driver = "exec",
    run = ["go test -p {} ./...".format(heph.core.num_cpu())],
)
```

`heph.core.packages(matcher)` returns the sorted list of workspace package
paths matching a [query](./query.md) matcher string — `//foo`, `//foo/...`, or
a combination joined with `&&`, `||`, `!`. Relative forms (`./`, `..`, `.`)
resolve against the current package. The matcher is evaluated per package, so
only package-level matchers are supported; one that needs target-level
information (`label(...)`, `//pkg:name`) errors instead of silently matching
nothing.

```python title="BUILD"
# One check target per package under services/.
for pkg in heph.core.packages("//services/..."):
    target(
        name = "check-" + heph.fs.base(pkg),
        driver = "exec",
        run = ["./check.sh " + pkg],
    )
```

#### JSON

`heph.core.json_encode(value)` turns a Starlark value into a compact JSON
string. `None` becomes `null`, a list or tuple an array, and a dict an object
whose keys keep their insertion order (an int key is written as its decimal
string, so `{1: 2}` encodes to `{"1":2}`). The same value always encodes to the
same string. A value with no JSON form, such as a function, is an error.

`heph.core.json_decode(s)` parses a JSON string back into a value: `null` is
`None`, an array a list, an object a dict. An object's keys come back **sorted**,
not in the document's order, and a repeated key keeps its last value. A number
with no fraction or exponent is an int of any size, anything else a float.
Malformed JSON is an error.

```python title="BUILD"
CONFIG = {"name": "server", "ports": [8080, 9090], "debug": False}

target(
    name = "config",
    driver = "exec",
    run = ["printf '%s' '{}' > $OUT".format(heph.core.json_encode(CONFIG))],
    out = "config.json",
)

# Parse a JSON string into a dict.
SETTINGS = heph.core.json_decode('{"replicas": 3, "region": "eu"}')
```

### f-strings

BUILD files and the `.star` files they `load()` support f-strings:

```python title="BUILD"
version = "1.2.0"
tools = ["fmt", "lint"]

target(
    name = f"tool-{version}",
    driver = "exec",
    deps = [f"//tools:{tools[0]}"],
)
```

Any expression works inside the braces (`f"{xs[0]}_{len(xs)}"`). Write `{{` and
`}}` for literal braces.

### Debugging with `print()`

`print()` writes its arguments, joined by spaces, to heph's debug log, tagged
with the file and line of the call. It is silent in an ordinary run and has no
effect on any target. Turn on debug logging to see it:

```python title="c/BUILD"
SRCS = glob("*.go")
print("sources:", SRCS)
```

```bash
HEPH_LOG=debug heph run //c:build
# DEBUG sources: ["main.go"] site=c/BUILD:2
```

`print()` runs when the file is evaluated, so a run that reuses an earlier
evaluation prints nothing again.

### Sharing symbols with `load()`

`load()` imports symbols from another Starlark file so common definitions live
in one place. A loaded helper registers its targets against the package that
*calls* it, not the file it is defined in:

```python title="BUILD"
load("//build/defs/go.star", "go_service")

go_service(name = "api")
```

The path argument follows the same rules as `file()`/`glob()` above: `//pkg/...`
is workspace-root-relative, `./`/`../` is resolved against the current package,
and a path whose `..` segments would resolve outside the workspace root is an
error rather than being followed.
