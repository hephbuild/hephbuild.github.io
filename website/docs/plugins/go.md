---
title: "Go"
sidebar_position: 5
description: Go language support — analyze packages and generate library, binary, and test targets.
---

# Go

Provides Go language support for heph. The `go` provider analyzes Go packages
and generates targets for building libraries, binaries, and tests. It reads
package metadata, resolves source files and module dependencies, and wires up
the targets needed to compile and run Go code. Managed drivers do the
underlying work: toolchain provisioning (`go.toolchain`), package metadata
analysis (`go.golist`), Go package compilation (`go.compile`), test main
generation (`go.testmain`), and per-package lint/format analysis (`go.lint`,
`go.lint_gate`, `go.lint_fix`, `go.format`, `go.format_check`).

## Driver

A driver is the execution backend that knows how to run a particular kind of
target. This plugin registers nine drivers: `go.toolchain`, `go.golist`,
`go.compile`, `go.testmain`, `go.lint`, `go.lint_gate`, `go.lint_fix`,
`go.format`, and `go.format_check`. These are internal — you should not
interact with them directly.

## Enabling it

The Go plugin is an **external plugin** — it is not compiled into the heph
binary. It ships as a shared library (cdylib) with a manifest file
(`heph-go-plugin.json`). A single `plugins:` entry loads the provider and all
four drivers at once.

Use `url:` to have heph fetch and cache the plugin automatically:

```yaml title=".hephconfig"
plugins:
  - url: https://github.com/hephbuild/heph-artifacts-v1/releases/download/v<HEPH_VERSION_URL>/heph-go-plugin.json
    checksum: sha256:<hex>   # optional; pin from heph-go-plugin.json.sha256
```

