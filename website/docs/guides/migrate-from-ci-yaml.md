---
title: "Migrate from CI YAML"
description: Move build logic out of GitHub Actions, GitLab CI or Jenkins files and into targets you can run on a laptop, and leave CI the parts it is good at.
---

# Migrate from CI YAML

**Your situation:** You have a build that only really exists in a workflow
file, and you debug it by pushing commits.

**Where you end up:** The workflow is a few heph commands. A red job is
reproduced with one of them, on your machine.

**Compared on 28 December 2026.** GitHub Actions as documented on that date,
act 0.2.99, glci 0.9.0, gitlab-ci-local 4.79.1, Jenkinsfile Runner
1.0-beta-32. Tools change: check the date before you rely on a detail.

A workflow file does two jobs. It decides *when* and *where* things run, which
it is good at. It often also holds *what* to build, which locks your build
inside a service. This guide moves the second part out. You keep your CI
provider.

## What you get

|  | Logic in the workflow | Logic in heph |
| --- | --- | --- |
| Reproducing a red job | Push and wait, or use an emulator. | Run the same command on your machine. |
| Skipping unchanged work | You pick cache keys, paths and `paths:` filters by hand. | heph works it out per target, from what each one declares. |
| Reusing a pull request's work | A cache saved by a pull request run is only readable by re-runs of that pull request. | Any machine you allow to read your [shared cache](/docs/guides/shared-cache) reuses any result in it. |
| Passing files between steps | On hosted runners each job starts on a fresh machine, so files travel as artifacts or caches. | A dependency. |
| Running things in parallel | You split jobs and wire `needs:`. | Independent targets run in parallel on one runner. |
| Changing provider | Rewrite. | Move five lines. |

