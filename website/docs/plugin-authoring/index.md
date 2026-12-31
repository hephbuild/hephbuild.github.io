---
title: "Authoring a plugin"
description: When to write a heph plugin, and how to choose between Starlark, a native library and another plugin's host.
slug: /plugin-authoring
---

# Authoring a plugin

A plugin adds functions, drivers, providers and other components to heph. You
can keep one in your repo for your own team, or publish it for others.

## Do you need one?

Start with the smallest thing that works:

| You want to | Use |
| --- | --- |
| Run a command | A [`bash` or `exec`](/docs/plugins/exec) target |
| Repeat the same targets in a few packages | A function in a `.star` file, and [`load()`](/docs/plugins/buildfile#sharing-symbols-with-load) |
| Give every package one supported way to do something, with its scripts and tools included | A Starlark plugin |
| Share those functions between repos, at a pinned version | A Starlark plugin, [published](./publish.md) |
| Discover targets from the source tree, as the [Go plugin](/docs/plugins/go) does | A native plugin |
| Execute targets in a way that a command can't | A native plugin |
| Let others write plugins in a language or format of your choice | A native plugin that [provides a host](./hosts.md) |

A Starlark plugin has three advantages over a `.star` file that you `load()`: BUILD files
call it without a `load()`, it can ship scripts and pinned binaries, and it can
be versioned and published.

## The parts of a plugin

- **Manifest**: a JSON file with the plugin's name, version, files and
  components. Every plugin has one.
- **Assets**: the files that the plugin ships, such as Starlark modules, a
  library, scripts or templates.
- **Entries**: which asset provides which kind of component, such as
  `functions` or `drivers`.
- **Host**: what runs the plugin's code. The manifest names it, so the person
  who installs the plugin doesn't have to know.

## Choose a mechanism

The host decides what you write and what the plugin can provide:

| | Starlark | Native | Another plugin's host |
| --- | --- | --- | --- |
| Host in the manifest | `buildfile.starlark` | `core.native` | `<plugin>.<host>` |
| You write | `.star` files | A Rust library | Whatever that host reads |
| Can provide | Functions | Every kind: providers, drivers, functions, runners, credential sources, remote cache backends, hosts | The kinds that the host runs |
| Build step | None | One library per platform | Depends on the host |
| An edit shows | On the next run | After you rebuild the library | Depends on the host |
| Users also install | Nothing | Nothing | The plugin that provides the host |
| Guide | [Starlark](./starlark.md) | [Native](./native.md) | [Hosts](./hosts.md) |

**Start with Starlark.** It covers most plugins: functions that declare targets
on drivers that already exist. The work happens in those targets, so a faster
plugin language would not make them faster.

**Go native** when the plugin itself does heavy work, such as scanning
thousands of files to discover targets, or when you need a component other than
a function.

**Use another plugin's host** when one exists for the language or format you
want. It is lighter than a native plugin: there is no library to build for each
platform. The host's plugin must be installed too, and it sees your plugin's options and
credentials.

You can also mix them. One manifest can ship a native driver and the
[Starlark functions that use it](./hosts.md#use-two-hosts-in-one-plugin).

## Choose where it lives

| | In your repo | Published |
| --- | --- | --- |
| `.hephconfig` entry | `path:` to the manifest | `url:` and `checksum:` |
| Changes with | The commit | The version that each repo pins |
| Best for | One repo | Several repos, or the public |

Start [in your repo](./in-repo.md). To share the plugin later, you
[pack it](./publish.md); its code stays the same.

:::warning
Installing a plugin trusts its author to run code on your machine. A Starlark
plugin is no exception: the targets that it declares run commands.
:::
