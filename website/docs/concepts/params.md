---
title: "Params"
description: "Give a target named values when you run it. Each value is its own target."
---

# Params

A **param** is a value you give a target when you run it. Each value is its own
target, with its own address.

```python title="go/BUILD"
target(name = "test_one", driver = "bash", entrypoint = True,
    doc = "Run one test",
    params = {
        "test": heph.core.param(),                 # required
        "count": heph.core.param(default = "1"),   # optional
    },
    attach = ["*_test.go"],
    run = 'go test -run "^(${param:test})$" -count ${param:count} ./...')
```

- Names match `[a-z][a-z0-9_]{0,31}`, at most 8 per target.
- `${param:<name>}` is substituted only in `run` and `env` of the
  [`exec`/`bash`](/docs/plugins/exec) drivers, and in the
  [`http_fetch`](/docs/plugins/http-fetch) `url`. Anywhere else (a dep, an
  output, a label) it is refused, so a value never picks an edge or an output.
- A target that declares no params is left alone: bash's own
  `${param:offset}` survives.

## Binding a param

Bind a value in the [address](/docs/reference/addresses#address-arguments), or
with `--param`, which needs no quoting:

```bash title="terminal"
heph run //go:test_one@test=TestParse
heph run --param test=TestParse //go:test_one          # the same run
heph run --param test=TestParse --param count=3 //go:test_one
```

`--param KEY=VALUE` is repeatable, one param per flag, and binds the **one**
address `heph run` names. It is refused with a selection (`//pkg/...`, `-e`, a
label), with a key given twice, and with a key the address already binds to
another value.

A value is 1 to 65,536 bytes and must not contain `"`, a control or format
character, or `${`, and must not start with `-`. The same rule holds for a
value in an address and for a default.

A target only takes the arguments it is known to take: the params it declares,
and its provider's own address arguments (the Go plugin's `v`, for one). A
BUILD target with no `params` takes no argument at all:

```text
//p:t@x=1: `x` is not an arg of this target; it takes no args
```

## Families

A target with a required param (no `default`) is a **family**. Nothing builds
until the value is given:

```text
error: //pkg:t is a family: param `test` has no value
  give it one: //pkg:t@test=<value>
  its values come from pkg/a_test.go (heph inspect file pkg/a_test.go lists them)
```

A selection (`//...`, a package, a label, `-e`) skips a family it doesn't name
and counts it in the summary (`1 family skipped`). `heph query` still lists it.

## Where to go next

- [Params, by example](/docs/by-example/params): a complete workspace to run.
- [Attached targets](/docs/concepts/attached-targets): bind a param from the
  line your cursor is on.
- [Matrices](/docs/plugins/buildfile-matrix): the values are a fixed list you
  write in the `BUILD` file.
