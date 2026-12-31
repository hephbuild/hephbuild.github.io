---
title: "Plugin hosts"
description: Run a plugin on another plugin's host, or provide a host so others can write plugins in a language or format you choose.
---

# Plugin hosts

A **host** runs plugins. heph has two: `buildfile.starlark` for
[Starlark](./starlark.md) and `core.native` for [libraries](./native.md). A
native plugin can provide more, for any other language or format. A plugin that
runs on one is its **guest**.

## Write a guest

Say the plugin `text` provides the host `text.lines`, which turns each line of a
file into a function. A guest is a manifest and that file:

```json title="greet/plugin.json"
{
  "manifest": 1,
  "name": "greet",
  "version": "0.3.0",
  "host": { "name": "text.lines", "requires": 1 },
  "entries": { "functions": "words" },
  "assets": { "words": [{ "local": "words" }] }
}
```

```text title="greet/words"
hello = Hello, world
```

Each host defines what `requires` means and which kinds it runs. Look in its
documentation, or run `heph tool plugin check <plugin>` on the plugin that
provides it.

When you publish a guest, add `"url"` to `host`, with the address of the host
plugin's manifest. heph shows it to a user who doesn't have the host.

## Install a guest

Install both plugins. Their order in `.hephconfig` doesn't matter:

```yaml title=".hephconfig"
plugins:
  - builtin: buildfile
  - path: greet/plugin.json
  - path: text/plugin.json
```

```python title="BUILD"
target(
    name = "hi",
    driver = "textfile",
    text = heph.greet.hello(),
    out = "hi.txt",
)
```

With `heph tool plugin add`, add the host's plugin first. A guest can't be
added without its host.

:::warning
A host sees everything its guests get: their options, files and credentials.
Install a host only if you trust it with all of them.
:::

## Provide a host

:::warning[Proof of concept]
A host is a native plugin, and [native plugins](./native.md) are a proof of
concept. heph is in alpha, and the plugin interface is not frozen yet: a new
release can change it, and you may have to update and rebuild your host.
:::

Provide a host when several plugins would share a language or a format that heph
doesn't read. For a single plugin, a native plugin is less work.

A host is an adapter in a [native plugin](./native.md). heph gives it a guest's
manifest and files, and it returns the guest's components. This is all of
`text`:

```rust title="text/src/lib.rs"
use plugin_sdk::function::{FnArgs, FnCallContext, FnOutcome, PluginFn, PluginFnDef};
use plugin_sdk::host::{Adapter, AdapterInfo, ComponentKind, Components, Guest, RequiresError};
use plugin_sdk::value::{FnSignature, ParamType, Value};
use plugin_sdk::{CreateCx, Plugin, PluginDef, anyhow, async_trait, serde_json};
use std::sync::Arc;

plugin_sdk::export!(PluginDef::new(build));

fn build(_: CreateCx) -> anyhow::Result<Plugin> {
    Ok(Plugin::new().adapter(Arc::new(Lines)))
}

/// A guest is lines of `name = text`. Each becomes a function that returns the text.
struct Lines;

impl Adapter for Lines {
    fn info(&self) -> AdapterInfo {
        AdapterInfo::new("lines", &[ComponentKind::Functions], "level 1")
    }

    fn check_requires(&self, _: &str, requires: &serde_json::Value) -> Result<(), RequiresError> {
        match requires.as_u64() {
            Some(1) => Ok(()),
            Some(level) => {
                let why = format!("requires level {level} of text.lines; this one has 1");
                Err(RequiresError::Unmet(why))
            }
            None => {
                let why = format!("host.requires is a number for text.lines, not {requires}");
                Err(RequiresError::Misshapen(why))
            }
        }
    }

    fn start(&self, guest: Guest) -> anyhow::Result<Components> {
        let path = guest.entry(ComponentKind::Functions)?;
        let mut made = Components::default();
        for line in guest.files.read_text(path)?.lines() {
            let Some((name, text)) = line.split_once(" = ") else {
                anyhow::bail!("{path}: no ` = ` in {line:?}");
            };
            let signature = FnSignature::returning(ParamType::String);
            let says = Arc::new(Says(text.to_owned()));
            made.functions.push(PluginFnDef::new(name, signature, says));
        }
        Ok(made)
    }
}

struct Says(String);

#[async_trait]
impl PluginFn for Says {
    async fn call(&self, _: &FnCallContext<'_>, _: FnArgs) -> anyhow::Result<FnOutcome> {
        Ok(Value::String(self.0.clone()).into())
    }
}
```

```json title="text/plugin.json"
{
  "manifest": 1,
  "name": "text",
  "version": "1.0.0",
  "host": { "name": "core.native" },
  "entries": { "hosts": "lib" },
  "assets": {
    "lib": [
      { "os": "darwin", "arch": "arm64", "local": "target/debug/libtext.dylib" },
      { "os": "linux", "arch": "amd64", "local": "target/debug/libtext.so" }
    ]
  }
}
```

Guests write the host's name as `<plugin>.<name in AdapterInfo>`: here,
`text.lines`.

| Method | What it does |
| --- | --- |
| `info` | Gives the host's name, the kinds it runs, and a short text about what it accepts as `requires`. |
| `check_requires` | Accepts or refuses a guest's `requires`, before the guest is downloaded. |
| `start` | Reads one guest's files and returns its components. |

What you owe your guests:

- **Stay compatible.** A new release accepts every `requires` that an earlier one did.
- **Keep them apart.** No guest may reach another's files, options or secrets.
- **Write clear errors.** Users see them as you wrote them, so say what to do.
- **Hash what matters.** heph puts neither the host's code nor the guest's in a cache
  key. If either changes what a guest's driver writes, put it in the target's hash.

## Use two hosts in one plugin

An entry can name its own host. This plugin ships a native driver, and Starlark
functions that declare targets on it:

```json title="plugin.json"
{
  "manifest": 1,
  "name": "proto",
  "version": "1.2.0",
  "host": { "name": "core.native" },
  "entries": {
    "drivers": "lib",
    "functions": {
      "host": { "name": "buildfile.starlark", "requires": 1 },
      "path": "star/functions.star"
    }
  },
  "assets": {
    "lib": [
      { "os": "darwin", "arch": "arm64", "local": "target/release/libproto.dylib" },
      { "os": "linux", "arch": "amd64", "local": "target/release/libproto.so" }
    ],
    "star": [{ "local": "star" }]
  }
}
```

```python title="star/functions.star"
def library(name: str, srcs: heph.types.Deps) -> str:
    """Generated code for srcs."""
    return target(name = name, driver = "proto.compile", deps = srcs)
```

Each kind comes from one entry, so a plugin can't have both native and Starlark
functions.
