---
title: Plugins
description: The plugins that supply heph's functionality — the drivers targets execute through, the providers that discover them, and the hooks that observe build events.
slug: /plugins
---

# Plugins

Almost everything heph can do comes from **plugins**. Plugins come in three
kinds: a **driver** is a named executor a target references via its `driver`
field; a **provider** discovers or generates targets; a **hook** observes the
engine's build-event stream without producing or running anything. For example,
when you write `driver = "bash"` in a BUILD file, you are reaching for a driver
registered by the [Exec](./exec.md) plugin; when heph scans the workspace for
BUILD files, that is a provider at work.

To add your own, see [Authoring a plugin](/docs/plugin-authoring).

## Naming

A plugin's drivers are named `<plugin>.<driver>` in a BUILD file: `driver = "oci.pull"`, `driver = "go.lint"`, `driver = "devenv.runner"`, `driver = "auth.credential"`. A plugin's functions are `heph.<plugin>.<function>`, such as `heph.fs.glob` and `heph.auth.env`. A driver that carries the plugin's own name, like `bash` or `group`, is written bare.

List every loaded plugin with the full name of each driver, function and runner it provides:

```bash title="terminal"
heph tool plugin list
heph tool plugin list --json
```

## heph's own plugins

Some plugins ship as separate files with each heph release, and are added by
URL. The manifest of each is named `plugin-<name>.json`:

| Plugin | Manifest |
|---|---|
| [AWS](./aws.md) | `plugin-aws.json` |
| [Azure](./azure.md) | `plugin-azure.json` |
| [Devenv](./devenv.md) | `plugin-devenv.json` |
| [GCP](./gcp.md) | `plugin-gcp.json` |
| [GitHub](./gh.md) | `plugin-gh.json` |
| [Go](./go.md) | `plugin-go.json` |
| [OCI](./oci.md) | `plugin-oci.json` |

Add one with its URL. heph pins it by checksum in `.hephconfig`:

```bash title="terminal"
heph tool plugin add https://github.com/hephbuild/heph-artifacts-v1/releases/download/v<HEPH_VERSION_URL>/plugin-go.json
```

Coming from an older heph? See
[Upgrading plugin entries](/docs/reference/configuration#upgrading-plugin-entries).

## Drivers

Each driver plugin registers one or more named executors a target can run
through.

| Plugin                  | Driver                                   | Purpose                                                              |
|-------------------------|--------------------------------------------|--------------------------------------------------------------------------|
| [Archive](./archive.md) | `archive.extract`, `archive.create`      | Unpacks archives into directories and packs target outputs into reproducible archives. |
| [Exec](./exec.md)       | `exec`, `bash`, `sh`                     | Runs shell commands in sandboxed builds, with interactive debugging. |
| [Filesystem](./fs.md)   | `fs`                                     | References workspace files and globs as build inputs.                |
| [Group](./group.md)     | `group`                                  | Bundles targets transparently with no extra work.                    |
| [Hostbin](./hostbin.md) | `hostbin`                                | Wraps host `PATH` binaries as targets for the build system.          |
| [HTTP Fetch](./http-fetch.md) | `http_fetch`                       | Downloads a URL, templated over the target's address args, into a cacheable file output. |
| [Nix](./nix.md)         | `nix`                                    | Builds reproducible tool environments via Nix flakes.                |
| [Relocate](./relocate.md) | `relocate`                             | Gives a target's files new paths, or leaves some out, without copying. |
| [Template](./template.md) | `template`                             | Renders a template file with declared variables into a cacheable output. |
| [Textfile](./textfile.md) | `textfile`                             | Generates text files with optional executable permissions.           |

## Languages

Language plugins add first-class support for a toolchain, registering the
drivers that build its libraries, binaries, and tests.

| Plugin        | Driver                                   | Purpose                                        |
|---------------|---------------------------------------------|--------------------------------------------------|
| [Go](./go.md) | `go.golist`, `go_embed`, `go.testmain`   | Go language support: libraries, binaries, tests. |

## Containers

The OCI plugin builds and moves container images, with or without a
Dockerfile and with or without a daemon.

| Plugin        | Driver                                                                                        | Purpose                                        |
|---------------|-----------------------------------------------------------------------------------------------------|------------------------------------------------|
| [OCI](./oci.md) | `oci.docker_build`, `oci.image`, `oci.layer`, `oci.index`, `oci.pull`, `oci.push`, `oci.load`, `oci.exists`, `oci.tag`, `oci.runner` | Build an image (with a Dockerfile or from target outputs), group multi-platform images, move images between a registry, the cache, and a local docker daemon, check and retag images in a registry, and run targets inside a running container. |

## Runners

A [runner](/docs/concepts/runners) target describes an environment other
targets run inside — a devenv shell, a container — instead of on the bare
host. Any [Exec](./exec.md) or [Go](./go.md) target can point at one.

| Plugin              | Driver          | Describes                        |
|----------------------|-----------------|-----------------------------------|
| [Devenv](./devenv.md) | `devenv.runner` | A [devenv](https://devenv.sh) shell. |
| [OCI](./oci.md#running-targets-inside-a-container)  | `oci.runner`    | A running container.              |

## Providers

Each provider plugin discovers or generates targets rather than executing them,
so it registers no driver.

| Plugin                      | Purpose                                                          |
|-----------------------------|--------------------------------------------------------------|
| [Buildfile](./buildfile.md) | Scans the workspace for BUILD files and parses target definitions. Also [formats and checks them](./buildfile-checks.md), and declares [matrices](./buildfile-matrix.md). |
| [Query](./query.md)         | Selects targets dynamically by label, package, prefix, or output.  |

## Credentials

Credential plugins add ways to obtain a [credential](/docs/concepts/credentials)
and to hand it to a target. The cloud ones also store a
[remote cache](/docs/concepts/remote-cache).

| Plugin              | Purpose                                                          |
|---------------------|------------------------------------------------------------------|
| [AWS](./aws.md)     | S3 caches, and credentials from SSO, a CI identity or ECR. |
| [Azure](./azure.md) | Azure Blob Storage caches, and workload identity. |
| [GCP](./gcp.md)     | Cloud Storage caches, and credentials from `gcloud` or a CI identity. |
| [GitHub](./gh.md)   | Tokens from a GitHub App, the Actions job or your own login, for private repositories and release assets. |

## Hooks

Hook plugins observe the engine's `BuildEvent` stream — targets matched,
started, finished, cache hits, failures — without producing or running targets.
They are purely build-event consumers and run in the same process as heph on a
background thread.

| Plugin                              | Purpose                                                                    |
|--------------------------------------|-----------------------------------------------------------------------|
| [GitHub](./gh.md#reporting-builds-in-github-actions) | Live PR comment and step summary for GitHub Actions builds.                |