The `checksum` field is optional but recommended — it pins the manifest to a
known digest so a tampered or misdelivered manifest is rejected before loading.
See [Pinning manifests with checksums](/docs/reference/configuration#pinning-manifests-with-checksums)
for details.

## Configuration

```yaml title=".hephconfig"
plugins:
  - url: https://github.com/hephbuild/heph-artifacts-v1/releases/download/v<HEPH_VERSION_URL>/heph-go-plugin.json
    checksum: sha256:<hex>   # optional
    options:
      gotool: "1.27.0"       # required — pinned version, "host", or a target address
      skip: []               # optional
      checksums:             # optional; recommended for supply-chain verification
        "1.27.0/linux/amd64": "<sha256hex>"
        "1.27.0/darwin/arm64": "<sha256hex>"
```

### Options

| Option | Type | Default | Description |
|--------|------|---------|-------------|
| `gotool` | `string` | **required** | Go toolchain to use. Set to a pinned version like `"1.27.0"` to download the SDK hermetically from `go.dev/dl`, `"host"` to use the `go` binary already on the host's `PATH`, or a target address like `"//@heph/bin:go"` to use the toolchain a target produces. |
| `govet` | `string` (target address) | the plugin's own published `heph-govet` build | The `heph-govet` binary that [lint and format targets](#linting-and-formatting) run. See [Pinning the analyzer binary](#pinning-the-analyzer-binary). |
| `cctool` | `string` (target address) | the host's `cc`, via [hostbin](./hostbin.md) (`//@heph/bin:cc`) | The C compiler a [race-detector](#race-detector) build stages where it needs cgo. Only resolved when such a build actually runs. |
| `runner` | `string` (target address) | unset | Exec [runner](/docs/concepts/runners) every Go tool (`go list`, `go tool compile`/`asm`/`pack`, `gofmt`, `heph-govet`) runs under, or `"local"`. Reaches the `go_*` drivers as their default and this provider's own `bash` targets (the standard library install, the third-party module download) as their `runner` field. See [Running Go tools under a runner](#running-go-tools-under-a-runner). |
| `checksums` | `map[string, string]` | `{}` | Expected SHA-256 digests for hermetic SDK tarballs, keyed `"<version>/<goos>/<goarch>"` (e.g. `"1.27.0/linux/amd64"`), and for `govet` release downloads, keyed `"govet/<tag>/<goos>/<goarch>"`. Look up SDK values at [go.dev/dl/?mode=json](https://go.dev/dl/?mode=json). When a key is missing the download is unverified (a warning is logged). SDK checksums have no effect when `gotool = "host"`. |
| `dlv` | `string` (target address) | unset | The target whose single output is the `dlv` executable that `test_debug` runs. See [Debugging a test](#debugging-a-test). |
| `skip` | `string[]` | `[]` | Workspace-relative glob patterns for directories to exclude from Go package discovery. |
| `walk_db` | path | `<homeDir>/heph-plugin-go-fswalk.db` | Path to the filesystem walk cache database. |

### Toolchain modes

**Hermetic (recommended)** — set `gotool` to a Go version string:

```yaml title=".hephconfig"
options:
  gotool: "1.27.0"
  checksums:
    "1.27.0/linux/amd64": "<sha256>"
    "1.27.0/darwin/arm64": "<sha256>"
```

The plugin downloads the Go SDK tarball for the host platform from
`go.dev/dl`, verifies its SHA-256 (when a `checksums` entry is present), and
caches the extracted SDK as the target `//@heph/go/toolchain/<version>:go`.
Every build, test, and analysis target takes that SDK as a tool. No Go
installation is required on the host.

**Host** — set `gotool` to `"host"`:

```yaml title=".hephconfig"
options:
  gotool: "host"
```

The plugin uses the `go` found on the host's `PATH` (the runner's `PATH` under
a [runner](#running-go-tools-under-a-runner)). It becomes the target
`//@heph/go/toolchain/host:go`, a small launcher that records that Go's
`GOROOT` and `GOVERSION`. Every Go target's cache key includes it, so moving or
upgrading the host Go re-keys the build. Builds are not reproducible across
machines with different Go versions, and a Go installed under your home
directory (asdf, mise) puts that path in every key, so machines with different
install paths do not share cache entries.

Without a runner the host toolchain target is never cached: it runs once per
request, a local `go env` of a few milliseconds that downloads nothing.

**Target** — set `gotool` to a target address:

```yaml title=".hephconfig"
options:
  gotool: "//@heph/bin:go"
```

The plugin builds the given target and uses it as the Go toolchain — for
example a `go` exposed by the [hostbin](./hostbin.md) provider, or a `go`
built by a [nix](./nix.md) target. The target must follow the
[toolchain contract](#your-own-toolchain-target). Reproducibility depends
entirely on what the target produces.

### Your own toolchain target

Whichever `gotool` you pick, the Go toolchain is a **tool**: every Go target
takes it read-only and finds `go` by name among its outputs. Nothing is guessed
from the layout.

A toolchain target has **exactly one output file named `go`**. What it declares
decides how heph reads it:

| Shape | Declares | `GOROOT` is |
|---|---|---|
| **Tree** | `support_files` holding the rest of the GOROOT | the directory above `bin/go` as staged in the sandbox. `go` must sit at `<GOROOT>/bin/go`, beside `<GOROOT>/pkg/tool`. |
| **Launcher** | no `support_files` | what `go env GOROOT` answers. `go` runs a Go installed elsewhere (a wrapper script, a link into the nix store). |

A launcher's `GOROOT` is asked once by a **probe target** and cached on this
machine. The probe runs with `GOROOT` unset, `GOTOOLCHAIN=local`, `GOWORK=off`
and `GOENV=off`, through the plugin's `runner` when one is set, so a `go.mod`
with a newer `go` line cannot make it download another toolchain.

| `gotool` | Toolchain target | Shape |
|---|---|---|
| `"1.27.4"` (a version) | `//@heph/go/toolchain/1.27.4:go`, downloaded and verified, cached | tree |
| `"host"` | `//@heph/go/toolchain/host:go` | launcher |
| `"//pkg:go"` | your target | tree if it declares `support_files`, else launcher |

A nix target exposing `go` (the program, not the store directory) is a
launcher:

```python title="tools/BUILD"
target(
    name = "go",
    driver = "nix",
    nixpkgs = "github:NixOS/nixpkgs/<pinned commit>",
    packages = ["pkgs.go"],
    programs = ["go"],  # one output, `go`
)
```

So is a [hostbin](./hostbin.md) `go`, which resolves `go` on heph's own `PATH`:

```yaml title=".hephconfig"
options:
  gotool: "//@heph/bin:go"
```

A custom tree declares `go` as its output and the rest of the GOROOT as
`support_files`:

```python title="tools/BUILD"
target(
    name = "go",
    driver = "bash",
    run = "cp -r $SRC/go out/",
    out = ["go/bin/go"],
    support_files = ["go/pkg/", "go/lib/", "go/src/", "go/go.env", "go/VERSION"],
)
```

```yaml title=".hephconfig"
options:
  gotool: "//tools:go"
```

A directory in `support_files` ends with `/`. Without it the entry is a file,
and a directory there fails the toolchain's build.

:::warning Migrating a directory output
A toolchain that outputs the whole SDK as **one directory** no longer works:
a tool output must be one file, and the error points to the fix. Declare
`go/bin/go` as the output and the rest of the tree as `support_files`, as in
the tree example above.

Likewise, the pinned toolchain `//@heph/go/toolchain/<version>:go` is no longer
one directory output: it outputs `go/bin/go` and `go/bin/gofmt` (output groups
`go` and `gofmt`), with the rest of the GOROOT as `support_files`. A target that
took it as a dep must take it as a tool, or name the file it needs.
:::

Hand-written Go action targets (`target(driver = "go.compile")`, and likewise
`go.golist`, `go.link`, `go.download`) do not work with a launcher toolchain
(`gotool: "host"` or a launcher target): only the targets the Go provider
generates read the probe, and one that reads none fails saying so.

#### When a toolchain goes wrong

A contract error names the toolchain address, the shape it was read as, why,
and the fix — for example "declares `support_files`, so it is read as a GOROOT
tree", then "drop `support_files` to make it a launcher, or put `go` at
`<GOROOT>/bin/go` beside `pkg/tool`". A failed probe names the probe address,
the toolchain, the shape, the runner and `go env`'s error output.

The probe is an ordinary target,
`//@heph/go/probe:goroot@tool=<toolchain>,runner=<runner|local>`. `heph query`
does not list it, but `heph run` on that address shows the `GOROOT` and
`GOVERSION` a launcher resolved, and probes it again. It is built only when a
Go action actually runs, so a fully cached build touches neither the probe nor
the toolchain.

A launcher target whose `go` is moved to another Go on the host keeps its
cached `GOROOT` until its bytes or the runner change; `heph run` its probe
address to probe it again.

The standard-library install runs the `go` on its `PATH`, which must be the
toolchain's own `go`. A toolchain with no output named `go` fails there with
"no staged go is on PATH" rather than running a host `go`. The same holds for a
race build's `cctool`, whose compiler must be an output named `cc`.

### Go environment

`GOFLAGS` is not passed through from the host, and every Go invocation heph
makes runs with `GOENV=off`: neither a `GOFLAGS` in your shell nor a
`go env -w` setting can change what a build produces. Nothing warns about it.
Set build tags with a variant's `tags` instead of `GOFLAGS=-tags=…`;
`GOFLAGS=-mod=vendor` has no equivalent, since heph fetches modules itself.
The module-source settings listed under [Private modules](#private-modules)
(`GOPROXY`, `GOPRIVATE`, …) are still read for fetches, including from a
`go env -w` file.

### Skipping directories

Use `skip` to prevent the provider from scanning directories you don't want
included in Go package discovery — for example, directories containing
non-module code, generated stubs, or vendored packages managed outside of heph.
Each pattern is matched against the workspace-relative path of the directory.

```yaml title=".hephconfig"
plugins:
  - url: https://github.com/hephbuild/heph-artifacts-v1/releases/download/v<HEPH_VERSION_URL>/heph-go-plugin.json
    options:
      gotool: "1.27.0"
      skip:
        - vendor
        - "internal/generated/**"
```

`skip` is a hard boundary for first-party packages: it applies to both
discovery and direct target resolution. Addressing a first-party package inside
a skipped subtree — for example `heph run //vendor/pkg:build` — returns not
found. Standard library (`@heph/go/std/…`) and third-party module
(`@heph/go/thirdparty/…`) packages live outside the workspace tree and are
never affected by `skip`.

## Running Go tools under a runner

Set `runner` to run every Go tool inside a described environment instead of
on the host — see [Runners](/docs/concepts/runners) for what a runner is:

```yaml title=".hephconfig"
options:
  gotool: "1.27.0"
  runner: "//tools/devenv:runner"
```

It reaches every Go target — the `go_*`-driver ones, the binary/test-binary
links, the third-party module download, and the standard library install
alike. A build where only half moved into the environment mixes toolchains and
fails to link.

`gotool: "host"` composes with it: under a runner, `"host"` means the `go`
found on the *runner's* `PATH`, probed through the runner. The host toolchain
target is then **cached, keyed by the runner's fingerprint**, and runs only
when a Go target needs it. Without a runner it is heph's own `PATH`, probed
once per request.

So a Go changed inside a runner must move the runner's fingerprint. A Go inside
what the fingerprint covers (devenv's nix closure, an OCI image) does; one
found through a host directory on the runner's `PATH` does not. If a launcher
cached from the old Go meets a different `GOVERSION` on a machine that has to
probe, the build fails naming the toolchain, the runner, both versions and the
fix (change the runner's fingerprint) rather than building under the wrong key.

With `gotool: "<version>"` or a target-address `gotool`, the toolchain is
staged inside the sandbox; a [launcher](#your-own-toolchain-target) target's
`GOROOT` is probed through the same runner.

A hand-written target using a `go_*` driver can set its own `runner` field
(including `runner = "local"` to opt out); there is no per-package override
for *generated* targets — the option is workspace-wide.

**Tests are deliberately not covered by it.** A build wants the compiler's
environment; a test often wants the runtime's — a separate decision. Point a
package's tests at a runner with `provider_state` instead:

```python title="BUILD"
provider_state(
    provider = "go",
    test = {"runner": "//tools/devenv:runner"},
)
```

With `test.runner` unset, a test falls back to the plugin's own `runner`
option, so a workspace that wants everything in one environment sets it there
and needs nothing per package. See [Test environment](#test-environment) for
the rest of what `test` accepts.

## Usage

The provider analyzes each Go package from its `go.mod` and source files and
generates targets for it — you don't write `target()` calls for Go code. For a
package it produces:

| Target    | Builds | Labels |
|-----------|--------|---------|
| `:build`  | The library or, for `package main`, the binary. | |
| `:test`   | The package's tests. | `test`, `go-test` |

Explore what was generated for the package in the current directory:

```bash title="terminal"
heph query all .
```

Then build or test by address:

```bash title="terminal"
heph run //cmd/server:build     # compile the binary
heph run //lib/auth:test        # run the package's tests
```

## Running one test from your editor

Every package with tests also gets [attached targets](/docs/guides/attached-targets)
that run one test, one file's tests, or one benchmark. They put **Run test**,
**Debug test** and **Run this file's tests** lenses in your editor, and
`heph inspect file` lists them. A Go workspace writes nothing for them.

| Target | Kind | Lens |
|---|---|---|
| `test` | cached: what CI runs | "Test package" on every test file |
| `test_run` | family, entrypoint | "Run test" on each test function: `@test=<name>` |
| `test_file` | family, entrypoint | "Run this file's tests" on the file: `@test=<a\|b\|c>` |
| `test_debug` | family, entrypoint, endpoint `debug` (`delve`) | "Debug test" on each test function, delve on port 2345 by default |
| `bench_run` | family, entrypoint | "Run benchmark" on each benchmark function: `@bench=<name>` |
| `xtest`, `xtest_run`, `xtest_file`, `xtest_debug`, `xbench_run` | the same | the same, for the external `_test` package |

```console
$ heph inspect file go/payments/charge_test.go
go/payments/charge_test.go — 6 targets
  file  Test package            heph run --force //go/payments:test@v=host
  file  Run this file's tests   heph run '//go/payments:test_file@test="TestCharge|TestChargeDeclined",v=host'
  12    Run test                heph run //go/payments:test_run@test=TestCharge,v=host
  12    Debug test              heph run //go/payments:test_debug@test=TestCharge,v=host    (debug: delve on port 2345)
  ...
```

The families carry the `test-entrypoint` and `go-test-entrypoint` labels, never
`test`, which stays the cached suite. They are [entrypoints](/docs/guides/entrypoints):
they run the package's test binary in your environment, uncached, with
`-test.run '^(?:<test>)$'` (`bench_run`: `-test.run '^$' -test.bench
'^(?:<bench>)$' -test.benchmem`). They take their deps and env from the same
place as `:test`. A benchmark has no debug family.

A test function gets a lens when its line matches
`^func ((?:Test|Fuzz)(?:[A-Z0-9_]\w*)?)\(\s*\w+\s+\*testing\.[TF]\)`; a
benchmark, `^func (Benchmark(?:[A-Z0-9_]\w*)?)\(\s*\w+\s+\*testing\.B\)`.
A test written another way (an unnamed parameter, a space before `(`, a
non-ASCII name, parameters split across lines) gets no lens.

### Debugging a test

`test_debug` runs the test under delve, headless, listening on its `debug`
endpoint. Attach with your editor or `dlv connect 127.0.0.1:2345`. The test
doesn't start until a client attaches.

heph ships no delve. The `dlv` option names a target whose single output is the
`dlv` executable. The simplest is the `dlv` already on your `PATH`:

```yaml title=".hephconfig"
plugins:
  - path: ~/.heph/plugins/go/heph-go-plugin.json
    options:
      gotool: "1.26.4"
      dlv: "//@heph/bin:dlv"
```

Or build it with the Go plugin itself: a module, say `tools/dlv/`, whose
`go.mod` has `tool github.com/go-delve/delve/cmd/dlv`, and
`dlv: "//tools/dlv/@heph/go/thirdparty/github.com/go-delve/delve@<version>/cmd/dlv:build"`.
It must support the Go version your tests build with, and must be an absolute
address.

- Unset, `test_debug` and `xtest_debug` still exist and keep their row, but
  declare no endpoint, so an editor offers a plain run. Running one fails with
  a message showing the option to set, before anything builds.
- The debugged binary keeps its debug info: it is built with `-N -l` and linked
  with `-s=false -w=false`, whatever the variant's flags. Every other build
  takes the variant's flags as written.
- With the plugin's `runner` option set, the debug families don't exist: an
  entrypoint can't take a runner.
- On macOS, delve needs Apple's `debugserver`, from the Xcode Command Line Tools
  (`xcode-select --install`). heph finds it for delve even inside a Nix or
  devenv shell.

### A filter that matches no test fails

When `-test.run` matches none of the package's tests, the test binary exits 1:

```text
heph: -test.run "<pattern>" matched no test in <import path>; heph inspect file <file> lists its tests
```

So a stale lens or a renamed test fails instead of passing having run nothing.
In bench mode (`-test.run '^$'`), a `-test.bench` that matches no benchmark
fails the same way. Pass `-test.run '^$'` to run no test on purpose. There is no
check under `-test.list`, `-test.fuzz` or `-test.skip`.

A `TestMain` that calls `os.Exit(m.Run())` itself exits before the check, so
its package keeps Go's behavior. Return from `TestMain` instead to get the
check.

:::note
Upgrading: every Go test misses the cache once, since the generated test main
changed. And a script that passed `-test.run` for a test that no longer exists
now fails.
:::

**Known limits.**

- **testify suites and subtests** get no lens of their own. Run the parent
  `Test…` function, or `:test`.
- **No subtest through a family.** `test_run@test=TestA/sub` matches no
  top-level test and fails. Pass the pattern yourself:
  `heph run //pkg:test_run@test=TestA -- -test.run 'TestA/sub'`. An alternation
  works: `bench=BenchmarkA|BenchmarkB` runs both.

## Race detector

Every package with tests also gets `:test_race` and `:xtest_race` — `test` and
`xtest`, compiled and linked with Go's race detector.

| Target        | Builds                                      | Labels                     |
|---------------|----------------------------------------------|------------------------------|
| `:test_race`  | The package's tests, with `-race`.           | `test-race`, `go-test-race` |
| `:xtest_race` | The package's external tests, with `-race`.  | `test-race`, `go-test-race` |

```bash title="terminal"
heph run //lib/auth:test_race     # run this package's tests under the race detector
heph run 'label(test-race)'       # every race-detector test in the workspace
```

Race instrumentation covers the whole program, standard library included, so
race targets are several times slower to build and run than `test`/`xtest`.
That's why they carry the `test-race`/`go-test-race` labels instead of
`test`/`go-test`: `heph run 'label(test)'` keeps meaning the ordinary suite.
Run both together with `label(test) || label(test-race)`.

`:test_race`/`:xtest_race` accept the same `@v=NAME` variant selection and the
same `provider_state(test = {...})` configuration — `env`, `pass_env`,
`pre_run`, `runner`, and so on — as `:test`/`:xtest`. See
[Test environment](#test-environment). On Linux, a race build always links
with `buildmode = "exe"`, even if the selected variant declares
`buildmode = "pie"` — Go's race detector doesn't support PIE there. On darwin
the variant's declared buildmode is honored as-is.

A race build needs a C compiler everywhere except darwin, where Go's race
runtime has no cgo dependency. On Linux, the `cctool` option picks which C
compiler to stage — it defaults to the host's `cc`, found through the
[hostbin](./hostbin.md) provider:

```yaml title=".hephconfig"
options:
  gotool: "1.27.0"
  cctool: "//@heph/bin:cc"    # default; point elsewhere for a hermetic compiler
```

`cctool` is resolved only when a race build that needs cgo actually runs — an
ordinary build, and a darwin race build, never touch it.

## Build and module caches

Every Go list, compile, and third-party download step shares two caches
automatically — nothing to configure:

- **`GOCACHE`** — one per Go module (the directory holding `go.mod`) and per
  [build variant](#build-variants), shared by that module's `go list` and
  `go tool compile` steps alike.
- **`GOMODCACHE`** — one shared, portable module-download cache for the
  whole workspace. heph owns it outright: a host-set `GOMODCACHE` is not
  passed through, so the shared cache is what every build sees.

Both are [scratch caches](/docs/concepts/scratch) — visible in
`heph tool scratch ls`, droppable with `heph tool scratch rm` if one goes
bad, and auditable with `heph run --no-scratch`. Point a hand-written target
at the same `GOCACHE` a module's own targets already share with
`heph.go.gocache_addr()`:

```python title="BUILD"
target(
    name    = "custom_build",
    driver  = "bash",
    scratch = [heph.go.gocache_addr()],
    run     = "go build -o $OUT ./cmd/tool",
    out     = "tool",
)
```

| Argument | Default | Meaning |
|----------|---------|---------|
| `goos` / `goarch` | this machine's | Target platform of the cache to share. |
| `gotool` | `"host"` | Toolchain selector — `"host"`, a pinned version, or a target address. Match whatever the variant you're building against declares. |
| `tags` / `goexperiment` / `gcflags` / `ldflags` | `[]` | The rest of the variant's factors — pass what the variant uses, or the target warms a different cache than the one it meant to share. |
| `race` | `false` | Address the race-detector variant of the cache. |

`gocache_addr()` resolves the module from the *calling* BUILD file's nearest
`go.mod`, so a target gets the same cache the Go driver's own targets in
that module already use.

## Private modules

Set `GOPRIVATE` the way you already do for `go get`. Either of these works:

```bash
export GOPRIVATE=github.com/acme/*
go env -w GOPRIVATE=github.com/acme/*
```

`go` then skips the proxy and the checksum database for those modules and runs
`git` directly. This works with every `gotool`, including a pinned SDK. No heph
configuration is needed.

Fetching needs the same things it needs outside heph:

- **`git` on `PATH`**, plus `ssh` and any credential helper your git config names.
  heph downloads the Go SDK, but it doesn't provide git.
- **Your git config**, read from `HOME` or `XDG_CONFIG_HOME`, or from
  `GIT_CONFIG_GLOBAL` if set (so `url.insteadOf` and `credential.helper` work).
- **Your credentials**, from `SSH_AUTH_SOCK`, `GIT_SSH_COMMAND`, `GIT_ASKPASS` or a
  credential helper. Git's terminal prompts are off, so a missing credential fails
  instead of hanging.

Module downloads see the host's `PATH` (other targets don't) so `go` can find
`git`. Under a [runner](#running-go-tools-under-a-runner) the runner's own
environment applies instead: `git`, `ssh` and your config must exist there.

If a fetch fails, the target fails and names the package. Run `go list <package>`
in the same shell to reproduce it. A failure isn't cached, so a fixed credential
takes effect on the next run. Every command that resolves targets, including
`heph query`, needs access to the private module.

Only these host variables reach a fetch: the Go ones that say where modules come
from (`GOPATH`, `GOPROXY`, `GONOPROXY`, `GOSUMDB`, `GONOSUMDB`, `GOPRIVATE`,
`GOINSECURE`, `GOVCS`, `GOAUTH`), git and credential settings (`HOME`, `NETRC`,
`XDG_CONFIG_HOME`, `GIT_CONFIG_GLOBAL`, `GIT_ASKPASS`, `GIT_SSH`,
`GIT_SSH_COMMAND`, `SSH_AUTH_SOCK`), and certificate and proxy settings
(`SSL_CERT_FILE`, `SSL_CERT_DIR`, `GIT_SSL_CAINFO`, `HTTP_PROXY`, `HTTPS_PROXY`,
`NO_PROXY`). `GOFLAGS` is not passed; set build tags in heph instead (see
[Go environment](#go-environment)).

:::warning
None of these variables is part of a cache key, and `GOPRIVATE` turns off the
checksum check. A moved tag keeps serving the cached bytes, so publish a new
version instead of moving a tag. Git config can also change the bytes (Git LFS
gives real files with the filter configured, pointer files without), so machines
sharing a remote cache need the same setup.
:::

A private module is fetched twice on a cold build, once into your own Go module
cache and once into heph's. Warm builds fetch nothing.

## Linting and formatting

A Go module gets four extra targets the moment it has a `.golangci.yml` (or
`.golangci.yaml`) at its module root — no `provider_state` toggle needed. Lint
analysis sees the module's whole first-party dependency graph, not just the
package being linted, so interprocedural checks (a `printf`-style wrapper, a
context that's never cancelled, …) stay accurate across package boundaries.

| Target | Does |
|--------|------|
| `lint-check` | Fails the build if the package has lint findings. Reports only, writes nothing. |
| `lint` | Applies the linter's suggested fixes back into the package's sources. |
| `format-check` | Fails the build if any file in the package isn't formatted. Reports only, writes nothing. |
| `format` | Reformats the package's sources in place. |

```bash title="terminal"
heph run //lib/auth:lint-check      # gate: fails on findings
heph run //lib/auth:lint            # fixer: applies suggested fixes
heph run //lib/auth:format-check    # gate: fails if unformatted
heph run //lib/auth:format          # fixer: reformats in place
```

`lint` and `format` rewrite files in the package directory — the same
in-place rewrite behavior as any [codegen](../concepts/codegen.md) fixer
target, including on failure: fixes are written back after an exit code from 1
to 127, and the target still fails. A package whose module has no `.golangci.yml` gets none of these four
targets; `:build` and `:test` are unaffected either way.

Within a module that does opt in, [`provider_state(lint = False)`](#skipping-lint)
drops `lint-check`/`lint` for a package while leaving `format`/`format-check`
in place — the two families are gated independently.

### Selecting and configuring linters

`.golangci.yml` uses golangci-lint's **v2** config format.
`linters.default`/`enable`/`disable` select among two available linters:

| Linter | Covers |
|--------|--------|
| `govet` | The standard `go vet` analyzers plus `inline` (on by default), and opt-in ones (`shadow`, `fieldalignment`, `nilness`, `sortslice`, `unusedwrite`, `atomicalign`, `deepequalerrors`, `findcall`, `httpmux`, `reflectvaluecompare`). |
| `staticcheck` | Every staticcheck check: `SA*`, `S*` (simplifications), `ST*` (style) and `QF*` (quick fixes). |

```yaml title=".golangci.yml"
version: "2"
linters:
  default: standard   # "standard" (the default), "all", or "none"
  settings:
    govet:
      enable: [shadow]
      settings:
        printf:
          funcs: [Wrapf]
    staticcheck:
      checks: [all, -ST1000]
```

| Key | Effect |
|-----|--------|
| `linters.default` | `standard` (the default) and `all` both run `govet` and `staticcheck`; `none` starts from no linters. |
| `linters.enable` / `linters.disable` | Add or remove linters from the default set, by name. |
| `linters.settings.govet.enable` / `.disable` | Turn individual vet analyzers on or off, by name. An unknown analyzer name is an error. |
| `linters.settings.govet.enable-all` / `.disable-all` | Start from every analyzer (minus `disable`), or from none (plus `enable`). `enable-all` can't be combined with `enable` or `disable-all`, nor `disable-all` with `disable`. |
| `linters.settings.govet.settings.<analyzer>.<flag>` | Per-analyzer flags, e.g. `printf.funcs`, `shadow.strict`. |
| `linters.settings.staticcheck.checks` | Check patterns to include, e.g. `all`, `SA1000`, `-ST1003`, `SA1*`. `S*` means the `S` checks only, not `SA*`/`ST*`. Leaving `checks` out runs the defaults; `checks: []` runs none. |
| `linters.settings.staticcheck.initialisms` / `.dot-import-whitelist` / `.http-status-code-whitelist` | Config consumed by specific style checks. A `staticcheck.conf` file is not read. |

To lint with `govet` only, set `default: none` and `enable: [govet]`; to drop
the `inline` analyzer, add it to `linters.settings.govet.disable`.

:::warning
A golangci-lint v1 config is refused, with an error naming each v1 key found
(`linters-settings`, `linters.disable-all`, `issues.exclude-rules`, …) and the
`gosimple`/`stylecheck` linter names, which v2 folded into `staticcheck`.
Convert it with `golangci-lint migrate`. A `version` other than `"2"` is
refused too; a config with no `version` at all is read as v2.
:::

:::note
`unused` needs whole-program analysis and isn't available in this per-package
model.
:::

### Suppressing findings

```go title="handler.go"
//nolint:staticcheck // legacy API
func handle() {
	...
}
```

A `//nolint[:linter1,linter2]` comment trailing a line covers that line. Above
a statement or declaration it covers the whole of it, a function body
included; above the `package` clause it covers the whole file. Bare `//nolint`
(or `//nolint:all`) covers every linter, and linter names are
case-insensitive. The directive must start the comment: `// see //nolint` is
not one. Name `staticcheck` for any `SA`/`S`/`ST`/`QF` finding.

`linters.exclusions` suppresses by rule instead of by comment:

```yaml title=".golangci.yml"
linters:
  exclusions:
    generated: lax        # lax (default) | strict | disable
    presets:
      - common-false-positives
    rules:
      - linters: [staticcheck]
        path: "_test\\.go$"
        text: "S1002"
      - linters: [govet]
        text: 'shadow: declaration of "(err|ctx)"'
    paths:
      - "^third_party/"
```

| Key | Effect |
|-----|--------|
| `generated` | Whether findings in generated files are excluded: `lax` (default), `strict`, or `disable`. |
| `presets` | Built-in exclude patterns: `comments`, `common-false-positives`, `legacy`, `std-error-handling`. |
| `rules` | Per-rule `linters` / `path` / `path-except` / `text` / `source` filters — all present conditions on a rule must match. A rule needs at least two conditions and can't set both `path` and `path-except`; an invalid rule is an error. |
| `paths` / `paths-except` | Whole-file regexes to exclude (or to exclusively include). |

Paths are matched relative to the directory holding `.golangci.yml` (the
module root), so `^internal/` works. `run.relative-path-mode` may be `cfg`
(the default) or `gomod`, which mean the same here; `gitroot` and `wd` are
refused. `text` is matched against `<analyzer>: <message>`, e.g.
`SA1019: …` or `shadow: …`, and `source` against the source line the finding
is on.

### Formatters

`format` and `format-check` default to `gofmt` when `.golangci.yml` sets no
`formatters`. Enable `gofumpt` and/or `goimports` (import sorting only — it
does not add missing imports) and tune their settings:

```yaml title=".golangci.yml"
formatters:
  enable:
    - gofumpt
    - goimports
  settings:
    gofmt:
      simplify: false   # default true
    gofumpt:
      extra-rules: true
    goimports:
      local-prefixes: [github.com/myorg/myrepo]
  exclusions:
    generated: lax
    paths:
      - "_gen\\.go$"
```

| Key | Effect |
|-----|--------|
| `formatters.enable` | `gofmt` (default), `gofumpt`, `goimports`. Applied imports → gofmt → gofumpt regardless of listing order. |
| `formatters.settings.gofmt.simplify` / `.rewrite-rules` | `gofmt -s` simplification (on by default) and rewrite rules. |
| `formatters.settings.gofumpt.module-path` / `.extra-rules` | gofumpt options. |
| `formatters.settings.goimports.local-prefixes` | Import groups treated as "local" when sorting. |
| `formatters.exclusions.generated` / `.paths` | Same shape as the linter exclusions, applied to formatting instead. |

### Pinning the analyzer binary

Lint and format targets run through `heph-govet`, a binary the plugin
downloads and verifies automatically the first time it's needed — nothing to
configure by default. The default download is itself an [HTTP Fetch](./http-fetch.md)
target, checksum-verified against a digest baked into the plugin at release
time.

Point the `govet` option at a different target address to use another build
instead — for example one that compiles `heph-govet` from a local source
tree:

```yaml title=".hephconfig"
options:
  gotool: "1.27.0"
  govet: "//tools/heph-govet:build"
```

Building `heph-govet` from source needs a Go toolchain of at least the
version its own module targets — set `gotool` accordingly, or the build
fails. The plugin's default published binary is unaffected either way.

Add a `"govet/<tag>/<goos>/<goarch>"` entry to `checksums` to verify a pinned
`govet` release download other than the plugin's own build.

## Logs

The output of the Go tools a target runs goes to that target's log, which
`heph log <addr>` prints. Each tool's output is written when the tool exits, not
while it runs, so a Go target's log stays empty until its first tool finishes.

| Step | What reaches the log |
|---|---|
| Compiling (`go tool compile`, `asm`, `pack`) | stdout and stderr |
| Formatting | stdout and stderr |
| Format check | stderr. The files that need formatting are named in the error, not the log. |
| Linting | stderr. The JSON report is the target's output and is not logged. |
| Resolving packages (`go list`), downloading modules (`go mod download`) | nothing on success |

When a tool itself fails (an error rather than a finding), both its stdout and
stderr go to the log.

## Provider functions

The go plugin exposes one helper function in every BUILD file under the `heph.go`
namespace.

| Function | Signature | Returns |
|----------|-----------|-------|
| `heph.go.build_addr` | `build_addr(pkg: string, variant: string = "") -> string` | The address of `pkg`'s `build` target, optionally pinned to a named [build variant](#build-variants). `pkg` accepts a package path or a path relative to the calling BUILD file's package. |

The function enforces its argument types: wrong type, missing required argument,
or unknown keyword produces a clear error.

See [Build variants](#build-variants) for usage details.

## Build variants

Go targets compile against a **build variant**: a named, reusable set of
factors — target OS/architecture, build tags, `GOEXPERIMENT`, extra compiler
and linker flags — declared once and selected by name from an address. There
is no implicit variant, so declare at least one before building.

Declare variants with `provider_state`, scoped to a Go **module** (the
directory containing `go.mod`):

```python title="BUILD"
provider_state(provider = "go", variants = {
    "base": {"goos": "linux", "goarch": "amd64"},
    "release": {
        "inherit": "base",
        "goexperiment": ["arenas"],
        "gcflags": ["-l"],
        "ldflags": ["-s", "-w"],
        "tags": ["prod"],
    },
})
```

| Field          | Type           | Required                       | Meaning |
|----------------|----------------|---------------------------------|---------|
| `goos`         | `string`       | yes (directly or via `inherit`) | Target operating system, e.g. `"linux"`. |
| `goarch`       | `string`       | yes (directly or via `inherit`) | Target architecture, e.g. `"amd64"`. |
| `tags`         | `list[string]` | no                               | Build tags to compile with. |
| `goexperiment` | `list[string]` | no                               | `GOEXPERIMENT` values to enable. |
| `gcflags`      | `list[string]` | no                               | Extra flags passed to `go tool compile`. |
| `ldflags`      | `list[string]` | no                               | Extra flags passed to `go tool link`. |
| `buildmode`    | `string`       | no                               | Link mode: `"exe"` (default) or `"pie"`. See [Buildmode: static vs PIE](#buildmode-static-vs-pie). |
| `inherit`      | `string`       | no                               | Name of another variant in the same map to start from. |

`cgo` is not a variant field — every heph-built Go target compiles with
`CGO_ENABLED=0`, unconditionally.

`inherit` resolves the named variant first, then overlays the fields you set
on top of it. List fields (`tags`, `goexperiment`, `gcflags`, `ldflags`) are
**replaced**, not merged — in the example above, `release` ends with
`tags = ["prod"]`, not `["prod", ...]` plus whatever `base` had. `goos` and
`goarch` can be omitted when inheriting from a variant that already sets them.
Inheritance cycles are rejected with an error.

### Buildmode: static vs PIE

`buildmode` controls the binary's link mode for a `package main` target's
`:build`:

| Value   | Behavior |
|---------|----------|
| `"exe"` | Default. Matches plain `go build`. On Linux, links a statically linked binary with no interpreter — it runs in a `FROM scratch` or distroless image. |
| `"pie"` | Position-independent executable. On Linux this always needs `/lib/ld-linux-<arch>.so.1` present at run time, even with cgo disabled. |

```python title="BUILD"
provider_state(provider = "go", variants = {
    "release": {"goos": "linux", "goarch": "arm64", "buildmode": "pie"},
})
```

On darwin/arm64 the Go linker makes every executable PIE regardless of this
setting, so both values produce the same kind of binary there — the knob only
changes behavior on Linux.

Library targets and archives are unaffected by `buildmode`; it only applies to
the linked binary of a `package main`.

### Selecting a variant

Add `@v=NAME` to a target address:

```bash title="terminal"
heph run //cmd/server:build@v=release     # compile with the "release" variant
heph run //cmd/server:test@v=base         # run tests under "base"
```

A variant is resolved by walking from the target's package up to its module
root — the closest ancestor package that declares `NAME` wins. A `variants`
map declared outside the target's module (above its `go.mod`) doesn't apply
to it. An address with no matching `@v=` fails with the list of variant names
available at that point in the tree.

A `package main` target's `:build` also accepts the plain address, with no
`@v=` at all, as a shortcut: it forwards to whichever declared ancestor
variant's `goos`/`goarch` match the machine running the command.

```bash title="terminal"
heph run //cmd/server:build     # forwards to a variant matching this machine, if one exists
```

If no declared variant matches the host, the plain address doesn't resolve.
Library targets have no such shortcut — always give them `@v=NAME`.

In a BUILD file, don't assemble these address strings by hand — use
`heph.go.build_addr()`:

```python title="BUILD"
heph.go.build_addr(pkg, variant = "")
```

| Argument  | Default | Meaning |
|-----------|---------|---------|
| `pkg`     | required | The target's package, e.g. `"cmd/server"`. Starting with `./` or `../`, it resolves relative to the calling BUILD file's package instead — same rules as [relative addresses](../reference/addresses.md#relative-forms). A path that resolves outside the workspace is an error. |
| `variant` | `""`     | The variant name. Omit (or pass `""`) for the plain, unparameterized address. |

```python title="cmd/server/BUILD"
target(
    name = "image",
    driver = "bash",
    deps = {"bin": heph.go.build_addr("cmd/server", "release")},
    run = "./package-image.sh $SRC_BIN $OUT",
    out = "image.tar",
)
```

The image target now embeds the `release`-variant binary. Calling `build_addr`
only formats the address — it does not resolve or build anything, and it does
not check that the variant is actually declared.

`pkg` can also be given relative to the calling package:

```python title="cmd/server/BUILD"
heph.go.build_addr("./worker", "release")   # -> //cmd/server/worker:build@v=release
heph.go.build_addr("../shared")             # -> //cmd/shared:build
```

:::note
List every provider-exposed BUILD function with `heph inspect functions`.
:::

## Generated code and test data

The provider analyzes Go packages, but a package often needs files that aren't
hand-written `.go` sources — generated code (protobuf stubs, mocks, enums) or
fixtures a test reads at runtime. You don't wire these into the `:build` and
`:test` targets by hand. Instead you **label** the target that produces them and
the provider picks it up automatically.

Three labels are recognized:

| Label           | Attach to a target that produces…                                          | Pulled into |
|-----------------|------------------------------------------------------------------------------|-------------|
| `go_src`        | Generated `.go` sources (and small embedded files cheap to produce).       | `:build`, `:build_test` |
| `go_embed_src`  | Embed-only assets for `//go:embed` that should not block `query`/`list`.   | `:build`, `:build_test` |
| `go_test_data`  | Files a test reads at runtime (fixtures, goldens).                         | `:test`, `:xtest`  |

### `go_src` — generated source

Label a codegen target `go_src` and its output tree is unpacked into the
package before analysis, so the generated `.go` (and embedded) files are
compiled as part of the package — exactly as if you'd committed them. This is
how `go list`, the build, and the tests all see code produced by `protoc`,
`mockgen`, `stringer`, and friends.

```python title="api/BUILD"
target(
    name = "proto",
    driver = "bash",
    codegen = "copy",
    labels = ["go_src"],
    deps = {"src": glob("*.proto")},
    out = glob("*.pb.go"),
    run = "protoc --go_out=. $SRC_SRC",
)
```

The `api` package now builds and tests with `api.pb.go` included — no `deps`
entry, no reference to `:proto` anywhere. Add the generator, label it, done:

```bash title="terminal"
heph run //api:build     # compiles your sources + the generated .pb.go
heph run //api:test      # tests see the generated code too
```

:::tip
Pair `go_src` with `codegen = "copy"` (see [Codegen](../concepts/codegen.md))
so the generated files also land in the tree for your editor and `gofmt`, and
`heph tool codegen gitignore` keeps them out of git.
:::

### `go_embed_src` — embed assets excluded from package analysis

Label a target `go_embed_src` when it produces files referenced by `//go:embed`
that are expensive to build and should not run during `query`, `list`, or IDE
metadata operations.

Unlike `go_src`, outputs from `go_embed_src` targets are **not** staged during
package analysis. `heph query`, `heph list`, and editor integrations complete
without triggering the asset build. The files are staged only when the package
actually compiles.

```python title="web/BUILD"
target(
    name = "bundle",
    driver = "bash",
    labels = ["go_embed_src"],
    deps = {"src": glob("frontend/**")},
    out = "dist",
    run = "npm ci && npm run build -- --outdir=$OUT",
)
```

The package's `//go:embed dist/*` directive is satisfied at compile time, without
a frontend build running during `query` or metadata operations.

`go_embed_src` respects `go_codegen_root`: when an ancestor sets
`go_codegen_root = True`, embed-src targets are searched by package prefix across
the whole subtree, the same as `go_src`.

:::tip
If your embed asset is cheap to produce (a few static templates, a small binary),
`go_src` works fine — its output tree is staged before both analysis and compile.
Use `go_embed_src` specifically when the asset build is expensive enough that
blocking `query` or metadata on it is costly.
:::

### `go_test_data` — test fixtures

Tests frequently read files from disk — golden files, sample inputs, a fixture
database. Label the target that produces them `go_test_data` and its outputs are
staged into the sandbox next to the test binary when `:test` (or `:xtest`) runs,
so the test finds them at the path it expects.

```python title="parser/BUILD"
target(
    name = "fixtures",
    driver = "bash",
    labels = ["go_test_data"],
    deps = {"src": glob("schema/*.json")},
    out = glob("testdata/*.golden"),
    run = "./gen-goldens.sh",
)
```

```bash title="terminal"
heph run //parser:test     # the .golden files are present in the sandbox
```

Because the sandbox is isolated, a test only sees the files its package
declares. Labeling a fixture target `go_test_data` is what makes those files
visible to the test without loosening isolation — the test stays reproducible
and cacheable.

### Generated dependency addresses

The provider wires each package's imports automatically through two address
families it generates — you reference these only when reading a dependency
graph, never by hand:

| Address | Resolves to |
|---------|-------------|
| `@heph/go/std/<pkg>` | A package from the Go standard library. |
| `@heph/go/thirdparty/<module>@<version>` | A pinned third-party module. |

Because the module and version are part of the address, a dependency bump
changes the address and invalidates only the targets that import it.

## provider_state — per-package configuration

`provider_state(provider="go", ...)` placed in a BUILD file configures the Go
provider for that package. `go_codegen_root` and `go_codegen_deps` always extend
to descendant packages. `test`, `lint`, and `link` apply to the exact declaring
package by default; add `recursive = True` to extend them to descendants. When
the same key applies at multiple depths, the deepest (closest) declaration wins.

:::tip
`heph inspect states //pkg --inherited` prints every `provider_state`
declaration a package inherits, root first — a quick way to check what a
package actually sees before chasing it through the BUILD file tree. See
[Inspecting builds](/docs/guides/inspecting-builds#what-provider_state-applies-to-this-package).
:::

### Recognized keys

| Key               | Type                  | Effect |
|-------------------|----------------------|----------|
| `go_codegen_root` | `bool`                | When `True` on an ancestor, `go_src` and `go_embed_src` targets are searched across the whole subtree rooted here instead of only the leaf package. Use when one generator feeds many descendant packages. Always applies to descendants, independent of `recursive`. |
| `go_codegen_deps` | `list[string]`        | Explicit codegen target addresses injected into every descendant package's sandbox. For generators not labelled `go_src`. The closest ancestor carrying it wins. Always applies to descendants, independent of `recursive`. |
| `go_embed_deps`   | `list[string]`        | Explicit embed-asset target addresses injected into every descendant package's compile step. The analog of `go_codegen_deps` for the `go_embed_src` lane — for targets that produce embed-only assets but aren't labelled `go_embed_src`. The closest ancestor carrying it wins. |
| `variants`        | `map[string, struct(...)]` | Declares named [build variants](#build-variants) that this package and its descendants select with `@v=NAME`, bounded to the enclosing Go module. |
| `test`            | `bool \| struct(...)` | Controls test-target generation and configuration. Applies to the exact package by default; add `recursive = True` to extend to descendants. See below. |
| `lint`            | `bool`                | `lint = False` drops the package's `lint-check`/`lint` targets; `lint = True` (or unset) keeps them, within a module that opts into linting at all. `format`/`format-check` are unaffected. Applies to the exact package by default; add `recursive = True` to extend to descendants. See [Skipping lint](#skipping-lint). |
| `link`            | `struct(...)`         | Link settings for a `main` package's `build` (binary) target. Applies to the exact package by default; add `recursive = True` to extend to descendants. See [Link configuration](#link-configuration). |
| `recursive`       | `bool`                | When `True`, extends this state's `test`, `lint`, and `link` config to all descendant packages. `go_codegen_root` and `go_codegen_deps` are unaffected — they always apply to descendants. |

### Skipping tests

`test = False` disables test-target generation for the exact declaring package.
Add `recursive = True` to disable across the whole subtree. A deeper `test = True`
(or the struct form) re-enables them — the closest applicable ancestor wins.

```python title="BUILD"
# Disable tests for this package only:
provider_state(provider = "go", test = False)

# Disable tests for this package and all descendants:
provider_state(provider = "go", recursive = True, test = False)

# Re-enable in a subdirectory:
provider_state(provider = "go", test = True)
```

### Skipping lint

`lint = False` drops the `lint-check`/`lint` targets for the exact declaring
package, the same scoping rules as `test`: add `recursive = True` to disable
across the whole subtree, and a deeper `lint = True` re-enables them — the
closest applicable ancestor wins. This only applies within a module that
already has a `.golangci.yml`/`.golangci.yaml` at its root; it can't turn
linting on for a module that hasn't opted in.

```python title="BUILD"
# Drop lint targets for this package only:
provider_state(provider = "go", lint = False)

# Drop lint targets for this package and all descendants:
provider_state(provider = "go", recursive = True, lint = False)

# Re-enable in a subdirectory:
provider_state(provider = "go", lint = True)
```

`format`/`format-check` are a separate family and keep running regardless —
they're a different tool with a different verdict. The internal per-variant
lint-analysis unit also stays resolvable even when a package opts out, so a
still-linted importer can still pull in this package's facts for
interprocedural analysis; it produces no user-visible diagnostics on its own.

### Test environment

The struct form configures the generated `test`/`xtest` run targets. Like the
boolean form, it applies to the exact declaring package by default. Add
`recursive = True` to extend it to descendants. A struct-form state also
re-enables tests even when an ancestor set `test = False`.

```python title="BUILD"
provider_state(
    provider = "go",
    test = {
        "env":              {"FOO": "1"},   # hashed; affects the cache key
        "pass_env":         ["HOME"],       # hashed; affects the cache key
        "runtime_env":      {"BAR": "2"},   # not hashed; runtime-only
        "runtime_pass_env": ["PATH"],       # not hashed; runtime-only
        "pre_run":          ["export FOO=bar", "mkdir -p ./scratch"],
        "runner":           "//tools/devenv:runner",   # hashed; affects the cache key
    },
)
```

| Field              | Type           | Hashed | Description |
|--------------------|----------------|--------|-------------|
| `env`              | `map[string]`  | yes    | Env vars set on the test run. |
| `pass_env`         | `list[string]` | yes    | Names of host env vars forwarded to the test run. |
| `runtime_env`      | `map[string]`  | no     | Like `env` but excluded from the cache key. |
| `runtime_pass_env` | `list[string]` | no     | Like `pass_env` but excluded from the cache key. |
| `pre_run`          | `list[string]` | yes    | Shell lines run before the test binary. When non-empty, the target switches from the `exec` driver to the `bash` driver so the lines execute as shell. |
| `resources`        | `map[string]`  | no     | [Resources](/docs/concepts/resources) each generated test run reserves, e.g. `{"cpu": 4, "memory": "2G"}`. Not part of the cache key. Compile, link and `build_test` targets are unaffected. Per pool, the deepest declaration wins. |
| `runner`           | `string` (target address) | yes | Exec [runner](/docs/concepts/runners) the test runs under, overriding the plugin's own `runner` option for this package's tests. See [Running Go tools under a runner](#running-go-tools-under-a-runner). |

### Link configuration

The `link` struct configures the `build` (binary) target generated for a
`package main`. It applies to the exact declaring package by default; add
`recursive = True` to extend it to descendant packages.

When multiple applicable states carry `link`, their values accumulate
shallow-to-deep: a recursive ancestor's flags and deps are collected first,
then the package's own. For `deps`, accumulation happens per dep group — see
[Naming dep groups](#naming-dep-groups).

```python title="BUILD"
provider_state(
    provider = "go",
    link = {
        "flags": ["-X", "main.version=${read://release:version}", "-s", "-w"],
        "deps":  ["//embed:assets"],
    },
)
```

| Field   | Type                                                            | Hashed | Description |
|---------|-----------------------------------------------------------------|--------|-------------|
| `flags` | `list[string]`                                                  | yes    | Extra flags passed to `go tool link` after the variant's `ldflags`. Each entry is exactly one argument — see [Link flags](#link-flags). |
| `deps`  | `string \| list[string] \| map[string, string \| list[string]]` | yes    | Target addresses staged into the link sandbox as hashed inputs. |

Unknown keys in the `link` map are rejected with a clear error naming the unrecognized field.

#### Link flags

Link flags are not run through a shell. Each entry is one argument, passed as
written: nothing splits it on spaces, and `$VAR`, `$(…)` and backticks reach the
linker literally. Write a flag and its value as two entries:

```python title="BUILD"
link = {"flags": ["-X", "main.version=1.2.3"]}    # right
link = {"flags": ["-X main.version=1.2.3"]}       # one argument: the linker rejects it
```

A link that fails with `flag provided but not defined` points at this.

To stamp a value another target produces, reference it in the flag:

| Form | Effect |
|------|--------|
| `"main.version=${read://pkg:name}"` | The target's output, part of the cache key: a new value relinks the binary. See [Deferred values](/docs/concepts/deferred-values). |
| `"main.version=${runtime_read://pkg:name}"` | The target's output, read when the link runs and kept out of the cache key: a new value alone does not relink, so a cached binary keeps the value it was linked with. |

```python title="BUILD"
provider_state(
    provider = "go",
    link = {"flags": ["-X", "main.version=${runtime_read://release:version}"]},
)
```

:::note
`link.runtime_deps` is no longer accepted and fails with an error showing the
`${runtime_read://…}` rewrite above. A stamp written with shell substitution
(`$(cat …)`) now stamps that text literally — rewrite it with `${read://…}` or
`${runtime_read://…}`.
:::

#### Naming dep groups

A single address, or a list of addresses, lands in the default group and is
staged in the sandbox under the `link_deps` key:

```python title="BUILD"
provider_state(
    provider = "go",
    link = {"deps": ["//embed:assets", "//embed:more"]},
)
```

Pass a map instead to split `deps` into named groups. Each
key is used verbatim as the sandbox key its addresses are staged under, and a
map value can be a single address string or a list:

```python title="BUILD"
provider_state(
    provider = "go",
    link = {
        "deps": {
            "assets": ["//embed:assets"],
            "icons":  "//embed:icons",   # a bare string is a single-address group
        },
    },
)
```

The same group name declared on a recursive ancestor and on the package itself
merges shallow-to-deep; different group names stay separate.

Group names the plugin uses on every link are reserved: a group named `gosdk`,
`testmain`, `link_deps`, or starting with `lib_` is refused with an error
asking you to rename it.

## Claude Code plugin

`heph-go` is a [Claude Code](https://claude.com/claude-code) plugin focused on Go
under heph: it teaches Claude to enable the provider and drivers, wire generated
code (`go_src` / `go_codegen_root` / `go_codegen_deps`) and test fixtures
(`go_test_data`), and keep `:build` / `:test` green.

It ships from this docs site, which doubles as a plugin **marketplace**.

### Install

Run both commands inside Claude Code:

```text title="Claude Code"
/plugin marketplace add hephbuild/hephbuild.github.io
/plugin install heph-go@heph-marketplace
```

The first command registers the marketplace from this repository; the second
installs the plugin. Restart Claude Code if prompted.

### What you get

| Piece | What it does |
|---|---|
| **Skill `heph-go`** | Auto-activates whenever Claude works on Go under heph — enabling the provider and the `go.golist` / `go.compile` / `go.testmain` drivers, building and testing packages, wiring `go_src` / `go_embed_src` / `go_codegen_root` / `go_codegen_deps` / `go_embed_deps` and `go_test_data`, pinning `gotool`, or debugging missing generated code, embeds, modules, or testdata. Carries this page's reference bundled. |
| **Agent `heph-go-expert`** | A specialist subagent for non-trivial Go-in-heph jobs: standing up the provider, wiring cross-package codegen, staging fixtures, or diagnosing why a `:build` / `:test` fails to see what it needs. |
| **`/heph-go-setup`** | Turn on and configure Go support — provider, the three drivers, `gotool`, and `skip`. |
| **`/heph-go-codegen`** | Wire generated code and test fixtures into a package via `go_src`, `go_codegen_root`, `go_codegen_deps`, and `go_test_data`. |
| **`/heph-go-check`** | Audit a workspace's Go setup — drivers enabled, `gotool` / `skip` sane, generated code and fixtures wired, `:build` / `:test` green — and fix what isn't. |

The skill activates on its own — you don't invoke it. Type a command with its
leading slash; address the agent by name ("ask the heph-go-expert to…").

:::tip
The plugin's bundled knowledge mirrors this page. When an exact option or label
matters, the skill fetches the matching `.md` doc live (indexed at
[llms.txt](https://hephbuild.github.io/llms.txt)), so it stays current even
between plugin updates.
:::

For general heph support beyond Go, install `heph-expert` the same way — see the
[Claude Code plugin guide](../guides/claude-code-plugin.md).

### Update

Pull the latest marketplace catalog, then upgrade:

```text title="Claude Code"
/plugin marketplace update heph-marketplace
/plugin install heph-go@heph-marketplace
```

### Uninstall

```text title="Claude Code"
/plugin uninstall heph-go@heph-marketplace
```
