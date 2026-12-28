---
title: "Set up CI"
description: A CI job that runs the same heph commands as a laptop, fails early on a broken workspace, and reports what broke.
---

# Set up CI

**Your situation:** You have targets that pass locally and a CI system that
still runs its own scripts.

**Where you end up:** A short pipeline of heph commands that gates merges and
reuses work between runs.

CI runs the commands you run. There is no CI-only build: what changes is that
nothing is fixed in place, nothing is asked interactively, and results are
read by a machine.

## The job

Three commands. One run covers the checks, the fixers and the tests, so heph
schedules them together and reports every failure at once:

```bash title="terminal"
heph run -e 'label(lint-check) || label(format-check) || label(format) || label(fix) || label(gen) || label(test)' --frozen
heph run build //...
heph validate
```

| Step | Fails when |
| --- | --- |
| Checks, fixers and tests, `--frozen` | A `BUILD` file has a type error or isn't formatted, one of your own read-only checks fails, a formatter or generator would change the tree (prints the diff, writes nothing), or a test fails. |
| `build` | Something you ship doesn't build. |
| `heph validate` | A target names something that doesn't exist, two generators claim one path, or the managed `.gitignore` block is stale. Runs nothing. |

Adjust the labels to the ones your repo uses. Drop a label no target carries:
a selector that matches nothing fails the run, so a typo can't turn a job
green.

:::warning
Don't select `//...` on its own in CI. It matches every target, including the
ones that rewrite files, and heph refuses it without
`--dangerously-allow-all`. Select by label.
:::

## A workflow

```yaml title=".github/workflows/ci.yml"
name: ci
on: [pull_request]
jobs:
  heph:
    runs-on: ubuntu-latest
    env:
      HEPH_PROFILES: ci
    steps:
      - uses: actions/checkout@v7
      - name: Install heph
        run: |
          curl -fsSL https://hephbuild.github.io/install.sh | sh
          echo "$HOME/.local/bin" >> "$GITHUB_PATH"
      - uses: actions/cache@v6
        with:
          path: .heph
          key: heph-${{ runner.os }}-${{ github.sha }}
          restore-keys: heph-${{ runner.os }}-
      - run: heph run -e 'label(lint-check) || label(format-check) || label(format) || label(fix) || label(gen) || label(test)' --frozen
      - run: heph run build //...
      - run: heph validate
      - uses: actions/upload-artifact@v7
        if: failure()
        with:
          name: heph-failures
          path: .heph/failures/*/out/**
```

- **Any heph works as the installer.** `.hephconfig` pins `version`, and the
  installed heph switches to that release on its first command.
- **No terminal, no dashboard.** Without one, heph prints plain log lines.
  Pass `--no-tui` to force that where CI provides a terminal. On GitHub
  Actions, turn on the
  [GitHub plugin's reporting](/docs/plugins/gh#reporting-builds-in-github-actions)
  in `ci.hephconfig`, so the results show up in the pull request and not just
  in the log.
- **The last step uploads what failures kept.** List reports and traces in a
  target's
  [`failure_out`](/docs/concepts/failures#keeping-diagnostics-with-failure_out)
  and they are one click away on a red job.

## CI-only settings

Keep differences between CI and laptops in a **profile**: a second config file
layered over `.hephconfig` when `HEPH_PROFILES` names it.

```yaml title="ci.hephconfig"
resources:
  memory: 12G
```

Use it for pool sizes, the
[GitHub reporting hook](/docs/plugins/gh#reporting-builds-in-github-actions),
and cache write access. Don't branch on "is this CI" inside `BUILD` files: a
target must mean the same thing everywhere. See
[Profiles](/docs/reference/configuration#profiles--layered-config-overlays).

## Reuse work between runs

Every target whose inputs are unchanged is a cache hit, if the cache is there.

1. **Restore heph's home** between runs, as the workflow above does with
   `.heph`. This is enough for one job on one branch.
2. **Share a remote cache** so every job, branch and laptop reuses the same
   results: [Share a cache](/docs/guides/shared-cache). With one in place the
   restored directory matters much less.

A tool cache that is not an output, such as a compiler cache, is a
[scratch cache](/docs/concepts/scratch). Publish those as the last step, with
`heph tool scratch push --all`.

## Read results from a script

`--json` prints one record per target on stdout. Failure boxes stay on stderr
and the exit code is unchanged.

```bash title="terminal"
$ heph run test //... --jq '.[] | {addr, outcome, cache}'
{"addr":"//:test","outcome":"cached","cache":"local"}
```

```bash title="terminal"
# what broke, and how the selection reached it
heph run test //... --jq '.[] | select(.outcome == "failed") | {name: (.addr // .file), path}'
```

`--jq` filters inside heph, so the runner needs no `jq`. The fields, outcomes
and exit codes are listed in
[Exit codes and JSON output](/docs/reference/output).

| Exit code | Means |
| --- | --- |
| `0` | Success. |
| `1` | A target failed, or heph did. |
| `2` | A usage error, before anything ran. |
| `130` | Cancelled. |

## Jobs that deploy

A target with an [approval gate](/docs/concepts/approval) refuses to run
without a terminal. A deploy job opts in, in the pipeline, where the decision
is reviewed:

```bash title="terminal"
heph run //infra:deploy --auto-approve
```

Give that job, and only that job, the credentials to deploy. See
[Build images and deploy](/docs/guides/deploy).

## Keep the home from growing

On a persistent runner, collect what is no longer reachable now and then:

```bash title="terminal"
heph tool gc
```

## Checklist

- [ ] `.hephconfig` pins `version`.
- [ ] Every step selects by label or by address.
- [ ] Fixers and tests run with `--frozen`.
- [ ] Failure outputs are uploaded.
- [ ] Only the deploy job passes `--auto-approve`.
