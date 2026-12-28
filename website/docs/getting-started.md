---
title: Getting started
description: Install heph and write your first .hephconfig.
---

# Getting started

Install heph:

```bash title="terminal"
curl -fsSL https://hephbuild.github.io/install.sh | sh
```

Then drop a `.hephconfig` at the root of your repository. Pin the version so
every machine and CI run runs the same heph release:

```yaml title=".hephconfig"
version: <HEPH_VERSION>
```

Next:

- **Learn heph**: start with [Hello world](/docs/by-example/hello-world), the
  first page of Heph by example.
- **Use it in your repo**: follow [Set up a repo](/docs/guides/set-up-a-repo).
- **Set up your editor**: see [Editor setup](/docs/editor-setup).
