---
title: "Validating your workspace"
sidebar_position: 3
description: Use heph validate to catch broken targets, overlapping codegen outputs, and a stale .gitignore before they reach CI.
---

# Validating your workspace

`heph validate` checks your workspace without running any builds. It resolves every target's inputs, detects overlapping codegen outputs, and verifies that `.gitignore` is current. All three checks run in parallel and every failure is reported at once — not just the first one — so you can fix everything in a single pass.

## What it checks

| Check | What it catches |
|-------|-----------------|
| **Target link** | Every in-scope target is parsed and its runtime inputs are resolved. A missing dependency or an unresolvable target surfaces here. No execution happens. |
| **Codegen overlap** | Two `codegen = copy` targets that write to the same output path. |
| **`.gitignore` freshness** | The `.gitignore` block maintained by heph is out of date (including a block written by an older heph). If stale, the error message tells you to run `heph tool codegen gitignore`. Skipped when a package matcher is provided. A workspace with no codegen target and no heph block passes without one; a block left behind by codegen targets that are gone is still reported. |

## Usage

```bash title="terminal"
heph validate              # whole workspace
heph validate //pkg/...    # scope to a package matcher
```

When a package matcher is provided, the `.gitignore` freshness check is skipped (it applies to the whole workspace), and a warning is printed to say so. The target link and overlap checks still run.

If any check fails, `heph validate` exits non-zero and lists every problem it found. A failure several targets or checks run into is reported once, under the first check that met it.

Warnings about generated files local to your checkout (anything `heph tool codegen status` lists) don't fail the command. A target that can't be resolved isn't among them: the target link check already fails on it.

## Machine-readable output

`--json` prints one record, `{problems, warnings}`, whether or not the checks passed. A problem still fails the command (exit 1), and the human-readable report still goes to stderr.

```bash title="terminal"
heph validate --json | jq '.problems[] | {check, addr, error}'
```

`warnings` are strings. Each entry of `problems` is an object with the same fields, and meanings, as a failure in `heph run --json`:

| Field | Meaning |
|---|---|
| `check` | The check that found it: `link`, `codegen_overlap`, `gitignore`, `listed_facts` or `shadowed_check`. |
| `addr` | The target it is about, or `null` when it is about a file. |
| `file` | The workspace-relative file it is about (a BUILD file that failed to evaluate, or `.gitignore`), or `null`. |
| `error` | What is wrong, on one line. The wording is not a stable contract. |
| `stage` | The build stage that raised it, as in `heph run --json`; `null` for a check's own finding. |
| `location` | Where in a source file it was raised, as in `heph run --json`. |
| `hints`, `causes`, `truncated`, `boundary` | As in `heph run --json`; `boundary` is `null` for a check's own finding. |

## In CI

`heph validate` is a natural CI gate: it is read-only, exits non-zero on any problem, and surfaces all failures in one run.

```bash title="terminal"
heph validate
```

See [Using heph in CI](/docs/guides/ci) for a representative CI job.