GitHub documents no way to run a workflow on your laptop. The usual
third-party answer, [act](https://nektosact.com), emulates it, and lists what
it doesn't support yet: `concurrency`, `job.permissions`,
`job.timeout-minutes` and OIDC among others.

## When to stay

- **Your workflow is already thin.** If it calls one script that runs
  anywhere, you have most of the benefit. Look at
  [Migrate from Make](/docs/guides/migrate-from-make) for what caching would
  add.
- **Your workflow is mostly marketplace actions** that talk to GitHub: labels,
  releases, comments. Those belong in YAML.
- **You build on Windows runners.** heph runs on Linux and macOS.

## What moves and what stays

| In the workflow | Goes to |
| --- | --- |
| `run:` steps that build, test, lint or generate | One target per step. |
| `needs:` between jobs, `upload-artifact` to pass files | `deps`. |
| `actions/cache` for build results | Nothing. heph caches every target. |
| `actions/cache` for a compiler or package manager | A [scratch cache](/docs/concepts/scratch). |
| `setup-node`, `setup-go` and similar | [Pinned tools](/docs/guides/pin-your-tools). |
| `paths:` filters and "did this change?" scripts | Nothing. Unchanged targets are cache hits. |
| A reusable workflow or composite action that builds | A function you `load()`. |
| A matrix over packages or versions | One target each, or a [matrix](/docs/plugins/buildfile-matrix). |
| A matrix over operating systems | **Stays.** It chooses runners. |
| Triggers, permissions, `concurrency`, environments, required reviewers | **Stays.** |
| Secrets | **Stay** in CI. A [credential](/docs/concepts/credentials) reads them. |

## 1. Start from the workflow

```yaml title=".github/workflows/ci.yml (before)"
jobs:
  build:
    strategy:
      matrix:
        service: [api, web]
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
      - uses: actions/cache@v6
        with:
          path: ${{ matrix.service }}/out
          key: ${{ matrix.service }}-${{ hashFiles(format('{0}/**', matrix.service)) }}
      - run: |
          mkdir -p ${{ matrix.service }}/out
          cat ${{ matrix.service }}/*.txt > ${{ matrix.service }}/out/${{ matrix.service }}.bin
      - uses: actions/upload-artifact@v7
        with:
          name: ${{ matrix.service }}
          path: ${{ matrix.service }}/out
  test:
    needs: build
    runs-on: ubuntu-latest
    steps:
      - uses: actions/download-artifact@v8
      - run: test -s api/api.bin
      - run: test -s web/web.bin
```

Two of these steps are the build. The rest carries files around.

## 2. Turn the steps into targets

Set heph up first with [Set up a repo](/docs/guides/set-up-a-repo). The part
that was repeated through the matrix becomes a function:

```python title="rules.BUILD"
def service(name):
    target(
        name = "build",
        driver = "bash",
        deps = [glob("*.txt")],
        labels = ["build"],
        run = "cat $SRC > $OUT",
        out = name + ".bin",
    )
    target(
        name = "test",
        driver = "bash",
        deps = {"bin": ":build"},
        labels = ["test"],
        run = "test -s $SRC_BIN",
    )
```

```python title="api/BUILD"
load("//rules.BUILD", "service")

service("api")
```

```python title="web/BUILD"
load("//rules.BUILD", "service")

service("web")
```

`needs: build` and the artifact upload are now `deps = {"bin": ":build"}`.

## 3. Run it on your machine

```bash title="terminal"
$ heph run test //... --jq '.[]|{addr,outcome}'
{"addr":"//web:test","outcome":"ran"}
{"addr":"//api:test","outcome":"ran"}
```

Change a file under `web/` and run it again:

```bash title="terminal"
$ heph run test //... --jq '.[]|{addr,outcome}'
{"addr":"//api:test","outcome":"cached"}
{"addr":"//web:test","outcome":"ran"}
```

Nobody wrote a cache key or a path filter.

## 4. Replace the workflow

```yaml title=".github/workflows/ci.yml (after)"
jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
      - run: |
          curl -fsSL https://hephbuild.github.io/install.sh | sh
          echo "$HOME/.local/bin" >> "$GITHUB_PATH"
      - run: heph run test //...
      - run: heph validate
```

Keep the job names your branch protection requires, or update both together.
Drop `paths:` filters while you are there: GitHub leaves a required check
pending when a filter skips its whole workflow, and a run where nothing
changed is now short.

On GitHub Actions, turn on the
[GitHub plugin's reporting](/docs/plugins/gh#reporting-builds-in-github-actions)
as well, so results show up in the pull request and not just in the log.

[Set up CI](/docs/guides/ci) builds this up into a full pipeline, with checks,
failure uploads and deploys.

## 5. Move one job at a time

1. **The slowest job.** It gains most from the cache.
2. **The one people re-run most**, because now they can debug it locally.
3. **Checks and generators**, with `--frozen`.
4. **Deploys last**, behind an [approval gate](/docs/concepts/approval).

Run the old job next to the new one until you trust it, then delete it.

:::tip
One runner may now do what several did. Give it more CPUs before you split
jobs again, and add the [shared cache](/docs/guides/shared-cache) before you
judge the timing: without one, a fresh runner starts from nothing.
:::

## From GitLab CI or Jenkins

The same split applies. What changes is what you have today for local runs:

|  | Running a pipeline locally today |
| --- | --- |
| **GitLab CI** | GitLab removed `gitlab-runner exec` in Runner 17.0. Its own `glci` runs jobs in containers and is labelled experimental. `gitlab-ci-local` is the third-party option. |
| **Jenkins** | A controller can check a declarative `Jenkinsfile` for you. Jenkinsfile Runner runs one without a standing controller. It is still incubating, and its last release is a beta from November 2023. |

`stages:` and `needs:` become `deps`. `artifacts:` between jobs and
`stash`/`unstash` become `deps` too. Shared libraries and `include:` templates
that build things become functions you `load()`.

## Checklist

- [ ] No `run:` step does more than call heph.
- [ ] A failing job's command, pasted in a terminal, fails the same way.
- [ ] Artifacts are uploaded for people, not to feed the next job.
- [ ] Triggers, permissions and secrets are still in the workflow.

## Sources

[GitHub Actions dependency caching](https://docs.github.com/en/actions/reference/workflows-and-actions/dependency-caching)
·
[Required checks that stay pending](https://docs.github.com/en/pull-requests/how-tos/merge-and-close-pull-requests/troubleshooting-required-status-checks)
· [act: not supported](https://nektosact.com/not_supported.html) ·
[glci](https://gitlab.com/gitlab-org/ci-cd/runner-tools/glci) ·
[Jenkins pipeline development tools](https://www.jenkins.io/doc/book/pipeline/development/)
