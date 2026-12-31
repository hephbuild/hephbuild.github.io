---
title: "Native plugins"
description: Write a plugin as a compiled library, for speed or for components that Starlark can't provide.
---

# Native plugins

:::warning[Proof of concept]
Native plugins are a proof of concept. heph is in alpha, and the plugin interface
is not frozen yet: a new release can change it, and you may have to update and
rebuild your plugin.
:::

A native plugin is a shared library (a cdylib), written in Rust, that heph loads
into its own process. Write one when the plugin does heavy work itself, or when
it provides a driver, a provider or another component that
[Starlark](./starlark.md) can't.

It costs more than a Starlark plugin: you build and release one library per
platform, and rebuild it after each edit.

## Get the SDK

You need a stable Rust toolchain, a C compiler and [devenv](https://devenv.sh).
The SDK is not published yet. Use it from a checkout of heph, and
generate its code first:

```bash title="terminal"
git clone https://github.com/hephbuild/heph
(cd heph && devenv shell -- gen)   # again after each git pull
```

## When the SDK will be published

We will publish the SDK and its crates when heph gets closer to a release with a
frozen plugin interface. You will then depend on a published version, with no
checkout of heph. Until then, use the checkout above.

## Create the library

Start from a copy of the [example plugin](https://github.com/hephbuild/heph/tree/master/crates/plugin-example),
which has a driver, a provider and a function:

```bash title="terminal"
mkdir -p hello/example/app && cd hello
cp -R ../heph/crates/plugin-example/src .
```

```toml title="hello/Cargo.toml"
[package]
name = "hello"
version = "0.1.0"
edition = "2024"

[lib]
crate-type = ["cdylib"]

[dependencies]
plugin-sdk = { path = "../heph/crates/plugin-sdk" }
tracing = "0.1"
```

The library exports one `build` function, which returns the plugin's components:

```rust title="hello/src/lib.rs (extract)"
plugin_sdk::export!(PluginDef::new(build));

pub fn build(cx: CreateCx) -> anyhow::Result<Plugin> {
    let driver = format!("{}.greet", cx.name);
    Ok(Plugin::new()
        .driver(Arc::new(Greet))
        .provider(Arc::new(Hello { driver }))
        .function(PluginFnDef::new(
            "greeting",
            FnSignature::returning(ParamType::String),
            Arc::new(Greeting),
        )))
}
```

Build it with `cargo build`.

## Write the manifest

```json title="hello/plugin.json"
{
  "manifest": 1,
  "name": "hello",
  "version": "0.1.0",
  "host": { "name": "core.native" },
  "entries": { "providers": "lib", "drivers": "lib", "functions": "lib" },
  "assets": {
    "lib": [
      { "os": "darwin", "arch": "arm64", "local": "target/debug/libhello.dylib" },
      { "os": "linux", "arch": "amd64", "local": "target/debug/libhello.so" }
    ]
  }
}
```

`entries` lists exactly the kinds that the library provides, all from the same
library. Leave `host.requires` out: heph reads it from the library, and packing
writes it into the published manifest.

## Use it

```yaml title="hello/example/.hephconfig"
plugins:
  - builtin: buildfile
  - path: ../plugin.json
```

```python title="hello/example/app/BUILD"
target(
    name = "hi",
    driver = "hello.greet",
    doc = heph.hello.greeting(),
)
```

Check the plugin and run the target from the workspace, `hello/example`:

```console
$ heph tool plugin check ..
plugin hello 0.1.0 (/home/me/hello/plugin.json)
  code  target/debug/libhello.dylib  darwin/arm64 (this machine)  local (live)  also linux/amd64
  runs on  core.native  requires {"protocol":[1,2]}
  status  ok, protocol 2
loads
$ heph run //app:hi --cat-out
hello
```

After an edit, run `cargo build` again. The next heph command loads the new
library.

## Keep results correct

heph doesn't hash your plugin's code. What you leave out of a cache key gives a
stale result:

- **Put everything that changes a driver's output in its target's hash**: the
  target's config, the plugin's options, and a version number that you raise
  when the code writes something else.
- **Turn caching on when that hash is complete.** A driver's targets run every
  time until their definition sets `def.cache = CacheConfig::on(true)`.
- **Keep functions pure.** A function's result depends on its arguments, its
  package and the plugin's options. Don't read the environment, the clock or
  the network in it.
- **Keep absolute paths out** of hashes, function results and outputs.

## Debug it

- An error that you return fails the target and is shown as you wrote it. Put
  no secret in it.
- A panic fails the target too, and heph goes on. Don't build with
  `panic = "abort"`, which ends heph.
- Log with `tracing`. `HEPH_LOG=info,hello=debug` shows the debug lines of the
  crate `hello`. Don't use `println!`: it mixes with heph's own output.

## Compatibility

heph and a native plugin agree on a protocol number when the plugin loads. A
plugin that you already built keeps working with later hephs, as long as they
share a number. If they share none, heph refuses the plugin and says which side
to upgrade.

A hook can't be written outside heph's own repository yet.

Next: [publish it](./publish.md), or read what to know about a
[native plugin in your repo](./in-repo.md#native-plugins-in-your-repo).
