# heph plugins, drivers, providers & addresses

Almost everything heph does comes from **plugins**. A plugin is either a
**driver** (a named executor a target references via `driver = "..."`) or a
**provider** (it discovers/generates targets and registers no driver of its
own). Sources under `https://hephbuild.github.io/docs/plugins/` and
`.../reference/addresses.md`.

## Contents
- [Drivers](#drivers)
- [Language plugins](#language-plugins)
- [Providers](#providers)
- [Runners](#runners)
- [Addresses & the `@heph/*` packages](#addresses--the-heph-packages)
- [Per-plugin detail](#per-plugin-detail)

---

## Drivers

| Plugin | Driver(s) | Purpose | Registration |
|---|---|---|---|
| Archive | `archive.extract`, `archive.create` | Unpack a `tar`/`tar.gz`/`tar.xz`/`tar.zst`/`zip`/bare `gz` file into a directory; pack deps' outputs into a reproducible archive. No host `tar`/`unzip` needed. | Built-in, always on. |
| Exec | `exec`, `bash` | Run shell commands in sandboxed builds; interactive `--shell` debugging. | Built-in; list under `plugins:` as `builtin: exec` (or `bash`). |
| Filesystem | `fs` | Reference workspace files/globs as inputs. | Built-in, always on. |
| Group | `group` | Bundle targets transparently (pass-through). Collects deps only. | Built-in, always on. |
| Relocate | `relocate` | Give one dep's files new paths or leave some out, without copying; `heph.relocate.files(...)` for many deps. | Built-in, always on. |
| Hostbin | `hostbin` | Wrap a host `PATH` binary as a target. | Built-in, always on. |
| Nix | `nix` | Build reproducible tool environments via Nix flakes. | Opt-in per target, with `driver = "nix"`. Needs `nix` on PATH with flakes. |
| Textfile | `textfile` | Generate text files, optionally executable. | Built-in. |

## Language plugins

| Plugin | Driver(s) | Purpose |
|---|---|---|
| Go | `go.golist`, `go_embed`, `go.testmain` | Go support: libraries, binaries, tests. Drivers are internal — you don't call them directly. **Setup/usage is owned by the dedicated `heph-go` plugin.** |

## Providers

| Plugin | Purpose | Registration |
|---|---|---|
| Buildfile | Scan the workspace for Starlark BUILD files and parse `target()` definitions. | Built-in; register under `plugins:` as `builtin: buildfile`. |
| Query | Select targets dynamically by label/package/prefix/output, returning a group. | Built-in, always on. |
| Go | Analyze Go packages and generate build/test targets (also registers the `go_*` drivers). | External plugin — not compiled in. Load via `plugins: - path:` or `- url:` pointing at `heph-go-plugin.json`. For Go work, defer to the `heph-go` plugin. |

## Runners

A **runner** is a target that describes an environment — a devenv shell, a
running container — so another target can run inside it instead of on the
bare host. The exec drivers (`exec`/`bash`) take a `runner` field/option (see
`authoring.md` → *Exec driver fields*); the `go` provider has its own
`runner` option (owned by the `heph-go` plugin).

| Plugin | Driver | Describes | Registration |
|---|---|---|---|
| Devenv | `devenv.runner` | A [devenv](https://devenv.sh) shell. | External plugin. Load via `plugins: - path:` or `- url:` pointing at `heph-devenv-plugin.json`. |
| OCI | `oci.runner` | A running container, held open for the build. | Part of the `oci` plugin's manifest (`heph-oci-plugin.json`). |

Full contract (the `runner.json` shape, environment composition, writing your
own): `concepts.md` → *Runners*, or
<https://hephbuild.github.io/docs/concepts/runners>.

## Addresses & the `@heph/*` packages

```
//lib/auth:lib
  └──┬──┘ └┬┘
  package  name        # package = workspace-relative dir after //; root = //:name
```

- **Address args:** `//pkg:t@k=v,k2="a|b"` (double-quote a value holding `,`,
  `|` or a space). A target takes only its declared `params` and its provider's
  own args (go's `v`, fs's `f`/`p`/`e`, …); anything else is refused at `get`.
- **`http_fetch` url:** the old `{goos}` placeholders are gone; declare
  `params = {"goos": heph.core.param()}` and write `${param:goos}` in `url`.
- **Output-group selector:** append `|group` to depend on one published group,
  e.g. `//app:compile|bin`. Without a selector you get the default group.
- **Built-in `@heph/*` packages** are resolved on demand — you reference them,
  you don't define them. You rarely type the `fs` ones by hand; `file()` /
  `glob()` generate them, and the `query`/`go` ones are produced for you.

| Address | Owned by | Purpose |
|---|---|---|
| `//@heph/bin:<tool>` | Hostbin | Wrap a binary already on the host `PATH`. |
| `//@heph/fs:file@f=<path>` | Filesystem | Reference a single workspace file. |
| `//@heph/fs:glob@p=<pattern>@e=<excludes>` | Filesystem | Reference files by glob. |
| `//@heph/query:<name>@<matchers>` | Query | Group targets selected by label/package/prefix. |
| `//@heph/go/std/<pkg>` | Go | A Go standard-library package. |
| `//@heph/go/thirdparty/<module>@<version>` | Go | A pinned third-party Go module. |
| `//@heph/introspect:outputs` | engine | A target's own declared outputs (in-place codegen). |

## Per-plugin detail

### Exec (`exec` / `bash`)
Full field list, dependency kinds, output groups and sandbox env vars are in
`authoring.md`. A target's `PATH` is its `tools`, any `PATH` it declares, and
heph's builtin utilities (`cp`, `sed`, `install`, … — `coreutils: false` opts
out); host directories are not on it, so an undeclared host binary fails with
`command not found`. The `path` option (empty by default) names host
directories back. `runner` option sets a workspace-wide default
[runner](#runners) for every target using this driver. `timeout = "10m"` (a
duration string or whole seconds, above zero) fails the target once its
process runs longer than that (only the spawned process is timed, a runner's
wrapper included; not staging inputs, preparing the runner or collecting
outputs): process group `SIGINT` then `SIGKILL`, nothing cached, never part of
the cache key. Per target only; `--shell` is never timed.

### Nix (`nix`)
Builds a reproducible environment from a `nixpkgs` flake URL and exposes
selected `programs` as tool binaries; consume via another target's `tools`.

```python title="BUILD"
nix_tools = target(
    name = "nix_tools",
    driver = "nix",
    nixpkgs = "github:NixOS/nixpkgs/b6018f87da91d19d0ab4cf979885689b469cdd41",
    packages = ["pkgs.ripgrep"],
    programs = ["rg"],
)
target(name = "check", driver = "bash", tools = nix_tools, run = ["rg --version"])
```
Pin `nixpkgs` to a full 40-digit commit (`github:<owner>/<repo>/<commit>`, or
`git+https://…?rev=<commit>` / `git+ssh://…?rev=<commit>`). Outputs never go to
the remote cache (wrappers reference host-local `/nix/store` paths;
`"remote": True` is refused), but a pinned target defaults to
`cache.key_on = "inputs"`, so a machine whose dependents are remote hits never
runs nix. Unpinned (branch, tag, short commit, registry name, or a `packages`
entry using `builtins`/`fetchTarball`/…): nix runs on every machine that needs a
dependent, `"key_on": "inputs"` is refused, and `heph log <addr>` says what to
change. Keep nix installed everywhere, CI included.
Other options: `system` (override host detection),
`allow_import_from_derivation` (default `True`), `cache` (`key_on`, `history`),
`resources`. Requires `nix-command` + `flakes`.

### Go (provider)
The `go` provider analyzes Go packages and generates `:build`/`:test` targets;
imports resolve through the `@heph/go/std/*` and
`@heph/go/thirdparty/<module>@<version>` address families (see the table above).
You don't write `target()` for Go code. The Go plugin is external — not compiled
into the heph binary. Load it via a single `plugins: - path:` or `- url:` entry
that covers the provider and all three drivers.

> Setting up Go — enabling the plugin, picking `gotool`, skipping dirs, and
> wiring generated code (`go_src`, `go_codegen_root`, `go_codegen_deps`) and
> fixtures (`go_test_data`) — is owned by the dedicated **`heph-go`** plugin
> (skill `heph-go`, agent `heph-go-expert`, commands `/heph-go:*`). Use it for
> any Go-specific work rather than the detail here.

### Buildfile (provider)
Scans for BUILD files (default name `BUILD`; customize via `patterns`). `skip`
excludes directories from the walk (vendored code, generated trees, etc.).
`defaultDriver` sets a fallback driver for targets that omit `driver` — useful
when most targets in the workspace share the same driver. An explicit `driver`
in `target()` always takes precedence. Authoring details in `authoring.md`.

Every package with a BUILD file gets three targets: `build-lint-check` (static
typecheck of `def` bodies only — top-level code is checked at evaluation;
labels `build-lint-check`, `lint-check`), `build-format-check` (labels
`build-format-check`, `format-check`) and `build-format` (rewrites files in
place; labels `build-format`, `format`, `fix` — so `label(fix)` reformats
BUILD files). Select them by label; never advise running `//...`. CI:
`heph validate && heph run -e 'label(lint-check) || label(format-check)'`.
`requireTypeAnnotations: true` requires a type on every `def` parameter
(return types and scalar-literal-default parameters are inferred; a `[]`/`{}`/`()`
default still needs an annotation with no `Any`, e.g. `srcs: list[str] = []`).
`heph.types.<Alias>` (`Deps`, `Env`, `Labels`, `PassEnv`, `RuntimePassEnv`,
`Tools` — each includes `None` — and `Number` = `int | float`) types wrapper
parameters that forward to `target()`. `heph.types.<driver>.Kwargs` (e.g.
`heph.types.bash.Kwargs`, `heph.types.oci.image.Kwargs`; registered drivers
only) types a wrapper's `**kwargs` per key: `target()`'s fields minus `driver`
plus the driver's fields, closed (unknown key = type error), every key optional
and `None`-accepting; checked by lint and at evaluation. Starlark's `typing`
namespace is a global in every BUILD file (`typing.Callable`, `typing.Any`,
`typing.Iterable`, `typing.Never`): `fn: typing.Callable[[str], bool]` types a
function parameter — lint checks the passed function's signature, evaluation
only that it is a function; bare `typing.Callable` / `typing.Any` satisfy
`requireTypeAnnotations` and are not checked further. `heph.types.Callable` /
`heph.types.Any` fail pointing at `typing.<name>`. A file is checked only by the package whose directory
holds it — name shared helpers `*.BUILD`. A user target with a check's name
shadows it; `heph validate` fails on that. Full page:
<https://hephbuild.github.io/docs/guides/checking-build-files>.

### Query (provider)
Address the `@heph/query` package with matcher args; combining matchers is AND
logic. Returns a `group` target.
```
//@heph/query:lint-targets@label=lint
//@heph/query:tools@package=src/tools
//@heph/query:cmd@package_prefix=cmd,exclude_provider=go
//@heph/query:fast-tests@package_prefix=tests,label=fast
```
A match that depends back on the target holding the query is left out when heph
meets the cycle resolving the query, with a warning: ``query `…` skips //x:y,
which would create a dependency cycle``. Break the cycle if the target is
needed, else exclude it (`… && !//x:y`) to silence the warning.

### Archive (`archive.extract` / `archive.create`)
- **`archive.extract`:** `src` = a target with exactly one output file (the
  archive). `format` (`tar`, `tar.gz`, `tar.xz`, `tar.zst`, `zip`, `gz`) is
  inferred from the file suffix (longest wins: `x.tar.gz` → `tar.gz`, `x.gz` →
  `gz`; `.tgz`/`.txz`/`.tzst` too), else its magic bytes. `strip_components`
  (default 0; refused with `gz`), `include` (glob string/list, `relocate`
  syntax, matched against the path after `strip_components`, e.g. `bin/tool`;
  only matching files/links extracted; each pattern must match something or
  the run fails listing the paths; a kept symlink/hard link whose target is
  left out is an error; `"/x"`, `"./x"`, `"bin/"`, `"a//b"` refused at parse),
  `executable` (`True` = every regular file `0755`; or glob patterns for some
  files only; only ever adds the bit), `out` (directory, default the target
  name), `max_bytes` (default 4 GiB of decoded bytes; tar entries left out are
  still decoded and count), `max_entries` (default 1,000,000). Patterns are
  case-sensitive, `*` matches dotfiles, `[!x]` negates, names compared byte
  for byte (no NFC/NFD normalization). Archives are untrusted: absolute/`..`
  paths, symlinks escaping the output, devices/fifos and duplicate paths are
  refused; modes normalized to `0755`/`0644`; xz decoder memory capped at
  256 MiB.
- **Bare `gz`** (one gzipped file, not a tar, e.g. a released binary):
  unpacks to one file in `out` named after the archive minus `.gz`; gzip
  records no mode, so use `executable = True`. Inferred `.gz` whose content is
  a tar unpacks as `tar.gz`. Trailing garbage after the last member is an
  error.
- **One binary as a tool:** `archive.extract` with `include = "bin/tool"`
  (plus `executable = True` if the archive has no modes) yields a one-file
  output usable directly in `tools`.
- **Support files:** `support_files` (glob string/list, `include` syntax)
  names extracted files that are not the output but are staged beside it for
  a tool user or dependent, never on `PATH`/`$SRC` (e.g. `include =
  "bin/protoc"`, `support_files = "include/**"`; reach them at
  `$HEPH_TOOLS_DIR/<pkg>/<out>/include` and pass the path explicitly). Needs
  `include`; widens what is extracted; a file matching both fails the run;
  both lists then limited to `*`, `?`, `**`, `[…]` (no `{a,b}`, no `\`);
  no symlink crossing output↔support; refused with a bare `gz`. Swapping
  `include`/`support_files` doesn't move a dependent's key — clean it.
- **`archive.create`:** `deps` (required) are packed; `format` from `out`'s
  suffix or explicit (a contradiction is refused; `tar.xz` and `gz` are
  read-only and refused); `out` defaults to
  `<name>.<format>`. Entry name = file's workspace-relative path, minus
  `strip_prefix` (whole components; a file not under it is an error), plus
  `prefix`. Output is byte-reproducible: sorted entries, owners cleared, modes
  normalized, mtime 0 (zip: 1980-01-01), `SOURCE_DATE_EPOCH` ignored.
- Both cache by default (`cache = False` / `{"remote": False}`); `resources`
  defaults to `{"cpu": 1}`. A `|group` dep contributes all its outputs to the
  key, and the group name is not in it.

### GitHub (`heph.gh.*`)
External plugin: load `heph-gh-plugin.json` under `plugins:`. Its functions go
in an `auth.credential` target.
- **Sources:** `heph.gh.app_token(app_id, private_key_env, owner,
  repositories=, permissions=, api_url=)` = a GitHub App installation token;
  `heph.gh.job_token()` = the Actions `GITHUB_TOKEN` (own repository only;
  the workflow must export it); `heph.gh.cli_token(tools, hostname=)` =
  `gh auth login`'s token. All take `when`, `present`, `hint`.
- **`app_token`:** `private_key_env` is the *name* of the variable holding the
  PEM key; the source applies only where it is set and non-empty (empty on fork
  PRs). `repositories` are names without the owner; `permissions` maps to
  `read`/`write`/`admin`. Leaving either out means everything the installation
  has; an empty one is refused. No `credentials` argument. Token lasts an hour
  and is renewed for `git`, but `GH_TOKEN` in a running target is not.
  Key and token are never saved in heph's credential store.
- **Presentations:** `heph.gh.netrc(hosts="api.github.com")` for
  `heph.gh.release_asset(credentials=[...])` and `http_fetch` (bare hosts, no
  scheme/port); `heph.gh.git(hosts)` for git over HTTPS;
  `heph.gh.present(hosts="github.com")` = `GH_TOKEN` + git.
- **Enterprise Server:** `api_url = "https://<host>/api/v3"` on `app_token`,
  `hostname` on `cli_token`, `heph.gh.netrc("<host>")`, and `server_url` on the
  release asset.
- **Actions reports:** `options: {hook: {enable: true}}` (off by default; set it
  in a `ci.hephconfig` profile) turns on the live PR comment, step summary and
  `::error::` annotations. The comment needs `GITHUB_TOKEN` exported and
  `pull-requests: write`.

### Group / Relocate / Filesystem / Hostbin / Textfile
- **Group:** bundle several targets as a single transparent, pass-through
  dependency. `deps` is its only option: a list, or a dict naming deps so
  `:g|lib` takes one name's. It cannot filter or move files: `include`/
  `exclude`/`strip_prefix`/`prefix`/`rename`/`resources` are parse errors
  (they moved to `relocate`). Matched by a pattern (`//...`) or a label, its
  members are cached or built, but a remote hit's output files are not
  downloaded; name the group (`heph run //p:g`) or pass `--list-out`/
  `--cat-out`/`--copy-out` to get them. Members with only `support_files` are
  always downloaded.
- **Relocate:** `driver = "relocate"` re-exports the files of one `dep` at
  other paths, zero-copy and uncached. Options, in order: `include`/`exclude`
  (globs), `rename` (string = new path of the one file left, not combinable
  with the prefixes; map = exact path → new path), `strip_prefix`, `prefix`.
  All paths are from the **workspace root** (`app/build/server`), never
  package-relative. An option that applies to nothing is an error (except an
  `exclude` starting with `**`), and so are a file outside `strip_prefix`, two
  different files on one path, and new paths differing only by case.
  `heph inspect outputs <addr>` shows paths before and after.
- **Relocate many deps:** `heph.relocate.files(name, deps, …)` takes the same
  options and returns the address. A `deps` dict makes one set per name
  (`:etc|lib`); `{package}` in a path option is each dep's package
  (`strip_prefix = "{package}/out"`, `prefix = "etc/{package}"`; refused for
  `glob()`/`file()` deps). `rename` works with one set only.
- **Relocate as a tool:** one whose result is exactly one file works in
  `tools`, run by its new name (e.g. `include =
  ["pkg/unpacked/bin/tool"]` on an `archive.extract` dep, or `rename =
  "newname"`). A `[filter]` on the tool reference also works:
  `tools = ["//pkg:unpacked[pkg/unpacked/bin/tool]"]`. The one-file check runs
  when the consumer runs, not at `heph query` / `heph validate`.
- **Filesystem:** the `fs` driver; surfaces workspace files/globs as inputs
  (the target side of `file()`/`glob()`).
- **Hostbin:** wraps host binaries as targets via generated wrapper scripts —
  referenced as `//@heph/bin:<tool>`.
- **Textfile:** the `textfile` driver; generate a text file from inline content,
  optionally marked executable.
