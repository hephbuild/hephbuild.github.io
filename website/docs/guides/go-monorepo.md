---
title: "Set up a Go monorepo"
description: Build, test and lint every Go package in a repo without writing a target per package.
sidebar_label: Go
---

# Set up a Go monorepo

**Your situation:** You have one or more Go modules in a repo and want cached,
parallel builds and tests.

**Where you end up:** Every Go package has build, test and lint targets,
selected by label, on a pinned toolchain.

The Go plugin reads your `go.mod` files and sources and declares the targets
itself. You write `BUILD` files only for what Go can't know: build variants,
generated code and test fixtures.

Start from the baseline in [Set up a repo](/docs/guides/set-up-a-repo).

## 1. Enable the plugin and pin the toolchain

```yaml title=".hephconfig"
version: <HEPH_VERSION>
plugins:
  - builtin: buildfile
  - builtin: bash
  - builtin: exec
  - url: https://github.com/hephbuild/heph-artifacts-v1/releases/download/v<HEPH_VERSION_URL>/heph-go-plugin.json
    checksum: sha256:<hex>
    options:
      gotool: "1.27.0"
      checksums:
        "1.27.0/linux/amd64": "<sha256>"
        "1.27.0/darwin/arm64": "<sha256>"
```

- `gotool` set to a version downloads that Go SDK. No Go needs to be installed
  on the machine, and every machine compiles with the same one.
- `checksums` verify the SDK download, one entry per platform you build on.
  Take the values from [go.dev/dl](https://go.dev/dl/?mode=json).
- `checksum` pins the plugin itself. Copy it from the
  `heph-go-plugin.json.sha256` file published next to the manifest.
- Keep `builtin: exec` in the list. The targets that run a single test need
  it.

:::tip
`gotool: "host"` uses the `go` on the machine's `PATH`. It gets a repo running
in a minute, but machines with different Go versions or install paths don't
share cache entries. Switch to a version before you set up a shared cache.

Go can also come from a target of your own, such as one that takes it
[from nixpkgs](/docs/guides/pin-your-tools#from-nixpkgs): set
`gotool: "//tools:go"`. See
[Your own toolchain target](/docs/plugins/go#your-own-toolchain-target).
:::

## 2. Declare a build variant

A **build variant** is a named set of build settings: target OS and
architecture, tags, flags. Go targets compile against one, so declare at least
one at the root of each module, next to `go.mod`:

```python title="BUILD"
provider_state(
    provider = "go",
    variants = {
        "host": {
            "goos": heph.core.os(),
            "goarch": heph.core.arch(),
        },
        "linux": {
            "goos": "linux",
            "goarch": "amd64",
        },
        "release": {
            "inherit": "linux",
            "ldflags": ["-s", "-w"],
        },
    },
)
```

Select one in an address with `@v=<name>`.

## 3. See what you got

```bash title="terminal"
$ heph query all //cmd/hello | grep ':build@'
//cmd/hello:build@v=host,vp=""
//cmd/hello:build@v=linux,vp=""
//cmd/hello:build@v=release,vp=""
```

| Target | Does | Labels |
| --- | --- | --- |
| `:build` | Compiles the package: a library, or the binary for `package main`. |  |
| `:test` | Runs the package's tests. | `test`, `go-test` |
| `:lint-check`, `:format-check` | Report findings. Write nothing. | `lint-check`, `format-check` |
| `:lint`, `:format` | Apply fixes in place. | `fix`, `format` |

The lint and format targets appear for a module once it has a `.golangci.yml`
at its root. See
[Linting and formatting](/docs/plugins/go#linting-and-formatting).

## 4. Build and test

```bash title="terminal"
heph run test //...                                   # every Go test in the repo
heph run test //lib/...                               # one subtree
heph run '//cmd/hello:build@v=linux' --copy-out out   # a linux binary, from any machine
```

Each package is compiled once per variant and cached on its own. Change one
package and only it, and the packages that import it, are built and tested
again. Third-party modules are fetched once and shared.

To run one test, ask for the commands attached to a test file. Your editor
shows the same rows as Run and Debug lenses:

```bash title="terminal"
$ heph inspect file lib/greet/greet_test.go
lib/greet/greet_test.go — 4 targets
  file  Test package            heph run --force '//lib/greet:test@v=host,vp=""'
  file  Run this file's tests   heph run '//lib/greet:test_file@test=TestHello,v=host,vp=""'
  5     Debug test              heph run '//lib/greet:test_debug@test=TestHello,v=host,vp=""'
  5     Run test                heph run '//lib/greet:test_run@test=TestHello,v=host,vp=""'
```

:::warning
The single-test rows are [entrypoints](/docs/concepts/entrypoints): they run
in your terminal, uncached. Passing one is not passing CI. CI runs `:test`.
:::

## 5. Wire in generated code

A Go package often needs files nobody wrote: protobuf stubs, mocks. Don't add
them to `deps` anywhere. **Label** the target that produces them and the
plugin wires it into the package's build and tests:

```python title="api/BUILD"
target(
    name = "proto",
    driver = "bash",
    codegen = "copy",
    labels = ["go_src"],
    tools = ["//tools:protoc", "//tools:protoc-gen-go"],
    deps = {"src": glob("*.proto")},
    run = "protoc --go_out=. --go_opt=paths=source_relative $SRC_SRC",
    out = "*.pb.go",
)
```

| Label | For a target that produces | Reaches |
| --- | --- | --- |
| `go_src` | Generated `.go` files, and small embedded files. | Build and tests. |
| `go_embed_src` | `//go:embed` assets that are expensive to build. | Compile only, so listing targets stays fast. |
| `go_test_data` | Files a test reads at run time. | Tests. |

- `codegen = "copy"` also writes the files into your tree, for your editor and
  `gopls`. They stay out of git:
  [Generated code](/docs/guides/generated-code).
- When one generator feeds many packages, set `go_codegen_root = True` in a
  `provider_state` above them. See
  [per-package configuration](/docs/plugins/go#provider_state--per-package-configuration).

## 6. Adjust per package

`provider_state(provider = "go", …)` in a package's `BUILD` file changes how
that package is handled:

```python title="internal/slow/BUILD"
provider_state(
    provider = "go",
    test = False,
)
```

Add `recursive = True` to cover the packages below. To see what reaches a
package from its parents:

```bash title="terminal"
heph inspect states //internal/slow --inherited
```

## 7. Run it in CI

```bash title="terminal"
heph validate
heph run -e 'label(lint-check) || label(format-check)'
heph run test //...
```

The labels are the same ones `BUILD` checks carry, so these three lines cover
Go and everything else. Continue with [Set up CI](/docs/guides/ci).

## Good to know

- **No cgo.** Every Go target compiles with `CGO_ENABLED=0`, except a
  race-detector build.
- **Caches are handled.** `GOCACHE` and `GOMODCACHE` are
  [scratch caches](/docs/concepts/scratch) the plugin manages. To share one
  with a hand-written target, use
  [`heph.go.gocache_addr()`](/docs/plugins/go#build-and-module-caches).
- **Private modules** need a credential:
  [Private modules](/docs/plugins/go#private-modules).
- **Skip directories** that hold Go files heph should not see with the
  plugin's `skip` option, or
  [`fs.skip`](/docs/reference/configuration#fs--workspace-ignore-patterns) for
  every plugin at once.
