---
title: "Nix"
sidebar_position: 8
description: Builds reproducible shell environments with Nix and exposes their programs as tool binaries.
---

# Nix

The Nix plugin builds reproducible shell environments using Nix, resolving
packages from a nixpkgs flake URL and exposing selected programs as tool
binaries. The driver locks flake URLs to ensure pure evaluation, builds an
environment via `nix build`, and wraps the resulting programs for use in other
build targets. This lets you pin an exact toolchain once and depend on it from
anywhere in the graph without polluting the host environment.

## Driver

A **driver** is the component that knows how to execute a target's action,
turning a resolved target into runnable work. This plugin registers the `nix`
driver.

## Enabling it

Opt-in: set `driver = "nix"` on a target to use it. Requires the `nix`
command-line tool with flakes support on the host `PATH`.

## Usage

Build a small toolchain and consume it from another target via `tools`:

```python title="BUILD"
nix_tools = target(
    name = "nix_tools",
    driver = "nix",
    nixpkgs = "github:NixOS/nixpkgs/b6018f87da91d19d0ab4cf979885689b469cdd41",
    packages = ["pkgs.ripgrep"],
    programs = ["rg"],
)

target(
    name = "check",
    driver = "bash",
    tools = nix_tools,
    run = "rg --version > $OUT",
    out = "check.txt",
)
```

## Options

| Option | Default | Meaning |
|---|---|---|
| `nixpkgs` | required | The flake reference the packages come from. [Pin a full commit](#pinning). |
| `packages` | required | Nix expressions with `pkgs` in scope, e.g. `"pkgs.ripgrep"`. Put a function call in parentheses: `"(pkgs.python3.withPackages (p: [ p.requests ]))"`. |
| `programs` | required | The programs to expose, by their name in the packages' `bin/`. |
| `system` | the machine's | The Nix system to take packages for, e.g. `"aarch64-darwin"`. |
| `allow_import_from_derivation` | `True` | Whether evaluating the packages may build something and read the result. `False` makes nix refuse it. |
| `cache` | see [Caching](#caching) | A dict of `key_on` and `history`. |
| `resources` | 1 cpu | What the target [reserves](/docs/concepts/resources) while it runs. |

## Pinning

Write the full 40-digit commit in `nixpkgs`. Every machine then gets the same
packages, and one whose dependents are all in the remote cache doesn't run nix at
all. To find the commit a branch is at, read the `Revision` line of:

```bash title="terminal"
nix flake metadata github:NixOS/nixpkgs/nixos-unstable
```

These forms count as pinned, with `<commit>` as 40 lowercase hex digits:

- `github:<owner>/<repo>/<commit>` or `github:<owner>/<repo>?rev=<commit>`
- `git+https://<host>/<path>?rev=<commit>` or `git+ssh://<host>/<path>?rev=<commit>`

Everything else is unpinned: a branch, a tag, a short commit, `gitlab:`, a
tarball URL, a local path, or a registry name such as `nixpkgs/<commit>`.

A target is also unpinned when a `packages` entry contains `builtins`,
`getFlake`, `fetchTree`, `fetchGit`, `fetchTarball` or `fetchMercurial`, since it
can then fetch something `nixpkgs` doesn't pin. Fetchers from nixpkgs that take a
hash, such as `pkgs.fetchFromGitHub`, are fine.

An unpinned target still works. Its log says why nix ran and what to change, with
the pinned `nixpkgs` line to paste when there is one:

```bash title="terminal"
heph log //pkg:nix_tools
```

A branch is looked up only when the target runs. A machine that has the target
cached stays on the commit it found then, until you run it with `--force`.

## Caching

The programs point into this machine's Nix store, so a `nix` target is cached
locally and never goes to the remote cache. `"remote": True` is refused.

`key_on` chooses
[what dependents are keyed on](/docs/concepts/caching#what-dependents-are-keyed-on).
Its default depends on [pinning](#pinning):

| `nixpkgs` | Default `key_on` | When nix runs |
|---|---|---|
| Pinned | `"inputs"` | Only where something that needs the program runs, or a cached dependent's files are used |
| Unpinned | `"output"` | On every machine that needs a dependent |

Set `cache = {"key_on": "output"}` to opt a pinned target out.
`{"key_on": "inputs"}` on an unpinned target is refused. `history` is how many
revisions to keep in the local cache (default `1`).

:::note
Keep nix installed on every machine, CI included. It runs as soon as one
dependent isn't in the cache.
:::

A pinned target trusts its commit. If two machines still get different programs
from it, for example because a package doesn't build the same way twice, they
share dependents' results all the same.

## Logs

nix's progress output (fetching, evaluating, building) goes to the target's log
as nix writes it, so `heph log -f //pkg:nix_tools` follows a long build while
it runs. What nix prints on stdout, the flake metadata and the store path, is
never written to the log. When a nix step fails, the error gives the exit
status, and nix's output is in the target's log.
