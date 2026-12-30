---
title: "Starlark plugins"
description: Authoring a plugin whose functions declare targets, with no build step.
---

# Starlark plugins

A Starlark plugin gives BUILD files functions, called as
`heph.<plugin>.<function>()`. Use it to offer one supported way to build, test
or deploy something.

This page builds a plugin named `acme`, with a function that renders a page and
adds a test for it.

## Lay out the files

```
tools/heph/acme/
  plugin.json
  src/functions.star
  src/lib/checks.star
  src/scripts/render.sh
```

## Write the manifest

```json title="tools/heph/acme/plugin.json"
{
  "manifest": 1,
  "name": "acme",
  "version": "0.1.0",
  "description": "Paved road for Acme services",
  "host": { "name": "buildfile.starlark", "requires": 1 },
  "entries": { "functions": "src/functions.star" },
  "assets": { "src": [{ "local": "src" }] }
}
```

| Key | Meaning |
| --- | --- |
| `manifest` | The manifest format. Always `1`. |
| `name` | The name in `heph.<name>`: lowercase letters, digits and `_`. |
| `host` | `buildfile.starlark` runs Starlark plugins. `requires` is its API level, `1`. |
| `entries.functions` | The module whose functions BUILD files can call. |
| `assets` | The files you ship. `local` uses the directory in place, so edits are live. |

## Write a function

```python title="tools/heph/acme/src/functions.star"
load("./lib/checks.star", "word_check")

def page(name: str, src: str, title: str = "Acme") -> str:
    """Renders a page and checks it. Returns the page's address.

    Args:
        name: The target's name.
        src: The page's text, a file of the calling package.
        title: The page's title.
    """
    built = target(
        name = name,
        driver = "bash",
        deps = file(src),
        tools = [heph.plugin.file("src/scripts/render.sh")],
        env = {"TITLE": title},
        run = "render.sh $SRC > $OUT",
        out = name + ".html",
    )
    word_check(name = name + "_test", page = built)
    return built
```

```python title="tools/heph/acme/src/lib/checks.star"
def word_check(name: str, page: str) -> str:
    return target(
        name = name,
        driver = "bash",
        deps = page,
        run = "grep -q '<h1>' $SRC",
        labels = ["test"],
    )
```

```bash title="tools/heph/acme/src/scripts/render.sh"
#!/usr/bin/env bash
set -euo pipefail
echo "<h1>$TITLE</h1>"
cat "$1"
```

Make the script executable with `chmod +x`.

- **Public functions are exported.** Every top-level `def` in the
  `entries.functions` module is callable from BUILD files. Start a helper's name with `_`,
  or move it to another module, to keep it private.
- **Annotations are the signature** and the docstring is the documentation.
  Editors and `heph inspect functions` show both.
- **Targets land in the caller's package.** `target()`, `file()` and `glob()`
  work as if they were written in the calling BUILD file.
- **Return the address**, so that callers can depend on it.

## Use it

```yaml title=".hephconfig"
plugins:
  - builtin: buildfile
  - builtin: bash
  - path: tools/heph/acme/plugin.json
```

```python title="web/BUILD"
heph.acme.page(name = "home", src = "home.txt")
```

With `Welcome.` in `web/home.txt`:

```console
$ heph run //web:home --cat-out
<h1>Acme</h1>
Welcome.
$ heph run test //...
```

The second command runs `//web:home_test`.

## Ship files with the plugin

`heph.plugin.file("<asset>/<path>")` returns the address of a file that the
plugin ships. Pass it in `tools` to run it, or in `deps` to read it.

You can also ship a binary from another project. Give it one variant per
platform, each pinned by checksum. Each machine downloads its own, the first
time a target needs it:

```json title="plugin.json"
"assets": {
  "src": [{ "local": "src" }],
  "jq": [
    {
      "os": "darwin",
      "arch": "arm64",
      "url": "https://github.com/jqlang/jq/releases/download/jq-1.8.2/jq-macos-arm64",
      "checksum": "sha256:2d75340ba57a4b4b4c8708a21c2dc8e958a48aaa8bba13b27f77f6e4c0eca07e",
      "executable": true
    },
    {
      "os": "linux",
      "arch": "amd64",
      "url": "https://github.com/jqlang/jq/releases/download/jq-1.8.2/jq-linux-amd64",
      "checksum": "sha256:b1c22172dd303f3be49e935aa56aa48a8b7a46e0bc838b4997d3bb451495870f",
      "executable": true
    }
  ]
}
```

This asset is a single file, so its address is `heph.plugin.file("jq")`.

:::tip
A file in a directory asset is hashed with the whole directory: a release that
changes one file rebuilds every target that uses any of them. Ship a
file that many targets use as an asset of its own.
:::

## Limits

- A Starlark plugin provides functions only. For a driver or a provider, write a
  [native plugin](./native.md).
- `load()` stays inside the plugin: `./` and `../` are relative to the module,
  and `//` is the plugin's root. It can't load a file from the workspace.
- Call `target()`, `file()`, `glob()` and `heph.core.*` inside a `def`, not at the top level.
- `heph.core.num_cpu` and `heph.core.resource` don't exist in a plugin. They
  would give each machine different cache keys.
- A Starlark plugin can't call another Starlark plugin.

## Check it

```console
$ heph tool plugin check tools/heph/acme
plugin acme 0.1.0 (/home/me/repo/tools/heph/acme/plugin.json)
  Paved road for Acme services
  code  src  local (live)
  runs on  buildfile.starlark  requires 1
loads, and every module evaluates
```

`heph inspect functions` lists the function with its signature, and
`heph validate` also reports a plugin that is broken.

Next: [keep it in your repo](./in-repo.md) or [publish it](./publish.md).
