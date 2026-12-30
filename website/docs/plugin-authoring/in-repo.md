---
title: "Plugins in your repo"
description: Keep a plugin beside the code that uses it, loaded from the checkout each time heph starts.
---

# Plugins in your repo

Commit a plugin to your repo and name its manifest with `path:`. heph loads it
from the checkout each time it starts: there is nothing to install, publish or pin.

## Add the plugin

```
.hephconfig
tools/heph/acme/
  plugin.json
  src/functions.star
web/BUILD
```

```yaml title=".hephconfig"
plugins:
  - builtin: buildfile
  - builtin: bash
  - path: tools/heph/acme/plugin.json
```

The path is relative to the workspace root. heph doesn't search the repo for
plugins, so each one needs its entry.

In the manifest, name the plugin's files with `local`, relative to the manifest:

```json title="tools/heph/acme/plugin.json"
"assets": { "src": [{ "local": "src" }] }
```

[Starlark plugins](./starlark.md) has the whole plugin.

## What you get

- **Everyone has it.** A fresh clone or a CI job has the plugin as soon as heph
  starts.
- **It changes with the code.** One commit can change a function and every BUILD
  file that calls it, and each branch uses its own version.
- **Edits are live.** The next command uses the edited files, and the targets
  that an edit affects run again.

Check a change before you push it:

```bash title="terminal"
heph tool plugin check acme
heph validate
```

## Native plugins in your repo

A Starlark plugin works straight from the checkout. A [native](./native.md) one
needs its library, and that has two consequences.

**Build the library before heph starts.** heph loads its plugins before it runs
any target. Until the library exists, commands in the workspace fail, so a target
there can't build it:

```
plugin "text" (manifest tools/heph/text/plugin.json): entries.hosts names lib, but local asset lib (tools/heph/text/target/debug/libtext.dylib) is missing, or not a regular file or a directory
```

Build it in your development shell's setup and in a CI step before heph:

```bash title="terminal"
cargo build --manifest-path tools/heph/text/Cargo.toml
heph run test //...
```

**heph stops writing to the remote cache** when a plugin with a `local` asset
provides drivers or runners. The code of that library is in no cache key, so its
results could be wrong for others. heph still reads from the remote cache. If your
driver's hash covers its own changes, you can keep the writes:

```yaml title=".hephconfig"
plugins:
  - path: tools/heph/proto/plugin.json
    remote_cache_writes: true
```

To avoid both, [publish the plugin](./publish.md) and use it by `url:`. The source can
stay in the same repo.

The same applies to a [host](./hosts.md) in your repo. A guest needs no build if
its files are used as they are.

## When to move it out

[Publish the plugin](./publish.md) when a second repo needs it, or when repos
should upgrade at their own pace.
