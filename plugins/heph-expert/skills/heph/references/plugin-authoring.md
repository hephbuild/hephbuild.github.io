# Writing a heph plugin

Distilled from <https://hephbuild.github.io/docs/plugin-authoring>. Needs a heph
that has `heph tool plugin`.

## Choose

| Need | Use |
|---|---|
| Same targets in a few packages | a `def` in a `.star` file + `load()`, no plugin |
| One paved road, with its scripts/binaries, no `load()`, or shared between repos | Starlark plugin (host `buildfile.starlark`): functions only, no build step |
| Heavy work in the plugin itself (scan a tree), or a driver/provider/runner/cache backend | Native plugin (host `core.native`): Rust cdylib, one library per platform |
| A language/format some installed plugin already hosts | Guest on `<plugin>.<host>`; that plugin must be installed, and sees the guest's options and credentials |
| Let others write plugins in a new language/format | Native plugin with `entries.hosts` (an `Adapter`: `info`, `check_requires`, `start`) |

Start with Starlark. Work happens in the targets, so a faster plugin language
doesn't speed them up. Hooks can't be written outside heph's own repo yet.

## Starlark plugin

```json title="tools/heph/acme/plugin.json"
{
  "manifest": 1,
  "name": "acme",
  "version": "0.1.0",
  "host": { "name": "buildfile.starlark", "requires": 1 },
  "entries": { "functions": "src/functions.star" },
  "assets": { "src": [{ "local": "src" }] }
}
```

- Public top-level `def`s of the `functions` module become
  `heph.acme.<fn>(...)`. `_name` is private. Annotations are the signature.
- `target()`, `file()`, `glob()`, `heph.core.*` only inside a `def`; they act in
  the calling package.
- `heph.plugin.file("<asset>/<path>")` (or `"<asset>"` for a file asset) is the
  address of a shipped file, for `tools`/`deps`.
- `load()` stays inside the plugin. No `heph.core.num_cpu`/`resource`.
- A third-party binary: an asset with one `{os, arch, url, checksum, executable}`
  per platform.

## In the repo

```yaml title=".hephconfig"
plugins:
  - builtin: buildfile
  - path: tools/heph/acme/plugin.json
```

Loaded from the checkout at each start; edits are live. No auto-discovery: the
entry is required. Native: build the library **before** heph starts (a target in
the same workspace can't, since plugins load first), and remote-cache writes are
off while a plugin with drivers/runners has a `local` asset, unless its entry
sets `remote_cache_writes: true`.

## Native

**Proof of concept:** heph is in alpha and the native plugin interface is not
frozen yet. A new release can require updating and rebuilding the plugin.

`plugin-sdk` is a path dependency into a heph checkout where
`devenv shell -- gen` ran. The SDK and its crates will be published closer to a
frozen release. Export `plugin_sdk::export!(PluginDef::new(build))`.
`entries` lists exactly the kinds the library provides; omit `host.requires` in
the development manifest. Plugin code is in no cache key: put all that changes
an output into the target's hash.

## Package

```
heph tool plugin check <name|dir>              # load it, evaluate its modules
heph tool plugin pack <dir> [--version V]      # writes dist/: assets, manifest, .sha256
heph tool plugin add <manifest-url>            # pins url + checksum in .hephconfig
heph tool plugin list
```

Upload all of `dist/` together. Native: `pack` needs every listed platform's
library. Add a host's plugin before its guests.
