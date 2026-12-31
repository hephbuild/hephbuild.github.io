---
title: "Package and publish"
description: Pack a plugin into files you can host anywhere, and install it by URL and checksum.
---

# Package and publish

Packing turns a plugin's development manifest into a release: one archive per
asset, a manifest that pins each one by checksum, and the manifest's own
checksum. It works the same for every kind of plugin.

## Pack

```console
$ heph tool plugin pack tools/heph/acme --version 0.2.0
tools/heph/acme/dist/plugin-acme-src.tar.zst
tools/heph/acme/dist/plugin-acme.json
tools/heph/acme/dist/plugin-acme.json.sha256
upload these together with the manifest
```

Run it in a heph workspace: any directory with a `.hephconfig` in it or above it.

| Flag | Effect |
| --- | --- |
| `--out <dir>` | Where the files go. Default: `dist/` beside the manifest. |
| `--version <version>` | The version to publish, instead of the manifest's. |
| `--base-url <url>` | Write absolute asset URLs, for assets that you host apart from the manifest. |
| `--json` | Print the result as JSON, for a release script. |

Add `dist/` to `.gitignore`.

An asset with a `url`, such as another project's binary, is not copied: the
published manifest keeps its URL and checksum.

### Native libraries

`pack` needs the library of every platform that the manifest lists, and fails if
one is missing. Build each on its own platform, collect them, and point the
manifest at the release builds:

```json title="plugin.json"
"lib": [
  { "os": "darwin", "arch": "arm64", "local": "build/libhello_darwin_arm64.dylib" },
  { "os": "linux", "arch": "amd64", "local": "build/libhello_linux_amd64.so" },
  { "os": "linux", "arch": "arm64", "local": "build/libhello_linux_arm64.so" }
]
```

Run `pack` on one of those platforms. It opens the library to record which
heph versions the plugin works with.

## Try the release

Before you upload it, point a workspace at the packed manifest:

```yaml title=".hephconfig"
plugins:
  - builtin: buildfile
  - path: tools/heph/acme/dist/plugin-acme.json
```

## Upload

Put all the files in one directory of any web server, or in one GitHub release:

```bash title="terminal"
gh release create v0.2.0 tools/heph/acme/dist/*
```

The manifest finds its assets beside it, so you can mirror the directory
without changing a file. File names start with `plugin-<name>`, so one release can hold
several plugins.

heph doesn't use your GitHub or other logins to download a plugin, so every
machine that builds must be able to reach the URLs without one.

## Install

```bash title="terminal"
heph tool plugin add https://github.com/acme/heph-plugins/releases/download/v0.2.0/plugin-acme.json
```

This checks the plugin against your heph and adds it to `.hephconfig`, pinned
by checksum:

```yaml title=".hephconfig"
plugins:
  - builtin: buildfile
  - url: https://github.com/acme/heph-plugins/releases/download/v0.2.0/plugin-acme.json
    checksum: sha256:983ba9b9ba271d20e0fa850f5a18ff3833dd9d320de819ccfe6c2314abdcc7c9
```

The checksum covers the manifest, which in turn covers every asset. To upgrade, remove the
entry and add the new URL.

`heph tool plugin list` shows each plugin that is loaded, its version and what
it provides.
