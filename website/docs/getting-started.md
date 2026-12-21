---
sidebar_position: 2
title: Getting started
description: Install heph and write your first .hephconfig.
---

# Getting started

Install heph:

```bash title="terminal"
curl -fsSL https://hephbuild.github.io/install.sh | sh
```

Then drop a `.hephconfig` at the root of your repository. Pin the version so
every machine and CI run resolves the same toolchain — byte for byte:

```yaml title=".hephconfig"
version: <HEPH_VERSION>
```

The pin must be the tag of a real release, such as
`v1.0.0-alpha-build.620.4257+g862dde57`. Find one on the
[releases page](https://github.com/hephbuild/heph-artifacts-v1/releases).

From here, enable the [plugins](/docs/plugins) that you require and get building!
A good plugin to get started is [buildfile](/docs/plugins/buildfile).
