---
title: "Migrate from an in-house CLI"
description: Replace a homegrown ./dev or ./run script with targets that cache, document themselves and need no maintainer, one subcommand at a time.
---

# Migrate from an in-house CLI

**Your situation:** You have a ./dev script that everyone depends on and few
people dare to change.

**Where you end up:** Each subcommand is a target. The old script is a short
list of names, or gone.

**Compared on 28 December 2026.** Your CLI is unique, so the left column is a
set of questions to ask it. Tools change: check the date before you rely on a
detail.

Most in-house CLIs start as a shortcut and grow into a build tool: argument
parsing, a help page, a check for the right tool versions, a homemade "skip if
nothing changed". heph already does those parts. What's left is the commands
themselves, and you keep those.

## What you get

| Ask your CLI | With heph |
| --- | --- |
| How many people can fix it when it breaks? | The commands are short entries next to the code they act on. Nobody maintains a framework. |
| Does it know what changed, or does it run everything? | Unchanged targets are [cache hits](/docs/concepts/caching). |
| Does it run independent steps together? | Yes, within the machine's [limits](/docs/concepts/resources). |
| Does CI run the same thing? | The same command, with the same inputs. |
| What happens on a new laptop? | [Pinned tools](/docs/guides/pin-your-tools) arrive when a command needs them. |
| Can an editor or a coding agent see what it offers? | They can list every command with its description, as JSON. |

## When to stay

- **It mostly talks to company services**: opening tickets, granting access,
  looking things up. That is an application, not a build. Keep it, and let
  heph build it and run it: see
  [step 5](/docs/guides/migrate-from-an-in-house-cli#5-keep-the-real-tool).
- **It is long, interactive flows.** heph can start them, but gains you
  nothing.
- **People run it outside the repo.** heph commands belong to a workspace.

## 1. Sort the subcommands

List them, then put each in one of four groups:

| The subcommand | Becomes |
| --- | --- |
| Produces or checks something: `build`, `test`, `lint`, `gen` | A normal target, cached |
| Runs in your terminal: `serve`, `logs`, `shell` | An [entrypoint](/docs/concepts/entrypoints) |
| Changes something you can't undo: `deploy`, `reset-db` | A normal target with an [approval gate](/docs/concepts/approval) and `cache = False` |
| Sets things up: `doctor`, `install-tools`, `bootstrap` | Nothing. Pinned tools replace it. |

## 2. Move the build commands

These gain the most, because they start to cache. Follow
[Adopt heph in an existing repo](/docs/guides/adopt-an-existing-repo), and
give them the `build`, `test` and `lint-check` labels.

## 3. Move the terminal commands

```python title="BUILD"
target(
    name = "serve",
    driver = "bash",
    args = True,
    doc = "Start the dev server",
    entrypoint = True,
    labels = ["dev"],
    run = 'echo "serving on ${1:-8080}"',
    workdir = "tree_root",
)

target(
    name = "logs",
    driver = "bash",
    doc = "Tail a service's logs",
    entrypoint = True,
    labels = ["dev"],
    params = {
        "env": heph.core.param(default = "staging"),
        "service": heph.core.param(),
    },
    run = 'echo "tailing ${param:service} in ${param:env}"',
)
```

Flags become [params](/docs/concepts/params). One without a default is
required, and heph says so:

```bash title="terminal"
$ heph run //:logs
✗ //:logs
  //:logs is a family: param `service` has no value
  give it one: heph run --param service=<value> //:logs
1 failed: //:logs
```

heph doesn't check a value against a list of choices. If only `staging` and
`production` make sense, check it in the command.

## 4. Gate the dangerous ones

```python title="BUILD"
target(
    name = "reset-db",
    driver = "bash",
    approval = True,
    cache = False,
    doc = "Drop and recreate the dev database",
    labels = ["dev"],
    run = "echo database reset > $OUT",
    out = "reset.log",
)
```

On a terminal, heph asks first. In a script, or when an agent runs it, it
refuses:

```bash title="terminal"
$ heph run //:reset-db
WARN approval: //:reset-db requires approval; pass --auto-approve to proceed
✗ //:reset-db
  approval //:reset-db: approval denied for //:reset-db
1 failed: //:reset-db
```

A normal target doesn't see your shell's environment. Give it a login through
a [credential](/docs/concepts/credentials) and settings through `env`.

## 5. Keep the real tool

If part of the CLI is a genuine program, build it like any other and run the
result. Everyone then runs the version in the repo:

```python title="tools/acme/BUILD"
target(
    name = "acme",
    driver = "bash",
    deps = [file("acme.sh")],
    run = "cp $SRC $OUT && chmod +x $OUT",
    out = "bin/acme",
)

target(
    name = "run",
    driver = "bash",
    args = True,
    doc = "The acme CLI",
    entrypoint = True,
    labels = ["dev"],
    tools = [":acme"],
    run = 'acme "$@"',
)
```

```bash title="terminal"
$ heph run //tools/acme:run --raw -- hello world
acme cli: hello world
```

## 6. Keep the old name for a while

Turn the script into a list of names. Nobody has to learn anything on day one:

```text title="dev"
#!/bin/sh
# Old names, new targets. Delete a line when nobody types it any more.
cmd="${1:-help}"
[ $# -gt 0 ] && shift
case "$cmd" in
  help)     exec heph query -e 'label(dev)' --fields addr,doc --jq '.[] | "\(.addr)\t\(.doc.title)"' ;;
  test)     exec heph run test //... ;;
  serve)    exec heph run //:serve --raw -- "$@" ;;
  logs)     exec heph run //:logs --raw --param service="${1:?usage: ./dev logs <service>}" ;;
  reset-db) exec heph run //:reset-db ;;
  *)        echo "unknown command: $cmd" >&2; exit 2 ;;
esac
```

The help page now writes itself, from each target's `doc`:

```bash title="terminal"
$ ./dev help
//:serve	Start the dev server
//:logs	Tail a service's logs
//:reset-db	Drop and recreate the dev database
//tools/acme:run	The acme CLI
$ ./dev logs api
tailing api in staging
```

:::tip
For an entrypoint, `--raw` passes the tool's own exit code through. Without
it, any failure exits `1`. Use `--raw` wherever a script reads the code.
:::

## Checklist

- [ ] No subcommand decides by itself what needs rebuilding.
- [ ] Every command has a `doc` line and a label.
- [ ] Every command you can't undo has `approval = True` and `cache = False`.
- [ ] The setup command is gone.
- [ ] The wrapper holds names only, no logic.
