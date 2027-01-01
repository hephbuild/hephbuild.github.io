# heph go provider — full reference

Distilled from <https://hephbuild.github.io/docs/plugins/go>. When exact current
behavior matters, fetch that page (its `.md` twin is indexed at
<https://hephbuild.github.io/llms.txt>).

## What it is

`go` is a **provider**: it discovers Go packages (by `go.mod` + sources) and
generates the targets to build and test them. It registers no driver you call by
hand. Nine **managed drivers** do the underlying work:

| Driver          | Does                                                                            |
|-----------------|---------------------------------------------------------------------------------|
| `go.toolchain`  | Downloads and provisions the hermetic Go SDK.                                   |
| `go.golist`     | Package metadata analysis — the equivalent of `go list`.                        |
| `go.compile`    | Compiles a Go package archive (importcfg, `//go:embed` resolution, asm, pack).  |
| `go.testmain`   | Generates the test `main` for `go test`.                                        |
| `go.lint`       | Analyze unit: runs `heph-govet`, produces facts + a lint report (backs the internal `_lint-analyze` target). |
| `go.lint_gate`  | Fails the build on lint findings (backs `lint-check`).                          |
| `go.lint_fix`   | Applies suggested fixes in place (backs `lint`).                                |
| `go.format`     | Reformats sources in place (backs `format`).                                    |
| `go.format_check` | Fails the build if sources aren't formatted (backs `format-check`).           |

You should not interact with these drivers directly; they are internal plumbing.

## Registration

The Go plugin is an **external plugin** (not compiled into the heph binary). A
single `plugins:` entry loads the provider and all its drivers:

```yaml title=".hephconfig"
plugins:
  - builtin: exec          # required: the test targets run with it
  - url: https://github.com/hephbuild/heph-artifacts-v1/releases/download/v<HEPH_VERSION_URL>/plugin-go.json
    checksum: sha256:<hex> # from plugin-go.json.sha256; required
    options:
      gotool: "1.27.0"       # required — pinned version, "host", or a target address
      skip: []               # optional
      checksums:             # optional; recommended for supply-chain verification
        "1.27.0/linux/amd64": "<sha256hex>"
        "1.27.0/darwin/arm64": "<sha256hex>"
```

### Plugin options

| Option     | Type                 | Default      | Description |
|------------|----------------------|--------------|-------------|
| `gotool`   | `string`             | **required** | Go toolchain to use. Set to a pinned version like `"1.27.0"` (hermetic SDK downloaded from `go.dev/dl`), `"host"` (use the `go` binary already on the host's `PATH`), or a target address like `"//@heph/bin:go"` (use the toolchain a target produces). |
| `govet`    | `string` (target addr) | the `heph-govet` that ships with the plugin | The `heph-govet` binary lint/format targets run — see "Linting and formatting" below. |
| `cctool`   | `string` (target addr) | the host's `cc` via the `hostbin` provider (`//@heph/bin:cc`) | The C compiler a race-detector build stages where it needs cgo — see "Race detector" below. Only resolved when such a build actually runs. |
| `runner`   | `string` (target addr) | unset        | Exec runner every Go tool (`go list`, `go tool compile`/`asm`/`pack`, `gofmt`, `heph-govet`) runs under, or `"local"`. Reaches the `go_*` drivers as their default and this provider's own `bash` targets (the std install, the thirdparty download) as their `runner` field. See "Running under a runner" below. |
| `checksums` | `map[string, string]` | `{}`        | Expected SHA-256 digests for hermetic SDK tarballs, keyed `"<version>/<goos>/<goarch>"` (e.g. `"1.27.0/linux/amd64"`). Look up values at https://go.dev/dl/?mode=json. Without an entry the download is unverified (warning logged). No effect when `gotool = "host"`. |
| `dlv`      | `string` (target addr) | unset      | Absolute address of a target whose single output is the `dlv` executable `test_debug`/`xtest_debug` run (e.g. `//@heph/bin:dlv`). Unset: the debug families exist but declare no endpoint, and running one fails naming the option. See "Editor test targets" below. |
| `skip`     | `string[]`           | `[]`         | Workspace-relative glob patterns for directories to exclude from Go package discovery. Each pattern is matched against the directory's workspace-relative path. |
| `walk_db`  | path                 | `<homeDir>/heph-plugin-go-fswalk.db` | Path to the filesystem walk cache database. |

`skip` is for non-module code, generated stub trees you manage outside heph, or
vendored packages. Example: `["vendor", "internal/generated/**"]`.

### Toolchain modes

**Hermetic (recommended)** — `gotool` is a Go version string:

- The plugin downloads `go<version>.<goos>-<goarch>.tar.gz` from `go.dev/dl`,
  verifies its SHA-256 (if a `checksums` entry is present), and caches the
  extracted SDK.
- The SDK is the target `//@heph/go/toolchain/<version>:go`; every build, test,
  and analysis target takes it as a tool — no Go installation required on the host.
- `CGO_ENABLED=0`, `GOTOOLCHAIN=local`, and `GOWORK=off` are pinned automatically.
- Third-party module *metadata* still consults the host module cache / `GOPROXY`
  (content-addressed and `go.sum`-verified, same as always).

**Host** — `gotool = "host"`:

- Uses the `go` found on heph's `PATH` (the runner's `PATH` under a runner).
  It becomes `//@heph/go/toolchain/host:go`, a launcher recording that Go's
  `GOROOT` and `GOVERSION`; it keys every Go target, so a moved or upgraded Go
  re-keys the build. Non-hermetic: different Go versions (or install paths, e.g.
  asdf/mise under `$HOME`) across machines give different keys.
- Without a runner it is never cached and runs once per request (a local
  `go env`, a few ms).

**Target** — `gotool` is a target address (e.g. `"//@heph/bin:go"`):

- The plugin builds the given target and uses it as the Go toolchain — for
  example a `go` exposed by the `hostbin` provider, or a `go` from a `nix`
  target. It must follow the toolchain contract below.
- Reproducibility depends entirely on what the target produces.

### Toolchain contract

Whatever the `gotool`, the toolchain is a **tool**: consumers take it read-only
and find `go` by name among its outputs. A toolchain target has **exactly one
output file named `go`**, in one of two shapes:

| Shape | Declares | `GOROOT` is |
|---|---|---|
| Tree | `support_files` with the rest of the GOROOT | the dir above `bin/go` as staged; `go` must be at `<GOROOT>/bin/go` beside `<GOROOT>/pkg/tool` |
| Launcher | no `support_files` | `go env GOROOT`, asked once by a cached probe target (run with `GOROOT` unset, `GOTOOLCHAIN=local`, `GOWORK=off`, `GOENV=off`, through the plugin's `runner`) |

| `gotool` | Toolchain target | Shape |
|---|---|---|
| version | `//@heph/go/toolchain/<version>:go` (outputs `go/bin/go`, `go/bin/gofmt`; rest of GOROOT as `support_files`) | tree |
| `"host"` | `//@heph/go/toolchain/host:go` | launcher |
| `"//pkg:go"` | your target | tree if `support_files`, else launcher |

```python title="tools/BUILD"
# launcher: nix program `go`, one output
target(name = "go", driver = "nix", nixpkgs = "github:NixOS/nixpkgs/<commit>",
       packages = ["pkgs.go"], programs = ["go"])

# tree: go is the output, the rest of GOROOT is support_files
target(
    name = "go",
    driver = "bash",
    run = "cp -r $SRC/go out/",
    out = ["go/bin/go"],
    support_files = ["go/pkg/", "go/lib/", "go/src/", "go/go.env", "go/VERSION"],
)
```

- A directory in `support_files` ends with `/`; without it the entry is a file
  and a directory there fails the build.
- **A toolchain output as one directory is refused** (a tool output must be one
  file); the error points to the migration: output `go/bin/go`, rest as
  `support_files`.
- The pinned toolchain is no longer one directory output; a target that took it
  as a dep must take it as a tool or name the file it needs.
- Hand-written Go action targets (`driver = "go.compile"`/`go.golist`/`go.link`/
  `go.download`) don't work with a launcher toolchain — only provider-generated
  targets read the probe.
- Probe address: `//@heph/go/probe:goroot@tool=<toolchain>,runner=<runner|local>`.
  Not listed by `heph query`; `heph run` it to see (and re-probe) the resolved
  `GOROOT`/`GOVERSION`. A launcher target whose host Go moved keeps its cached
  GOROOT until its bytes or runner change — re-run the probe.
- The std install runs the `go` on its `PATH`, which must be the toolchain's own
  `go` output ("no staged go is on PATH" otherwise); a race build's `cctool` must
  output a file named `cc`.

### Go environment

`GOFLAGS` is not passed through and every Go invocation runs with `GOENV=off`:
shell `GOFLAGS` and `go env -w` settings don't apply (no warning). Use a
variant's `tags` instead of `GOFLAGS=-tags=…`; `-mod=vendor` has no equivalent.
Module-source variables (`GOPROXY`, `GOPRIVATE`, …) are still read for fetches.

## Running under a runner

Set the plugin's `runner` option to run every Go tool inside a described
environment (a devenv shell, a container) instead of on the host:

```yaml title=".hephconfig"
options:
  gotool: "1.27.0"
  runner: "//tools/devenv:runner"
```

It reaches every Go target — the `go_*`-driver ones, the binary/test-binary
links, the thirdparty download, and the std install alike. A build where only
half moved into the environment mixes toolchains and fails to link.

`gotool: "host"` composes with it: under a runner, `"host"` means the `go`
found on the *runner's* `PATH`, probed through the runner, not heph's own
`PATH`. The host toolchain target is then **cached, keyed by the runner's
fingerprint** — so a Go changed inside a runner must move the fingerprint (a Go
inside a devenv nix closure / OCI image does; one from a host dir on the
runner's `PATH` does not). A cached launcher meeting a different `GOVERSION`
fails the probe, naming both versions and the fix. A launcher target's `GOROOT`
is probed through the same runner; a tree toolchain is never probed.

A hand-written target using a `go_*` driver can set its own `runner` field
(including `runner = "local"` to opt out); there is no per-package override
for *generated* targets — the option is workspace-wide.

**Tests are deliberately not covered by it** — a build wants the compiler's
environment, a test often wants the runtime's. Point a package's tests at a
runner independently with `provider_state(test = {"runner": ...})` — see
"`test` — skipping and environment" below. With `test.runner` unset, a test
falls back to the plugin's own `runner` option.

See <https://hephbuild.github.io/docs/concepts/runners> for what a runner is
and the runners exposed via the `devenv` and `oci` plugins.

## Generated targets

For a normal package the provider produces (the two you reference directly):

| Target   | Builds                                          | Labels            |
|----------|---------------------------------------------------|-------------------|
| `:build` | The library, or binary for `package main`.      | —                 |
| `:test`  | The package's in-package tests.                 | `test`, `go-test` |

There is also `:xtest` for external (`package foo_test`) tests, and their
race-detector counterparts `:test_race` / `:xtest_race` (labels `test-race`,
`go-test-race` — see "Race detector" below). A number of internal variants
exist to make compilation and linking agree (`build_test_lib`,
`build_xtest_lib`, `build_testmain_lib`, `testmain`, etc., plus a per-package
`_golist`). These are implementation detail — don't depend on them by hand;
depend on `:build`, `:test`, `:xtest`, `:test_race`, `:xtest_race`.

Inspect what exists:

```bash
heph query all //cmd/server          # all generated targets for the package
heph inspect deps //cmd/server:build # resolved dependency edges
```

## Generated dependency address families

The provider wires every import automatically through two address families. You
only read these (e.g. in a dep graph); never write them by hand.

| Address                                       | Resolves to |
|-----------------------------------------------|-------------|
| `//@heph/go/std/<pkg>`                         | A Go standard-library package. |
| `//@heph/go/thirdparty/<module>@<version>`     | A pinned third-party module (version from `go.mod`). |

Because module + version are part of the address, a dependency bump changes the
address and invalidates only the targets importing it.

## Editor test targets (attached families)

Every package with tests also gets attached targets (`doc`/`params`/`attach`,
see heph-expert's `authoring.md`) that put Run/Debug lenses in an editor and rows
in `heph inspect file <file>`. Nothing to write in a Go workspace.

| Target | Kind | Lens / param |
|---|---|---|
| `test` | cached (what CI runs) | "Test package" on every file in `TestGoFiles` |
| `test_run` | family, entrypoint | "Run test" per test function, `@test=<name>` |
| `test_file` | family, entrypoint | "Run this file's tests", `@test=<a\|b\|c>` |
| `test_debug` | family, entrypoint, endpoint `debug` (`delve`, default port 2345) | "Debug test" per test function |
| `bench_run` | family, entrypoint | "Run benchmark" per benchmark, `@bench=<name>` |
| `xtest`, `xtest_run`, `xtest_file`, `xtest_debug`, `xbench_run` | same | over `XTestGoFiles` |

- Labels `test-entrypoint`, `go-test-entrypoint` (never `test`). Run the test
  binary with `-test.run '^(?:<test>)$'` (`bench_run`: `-test.run '^$'
  -test.bench '^(?:<bench>)$' -test.benchmem`), deps/env as `:test`, in the
  user's environment, uncached. Families: a bare address is refused; selections
  skip them. Give the value as `@test=X` or `heph run --param test=X //pkg:test_run`.
- `test_debug` runs headless delve on `${endpoint:debug}`; the test waits for a
  client (`dlv connect 127.0.0.1:2345`). Needs the `dlv` option. Binary built
  with `-N -l`, linked `-s=false -w=false`. With the `runner` option set, the
  debug families don't exist. macOS needs Apple's `debugserver` (Xcode CLT).
- Lens patterns (line regexes): tests
  `^func ((?:Test|Fuzz)(?:[A-Z0-9_]\w*)?)\(\s*\w+\s+\*testing\.[TF]\)`, benchmarks
  `^func (Benchmark(?:[A-Z0-9_]\w*)?)\(\s*\w+\s+\*testing\.B\)`. Unnamed
  params, a space before `(`, non-ASCII names, multi-line signatures, testify
  suite methods and subtests get no lens.
- **No-match fails.** The generated testmain exits 1 when `-test.run` matches no
  test (`heph: -test.run "<p>" matched no test in <pkg>; …`), and in bench mode
  (`-test.run '^$'`) when `-test.bench` matches no benchmark. Not checked under
  `-test.list`, `-test.fuzz`, `-test.skip`, or a `TestMain` calling
  `os.Exit(m.Run())` itself. `test_run@test=TestA/sub` fails; use
  `heph run //pkg:test_run@test=TestA -- -test.run 'TestA/sub'`.
- Upgrade note: the testmain format changed, so every Go test misses the cache once.

## Race detector

Every package with tests also gets `:test_race` and `:xtest_race` — `test` and
`xtest`, compiled and linked with Go's race detector.

```bash
heph run //lib/auth:test_race     # run this package's tests under the race detector
heph run 'label(test-race)'       # every race-detector test in the workspace
```

Race instrumentation covers the whole program, standard library included, so
race targets are several times slower to build and run than `test`/`xtest`.
They carry the `test-race`/`go-test-race` labels instead of `test`/`go-test`,
so `heph run 'label(test)'` keeps meaning the ordinary suite. Run both
together with `label(test) || label(test-race)`.

`:test_race`/`:xtest_race` accept the same `@v=NAME` variant selection and the
same `provider_state(test = {...})` config (`env`, `pass_env`, `pre_run`,
`runner`, …) as `:test`/`:xtest`. On Linux, a race build always links
`buildmode = "exe"`, even if the selected variant declares
`buildmode = "pie"` — Go's race detector doesn't support PIE there. On darwin
the variant's declared buildmode is honored as-is.

A race build needs a C compiler everywhere except darwin, where Go's race
runtime has no cgo dependency. On Linux, the `cctool` provider option picks
which C compiler to stage (defaults to the host's `cc` via `hostbin`, resolved
only when a race build that needs cgo actually runs):

```yaml title=".hephconfig"
options:
  gotool: "1.27.0"
  cctool: "//@heph/bin:cc"    # default; point elsewhere for a hermetic compiler
```

## Build and module caches

`GOCACHE` (one per Go module + build variant) and `GOMODCACHE` (one shared,
portable cache for downloaded modules) are wired up automatically as
[scratch caches](https://hephbuild.github.io/docs/concepts/scratch) —
nothing to configure. A host-set `GOMODCACHE` is deliberately not passed
through, so the shared cache is what every build sees. Both show up in
`heph tool scratch ls`, are droppable with `heph tool scratch rm` if one
goes bad, and are auditable with `heph run --no-scratch`.

Share the same `GOCACHE` a module's own targets use from a hand-written
target with `heph.go.gocache_addr()`:

```python title="BUILD"
target(
    name    = "custom_build",
    driver  = "bash",
    scratch = [heph.go.gocache_addr()],   # goos, goarch, gotool, tags, goexperiment,
    run     = "go build -o $OUT ./cmd/tool",  # gcflags, ldflags, race — match the variant
    out     = "tool",
)
```

`gocache_addr()` resolves the module from the *calling* BUILD file's nearest
`go.mod`. Pass the same factors (`goos`/`goarch`/`gotool`/`tags`/…) the
variant you're building against declares, or the target warms a different
cache than the one it meant to share.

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
`git`. Under a runner (see "Running under a runner") the runner's own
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
`NO_PROXY`). `GOFLAGS` is not passed; set build tags in heph instead.

**Warning:** None of these variables is part of a cache key, and `GOPRIVATE` turns off the
checksum check. A moved tag keeps serving the cached bytes, so publish a new
version instead of moving a tag. Git config can also change the bytes (Git LFS
gives real files with the filter configured, pointer files without), so machines
sharing a remote cache need the same setup.

A private module is fetched twice on a cold build, once into your own Go module
cache and once into heph's. Warm builds fetch nothing.

## Linting and formatting

A Go module gets `lint-check`, `lint`, `format-check`, and `format` targets the
moment it has a `.golangci.yml`/`.golangci.yaml` at its module (`go.mod`) root
— no `provider_state` toggle needed. No config file → none of the four exist;
`:build`/`:test` are unaffected either way. Lint analysis sees the module's
whole first-party dep graph (via per-package serialized facts), not just the
package being linted, so interprocedural checks stay accurate across package
boundaries.

| Target | Driver | Does |
|---|---|---|
| `lint-check` | `go.lint_gate` | Gate: fails on lint findings. Reports only. |
| `lint` | `go.lint_fix` | Fixer: applies suggested fixes back into sources (in-place codegen). |
| `format-check` | `go.format_check` | Gate: fails if any file isn't formatted. Reports only. |
| `format` | `go.format` | Fixer: reformats sources in place (in-place codegen). |

Within a module that opts in, `provider_state(lint = False)` drops
`lint-check`/`lint` for a package (or subtree with `recursive = True`) while
leaving `format`/`format-check` running — see "`lint` — skipping" below.

`.golangci.yml` is golangci-lint **v2** format. A v1 config is refused with an
error naming each v1 key found (`linters-settings`, `linters.disable-all`,
`issues.exclude-rules`, …, and `gosimple`/`stylecheck` in `enable`/`disable`/
`settings` — v2 folded both into `staticcheck`); convert with `golangci-lint
migrate`. `version` other than `"2"` is refused; no `version` key reads as v2.

Two linters selectable via `linters.default`/`enable`/`disable`: `govet`
(standard `go vet` set plus `inline`, on by default; opt-in `shadow`/
`fieldalignment`/`nilness`/`sortslice`/`unusedwrite`/`atomicalign`/
`deepequalerrors`/`findcall`/`httpmux`/`reflectvaluecompare` via
`linters.settings.govet.enable`; an unknown analyzer name is an error;
`enable-all`+`enable`, `enable-all`+`disable-all`, `disable-all`+`disable` are
refused) and `staticcheck` (every `SA*`/`S*`/`ST*`/`QF*` check, selected by
`linters.settings.staticcheck.checks`; `S*` is the S category only, not SA/ST;
absent `checks` = defaults, `checks: []` = none; `initialisms`/
`dot-import-whitelist`/`http-status-code-whitelist` there too; no
`staticcheck.conf` is read). `default: standard` (the default) and `all` both
run govet + staticcheck; `none` starts empty. For govet only: `default: none` +
`enable: [govet]`. `unused` is NOT available (needs whole-program analysis,
incompatible with the per-package model).

Suppression: `//nolint[:linter1,linter2]` — trailing covers that line; above a
statement/declaration covers the whole node (func body included); above
`package` covers the file; bare/`:all` covers everything; names
case-insensitive; must start the comment. Use `staticcheck` for any
SA/S/ST/QF finding. `.golangci.yml` `linters.exclusions`
(`generated: lax|strict|disable`,
`presets: [comments, common-false-positives, legacy, std-error-handling]`,
`rules: [{linters, path, path-except, text, source}]`, `paths`/`paths-except`).
A rule needs ≥2 conditions and not both `path` and `path-except` (else error).
Paths are relative to the `.golangci.yml` directory (module root);
`run.relative-path-mode` `cfg` (default) / `gomod` accepted, `gitroot`/`wd`
refused. `text` matches `<analyzer>: <message>` (e.g. `SA1019: …`,
`shadow: …`); `source` matches the finding's source line.

Formatters (`formatters:` block): `enable: [gofmt|gofumpt|goimports]` (default
`gofmt` when unset; applied imports → gofmt → gofumpt regardless of listing
order); `settings.gofmt.{simplify (default true),rewrite-rules}`; `settings.gofumpt.{module-path,
extra-rules}`; `settings.goimports.local-prefixes` (sorts/groups only — does not
add missing imports); `exclusions.{generated,paths}` same shape as linter
exclusions.

`heph-govet` (the analyzer/formatter binary) ships with the plugin
and downloads the first time it is needed — nothing to configure. Point the
`govet` provider option at another target address (e.g. a local build) to use
a different binary. Building it from
source needs a `gotool` at least as new as that module's own target version,
or the build fails; the plugin's default published binary is unaffected.

## Build variants

Go targets compile against a named **build variant** — a reusable factor set
(`goos`, `goarch`, plus optional `tags`, `goexperiment`, `gcflags`, `ldflags`)
declared once via `provider_state` and selected by name from an address. No
implicit default exists; declare at least one variant before building.

Declare, scoped to a Go module (the `go.mod` directory):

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

| Field | Type | Required | Meaning |
|---|---|---|---|
| `goos` | `string` | yes (directly or via `inherit`) | Target OS, e.g. `"linux"`. |
| `goarch` | `string` | yes (directly or via `inherit`) | Target arch, e.g. `"amd64"`. |
| `tags` | `list[string]` | no | Build tags. |
| `goexperiment` | `list[string]` | no | `GOEXPERIMENT` values. |
| `gcflags` | `list[string]` | no | Extra `go tool compile` flags. |
| `ldflags` | `list[string]` | no | Extra `go tool link` flags. |
| `buildmode` | `string` | no | Link mode for a `package main` `:build`: `"exe"` (default, static on Linux) or `"pie"` (position-independent, needs an interpreter on Linux). See "Buildmode" below. |
| `inherit` | `string` | no | Another variant name in the same map to start from. |

No `cgo` field — every heph-built Go target has `CGO_ENABLED=0` unconditionally.
`inherit` overlays declared fields onto the resolved base; list fields
(`tags`/`goexperiment`/`gcflags`/`ldflags`) are **replaced wholesale, not
merged**; `goos`/`goarch` may be omitted when the base sets them; inheritance
cycles error.

Only `ldflags` may hold a `${read://pkg:name}` reference; in any other field it
is an error. One mistake in a `variants` map fails every variant in that map.

### Buildmode

`buildmode` picks the link mode for a `package main` target's `:build`:
`"exe"` (default) matches plain `go build` — on Linux the binary links
statically with no interpreter, so it runs in `FROM scratch`/distroless.
`"pie"` produces a position-independent executable, which on Linux always
needs `/lib/ld-linux-<arch>.so.1` at run time, cgo or not.

```python title="BUILD"
provider_state(provider = "go", variants = {
    "release": {"goos": "linux", "goarch": "arm64", "buildmode": "pie"},
})
```

On darwin/arm64 the linker makes every executable PIE regardless of this
setting — the knob only changes behavior on Linux. Only affects the linked
binary; libraries/archives are unaffected.

Select with `@v=NAME` on the address:

```bash
heph run //cmd/server:build@v=release
heph run //cmd/server:test@v=base
```

Resolution walks from the target's package up to its module root — closest
declaring ancestor wins; a `variants` map above the module root (a different
`go.mod`) doesn't apply. No matching `@v=` → error listing the variant names
available at that point in the tree.

`:build` on a `package main` target also accepts the plain address (no `@v=`
at all) as a shortcut: it forwards to whichever declared ancestor variant's
`goos`/`goarch` match the machine running the command, or fails to resolve if
none match. Library targets have no such shortcut — always give them `@v=NAME`.

`heph.go.build_addr` formats these addresses instead of hand-assembling them:

```python
heph.go.build_addr(pkg, variant = "")
# heph.go.build_addr("cmd/server", "release") -> "//cmd/server:build@v=release"
# heph.go.build_addr("cmd/server")            -> "//cmd/server:build"
# heph.go.build_addr("./worker", "release")   -> relative to the calling package, e.g. "//cmd/server/worker:build@v=release"
# heph.go.build_addr("../shared")             -> "//cmd/shared:build"
```

- `pkg` required; `variant` optional, defaults to `""` (plain address).
- `pkg` is a package path, or, starting with `./` or `../`, resolved relative
  to the calling BUILD file's package (same rules as relative addresses). A
  path that resolves outside the workspace is an error.
- All arguments are type-enforced: wrong type, missing required arg, or
  unknown keyword → hard error naming the function and the offending argument.
- Pure string formatting — resolves and builds nothing, and doesn't check that
  the variant is actually declared.
- `heph inspect functions` lists every provider-exposed BUILD function.

## Wiring inputs the provider can't infer

The provider reads hand-written `.go` and resolves imports. Three things it cannot
infer — generated code, embed-only assets, and runtime test files — are wired by
**labelling** the target that produces them.

| Label          | Attach to a target producing…                                           | Pulled into          |
|----------------|-------------------------------------------------------------------------|-----------------------|
| `go_src`       | Generated `.go` sources (and small embedded files cheap to produce).    | `:build`, `:build_test` |
| `go_embed_src` | Embed-only assets for `//go:embed` that should not block `query`/`list`. | `:build`, `:build_test` |
| `go_test_data` | Files a test reads at runtime (fixtures, goldens).                      | `:test`, `:xtest`   |

### `go_src` — generated source compiled into the package

Labelling a codegen target `go_src` causes its **entire output tree** to be
unpacked into the package directory before analysis. So `go list` resolves
`//go:embed` patterns against the generated files, and the build/tests compile
them as if committed. The unpacked tree includes sibling non-`.go` outputs (e.g.
`.wasm.br`) so embeds work.

```python title="api/BUILD"
target(
    name = "proto",
    driver = "bash",
    codegen = "copy",
    labels = ["go_src"],
    deps = {"src": glob("*.proto")},
    out = "*.pb.go",
    run = "protoc --go_out=. $SRC_SRC",
)
```

`//api:build` and `//api:test` now include `api.pb.go` with no `deps` entry. Pair
with `codegen = "copy"` so files also land in the tree for editors/`gofmt`;
`heph tool codegen gitignore` keeps them untracked.

### `go_embed_src` — embed assets excluded from package analysis

Label a target `go_embed_src` when it produces files referenced by `//go:embed`
that are expensive to build and should not run during `query`, `list`, or IDE
metadata operations.

Unlike `go_src`, outputs from `go_embed_src` targets are **not** staged during
package analysis (`_golist`). `heph query`, `heph list`, and editor integrations
complete without triggering the asset build. The files are staged only when the
package actually compiles.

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

The package's `//go:embed dist/*` is satisfied at compile time, without a frontend
build running during `query` or metadata operations.

`go_embed_src` respects `go_codegen_root` — embed-src targets are searched by
package prefix when a root is set, the same as `go_src`.

**Rule of thumb:** cheap assets (a few static files) → `go_src` is fine; expensive
assets (compiled frontend bundle, large binary) → `go_embed_src`.

### `go_test_data` — fixtures staged for tests

Labelling a target `go_test_data` stages its outputs into the sandbox next to the
test binary when `:test`/`:xtest` runs — the test finds them at the expected
path without widening isolation, so it stays reproducible and cacheable.

```python title="parser/BUILD"
target(
    name = "fixtures",
    driver = "bash",
    labels = ["go_test_data"],
    deps = {"src": glob("schema/*.json")},
    out = "testdata/*.golden",
    run = "./gen-goldens.sh",
)
```

**Rule of thumb:** code the package *imports* → `go_src`; expensive embed-only assets → `go_embed_src`; files a test *reads* → `go_test_data`.

## `provider_state` — per-package configuration

`provider_state(provider="go", ...)` placed in a BUILD file configures the go
provider for that package. `go_codegen_root` and `go_codegen_deps` always extend
to descendant packages. `test` and `link` apply to the exact declaring package by
default; set `recursive = True` to extend them to descendants. When the same key
applies at multiple depths, the **deepest (closest) applicable declaration wins**.

`heph inspect states //pkg --inherited` prints every `provider_state`
declaration a package inherits, root first — check what a package actually
sees before chasing it through the BUILD tree by hand.

```python title="BUILD"
provider_state(
    provider = "go",
    go_codegen_root = True,
    go_codegen_deps = ["//tools/mockgen:mocks"],
    test = False,  # disable tests; or True / struct form — see below
)
```

### Recognized keys

| Key               | Type                   | Effect |
|-------------------|------------------------|--------|
| `go_codegen_root` | `bool`                 | When `True` on an ancestor, `go_src` and `go_embed_src` targets are searched across the whole subtree rooted here (matched by package prefix) instead of only the leaf package. Use when one generator feeds many descendant packages. The deepest ancestor with this flag whose package is a prefix of the target's package is chosen. Always applies to descendants, independent of `recursive`. |
| `go_codegen_deps` | `list[string]`         | Explicit codegen target addresses injected into every descendant package's analysis/build sandbox. For generators that aren't labelled `go_src`. Honored independently of `go_codegen_root` (a BUILD setting only this still injects them). The closest ancestor carrying it wins. Always applies to descendants, independent of `recursive`. |
| `go_embed_deps`   | `list[string]`         | Explicit embed-asset target addresses injected into every descendant package's compile step. The analog of `go_codegen_deps` for the `go_embed_src` lane — for targets producing embed-only assets not labelled `go_embed_src`. The closest ancestor carrying it wins. |
| `variants`        | `map[string, struct(...)]` | Declares named [build variants](#build-variants) that this package and its descendants select with `@v=NAME`, bounded to the enclosing Go module. |
| `test`            | `bool \| struct(...)` | `False` stops test-target generation for this package; `True` / unset runs them. The struct form configures `test`/`xtest` run targets — env vars, pre-run shell lines, and the exec runner. Package-scoped by default; add `recursive = True` to extend to descendants. See below. |
| `lint`            | `bool`                 | `False` drops this package's `lint-check`/`lint` targets; `True` / unset keeps them, within a module that opts into linting at all. `format`/`format-check` are unaffected. Package-scoped by default; add `recursive = True` to extend to descendants. See below. |
| `link`            | `struct(...)`          | Link settings for a `main` package's `build` (binary) target: `flags`, `deps`. Package-scoped by default; add `recursive = True` to extend to descendants. See below. |
| `recursive`       | `bool`                 | When `True`, extends this state's `test`, `lint`, and `link` config to all descendant packages. `go_codegen_root` and `go_codegen_deps` are unaffected — they always apply to descendants. |

### `test` — skipping and environment

**Bool form** (applies to the exact declaring package by default; add `recursive = True` to extend to descendants — the closest applicable declaration wins):

- `test = False` — disables test-target generation for this package (and descendants if `recursive = True`).
- `test = True` — (default) enables them. Overrides an ancestor's `test = False`.

**Struct form** (applies to the exact declaring package by default; add `recursive = True` to extend to descendants):

Configures the generated `test`/`xtest` run targets. A struct-form
state also re-enables tests even when an ancestor set `test = False`.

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
| `runner`           | `string` (target addr) | yes | Exec runner the test runs under, overriding the plugin's own `runner` option for this package's tests. See "Running under a runner" above. |

`env` and `runtime_env` values and `pre_run` lines may hold a
`${read://pkg:name}` reference; `pass_env`, `runtime_pass_env` and `runner`
refuse one.

### `lint` — skipping

Same scoping rules as `test`: applies to the exact declaring package by
default; add `recursive = True` to extend to descendants; the closest
applicable declaration wins.

- `lint = False` — drops `lint-check`/`lint` for this package (and descendants
  if `recursive = True`). Only meaningful within a module that already has a
  `.golangci.yml`/`.golangci.yaml` at its root — it can't turn linting on for
  a module that hasn't opted in.
- `lint = True` — (default) keeps them. Overrides an ancestor's `lint = False`.

```python title="BUILD"
provider_state(provider = "go", lint = False)                    # this package
provider_state(provider = "go", lint = False, recursive = True)  # + descendants
provider_state(provider = "go", lint = True)                     # re-enable in a subdirectory
```

Two things deliberately keep running when `lint = False`:

- **`format`/`format-check`.** A different tool with a different verdict —
  a package that opts out of linting still gets formatted.
- **The internal per-variant lint-analysis unit.** A dependent package that
  still lints consumes this package's facts for interprocedural analysis. It
  produces no user-visible diagnostics on its own and is never built unless a
  still-linted dependent pulls it in.

`test` and `lint` toggles are independent — disabling one says nothing about
the other.

### `link` — binary link configuration

The `link` struct configures the `build` (binary) target generated for a
`package main`. Package-scoped by default; add `recursive = True` to extend to
descendant packages.

When multiple applicable states carry `link`, their values accumulate
shallow-to-deep: a recursive ancestor's flags and deps are collected first,
then the package's own. `deps` accumulate per dep group (see "Naming dep
groups" below).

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
| `flags` | `list[string]`                                                  | yes    | Extra flags passed to `go tool link` after the variant's `ldflags`. One entry = one argument (see below). |
| `deps`  | `string \| list[string] \| map[string, string \| list[string]]` | yes    | Target addresses staged into the link sandbox as hashed inputs. |

Unknown keys in the `link` map are rejected with a clear error naming the unrecognized field.

**Link flags are argv, not shell.** Each entry is exactly one argument, passed
as written: nothing splits it on spaces, and `$VAR`, `$(…)` and backticks reach
the linker literally. Write `["-X", "main.v=1"]`, never `["-X main.v=1"]` (the
linker rejects that; a `flag provided but not defined` failure hints at it). To
stamp another target's output:

- `"main.version=${read://pkg:name}"` — hashed: a new value relinks.
- `"main.version=${runtime_read://pkg:name}"` — read at link time, not hashed:
  a new value alone is a cache hit, and the cached binary keeps its old stamp.

`link.deps` takes addresses only: a reference there is refused.

`link.runtime_deps` is refused, with an error showing the rewrite
`flags = ["-X", "main.version=${runtime_read://pkg:version}"]`. An old
`$(cat …)` stamp now stamps that text literally — migrate it to `${read://…}`
or `${runtime_read://…}`.

**Naming dep groups:** a bare string or a list lands in the default group,
staged in the sandbox under the `link_deps` key. Pass a map instead to split
`deps` into named groups — each key is used **verbatim** as the sandbox key its
addresses are staged under, and a map value can itself be a bare string (single
address) or a list:

```python title="BUILD"
provider_state(
    provider = "go",
    link = {
        "deps": {
            "assets": ["//embed:assets"],
            "icons":  "//embed:icons",   # bare string == single-address group
        },
    },
)
```

The same group name declared on a recursive ancestor and on the package itself
merges shallow-to-deep; different group names stay separate. Group names the
plugin uses on every link are reserved: `gosdk`, `testmain`, `link_deps`, and
anything starting with `lib_` are refused with an error asking for a rename.

### How source/embed resolution actually composes

**Analysis source set** (staged into `_golist` so `go list` sees them):

1. A filesystem glob of all non-`.go` files in the package (checked-in assets).
2. A `label=go_src` query — scoped to the leaf **package**, or the **package
   prefix** of the chosen `go_codegen_root` — whose full output tree is unpacked.
3. The `go_codegen_deps` from the closest ancestor BUILD state.

**Compile embed source set** (staged only at compile time, never in `_golist`):

4. A `label=go_embed_src` query — same scoping rules as step 2.
5. The `go_embed_deps` from the closest ancestor BUILD state.

Items 4 and 5 are deliberately excluded from `_golist`, so `query`/`list`/IDE
metadata never trigger expensive asset builds. They only run when `go.compile`
actually needs the bytes to satisfy `//go:embed` patterns.

## Troubleshooting

| Symptom | Likely cause | Fix |
|---------|--------------|-----|
| `heph query all <pkg>` shows no `:build`/`:test` | go plugin not registered, or pkg under a `skip` glob | Add the plugin entry; check `options.skip`. |
| Provider errors: `` `gotool` is required `` | `gotool` option missing | Add `gotool: "<version>"` or `gotool: "host"` to `options`. |
| Build fails: undefined symbol from generated code | generator not labelled `go_src`, or it's in another package without `go_codegen_root` | Label it `go_src`; if cross-package, add `go_codegen_root=True` at the covering root. |
| `//go:embed` finds nothing | embedded asset not produced/labelled | Label the producing target `go_src` (cheap assets) or `go_embed_src` (expensive assets). |
| `query`/`list`/IDE is slow because of an embed asset build | embed asset is labelled `go_src` — it runs during analysis | Relabel it `go_embed_src`; the build will only run at actual compile time. |
| Test panics: open testdata/...: no such file | fixture not staged into the sandbox | Label the producing target `go_test_data`. |
| Private module fetch fails | `GOPRIVATE` unset, or `git`/credentials unavailable to heph | Set `GOPRIVATE`; make sure `git`, `ssh` and credentials work (`go list <pkg>` in the same shell). Not cached, so retry after fixing. |
| Wrong/old third-party version compiled | `go.mod` version drift vs the generated `@version` address | Reconcile `go.mod`; the address (and thus cache key) follows the pinned version. |
| Toolchain error: tool output is not one file | `gotool` target outputs the SDK as one directory | Output `go/bin/go`; declare the rest of the GOROOT as `support_files`. |
| Probe fails on a `GOVERSION` mismatch | Go changed inside a runner without moving its fingerprint | Change the runner's fingerprint. |
| `GOFLAGS` / `go env -w` setting ignored | heph runs Go with `GOENV=off` and no `GOFLAGS` | Use variant `tags`; module-source vars still apply. |
| Non-reproducible builds across machines | using `gotool = "host"` | Switch to a pinned version: `gotool: "1.27.0"` and add `checksums`. |
| SDK checksum mismatch | `checksums` entry doesn't match the tarball | Look up the correct SHA-256 at https://go.dev/dl/?mode=json. |
| `test = False` unexpectedly not disabling descendants | missing `recursive = True` | Add `recursive = True` to the `provider_state` to extend to descendants. |
| Unsure which `provider_state` a package actually sees | multiple ancestors declare the same key | Run `heph inspect states //pkg --inherited` to see the whole chain, root first. |
| A named `link` dep group ends up merged with the plugin's own deps | named group reused an internal group name (`link_deps`, `lib_*`, `gosdk`, …) | Rename the group — named groups are staged verbatim, not namespaced. |
| `heph query all <pkg>` shows no `lint-check`/`lint`/`format-check`/`format` | no `.golangci.yml`/`.golangci.yaml` at the package's module root, or `provider_state(lint = False)` applies | Add a golangci config to opt the module in; check `provider_state` (`lint = False` only drops `lint-check`/`lint`, not `format`/`format-check`). |
| `lint`/`format` targets fail to resolve; error mentions `govet` | the `govet` option addr can't be built, or names a `//@heph/go/govet/…` target, which no longer exists | Point `govet` at a working target address, or clear an incorrect override so the one that ships with the plugin is used. |
| Suppressed finding still reports | `//nolint` names `gosimple`/`stylecheck`, or isn't at the start of the comment | For any SA/S/ST/QF finding, use `//nolint:staticcheck`; the directive must start the comment. |
| Lint targets fail with "looks like a golangci-lint v1 config" | `.golangci.yml` uses v1 keys or the `gosimple`/`stylecheck` names | Convert with `golangci-lint migrate`. |
| `lint-check` newly reports staticcheck or `inline` findings | `default: standard` runs govet + staticcheck; govet's `inline` is on by default | `default: none` + `enable: [govet]`; or `linters.settings.govet.disable: [inline]`. |
| Every Go target rebuilds/fails to link after setting `runner` | only some Go targets moved into the environment (e.g. a hand-written `go_*` target has its own `runner = "local"`) | The `runner` option applies workspace-wide by default; drop a stray per-target override, or make it deliberate. |

## Verification commands

```bash
heph query all //pkg                 # what the provider generated
heph inspect deps //pkg:build        # are go_src / std / thirdparty edges present?
heph inspect hashin //pkg:build      # what makes up the cache key
heph inspect states //pkg --inherited # provider_state declarations this package inherits
heph run //pkg:build                 # compile
heph run //pkg:test                  # in-package tests
heph run //pkg:xtest                 # external tests
heph run //gen:target --shell        # (bash codegen) inspect the sandbox
```
