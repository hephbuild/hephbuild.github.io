// Checks that Heph by example tells the truth: builds each example's workspace
// from website/by-example/*.json, runs its commands against the real heph CLI,
// and compares the output and exit code with what the page shows.
//
// Usage: node scripts/check-by-example.mjs [--update] [--keep] [slug...]
//
//   --update   write the captured output back to the examples; review the diff
//   --keep     keep the workspaces, and print where they are
//   HEPH_BIN   the heph to test (default: `heph` on PATH)
//
// Some values change on every run or between heph releases: times, durations
// and heph's own hashes. They are not ignored. Each distinct value is replaced
// by a numbered placeholder in order of appearance, across the whole example,
// so the check still sees whether two outputs show the same time or hash. "A
// cached run prints the first run's time, a forced run prints a new one" stays
// a tested claim.
//
// heph prints less, and in another form, without a terminal. So each example runs
// twice, in two workspaces: as in CI (`output`), and in a terminal. When the two
// show the same, only `output` is kept; otherwise `terminal` holds the second.

import {
  chmod, mkdir, mkdtemp, readFile, readdir, realpath, rm, symlink, writeFile,
} from "node:fs/promises";
import { spawn, spawnSync } from "node:child_process";
import { availableParallelism, tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { dirname, join, resolve } from "node:path";
import { runInTerminal } from "./lib/terminal.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const EXAMPLES = join(ROOT, "website", "by-example");
// The first run of an example may download packages.
const TIMEOUT_MS = 10 * 60 * 1000;

// Shapes of the values that legitimately differ. Keep each one narrow: anything
// not listed here must match exactly.
const VOLATILE = [
  // 2026-12-27 22:35:51, 2026-12-27T22:35:51Z
  ["time", /\b\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?/g],
  // 22:35:51
  ["time", /\b\d{2}:\d{2}:\d{2}(?:\.\d+)?\b/g],
  // Unix time, in milliseconds in heph's JSON and in seconds from `date +%s`.
  ["epoch", /(?<="[a-z_]+_at":\s*)\d{13}\b/g],
  ["epoch", /(?<![\w.])1[7-9]\d{8}(?![\w.])/g],
  // Failure slots, then cache keys. heph prints 32 and 16 hex digits.
  ["hash", /(?<![0-9a-f])[0-9a-f]{32}(?![0-9a-f])/g],
  ["hash", /(?<![0-9a-f])[0-9a-f]{16}(?![0-9a-f])/g],
];
// "failed 0s ago" depends on how fast the machine is, so its value means nothing.
const AGE = /\b\d+(?:ms|s|m|h) ago\b/g;
// So does the time in the line that ends a run in a terminal: "✓ 0.565s · 1 / 1 done".
const DURATION = /^([✓✗]) \d[\dhms. ]* · (?=\d+ \/ \d+ done)/gm;

// One per side of the comparison: the numbering spans all of an example's runs.
function createNormalizer() {
  const seen = new Map();
  const counts = {};
  const normalize = (text) => {
    // Find every match first, so that numbers follow the order in the text and
    // not the order of VOLATILE.
    const found = [];
    for (const [kind, pattern] of VOLATILE) {
      for (const m of text.matchAll(pattern)) {
        const start = m.index;
        const end = start + m[0].length;
        if (!found.some((f) => start < f.end && f.start < end)) {
          found.push({ kind, start, end, value: m[0] });
        }
      }
    }
    found.sort((a, b) => a.start - b.start);
    let out = "";
    let at = 0;
    for (const { kind, start, end, value } of found) {
      const key = `${kind}:${value}`;
      if (!seen.has(key)) {
        counts[kind] = (counts[kind] ?? 0) + 1;
        seen.set(key, `<${kind} ${counts[kind]}>`);
      }
      out += text.slice(at, start) + seen.get(key);
      at = end;
    }
    return (out + text.slice(at)).replace(AGE, "<age> ago").replace(DURATION, "$1 <duration> · ");
  };
  // Placeholder to value.
  normalize.values = () => new Map([...seen].map(([key, name]) => [name, key.slice(key.indexOf(":") + 1)]));
  return normalize;
}

// The two passes run at different times. A page shows both, so give the terminal
// one the times and hashes of the other, or its runs would seem to contradict.
function useValuesOf(ci, tty, text) {
  const wanted = ci.values();
  const swap = new Map([...tty.values()]
    .filter(([name]) => wanted.has(name))
    .map(([name, value]) => [value, wanted.get(name)]));
  if (!swap.size) return text;
  // In one go: a value of one pass may be another value of the other.
  return text.replace(new RegExp([...swap.keys()].map((v) => v.replace(/[.+]/g, "\\$&")).join("|"), "g"), (v) => swap.get(v));
}

// What the page shows: no colors, no trailing space, the workspace as /ws, and
// `bash` without the path of the bash that happened to run.
function tidy(text, workspace) {
  return text
    // eslint-disable-next-line no-control-regex
    .replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "")
    .replaceAll(workspace, "/ws")
    .replace(/\/\S+\/bin\/bash: line/g, "bash: line")
    .split("\n").map((l) => l.trimEnd()).join("\n")
    .trimEnd();
}

const MATCHED = /^ INFO matched \d+ targets$/;
const SUMMARY = /^ INFO matched \d+ \/ \d+, /;

// The "INFO matched …" lines distract from most examples, so pages leave them
// out. A page whose point is the cache result shows the final one in `output`.
// Otherwise it is kept in `summary`, which isn't shown but is still checked.
function splitSummary(text, shown) {
  const lines = text.split("\n").filter((l) => !MATCHED.test(l));
  const joined = (ls) => ls.join("\n").trimEnd();
  if (shown) return { output: joined(lines), summary: "" };
  return {
    output: joined(lines.filter((l) => !SUMMARY.test(l))),
    summary: lines.filter((l) => SUMMARY.test(l)).map((l) => l.replace(/^ INFO /, "")).join("\n"),
  };
}

// The same line in a terminal. A failed run keeps it, as it keeps its error.
const DONE = /^✓ \d[\dhms. ]* · \d+ \/ \d+ done · /;

function dropDone(text) {
  return text.split("\n").filter((l) => !DONE.test(l)).join("\n").trimEnd();
}

// Start from a small environment: a variable of the caller's (CI, REGION, a
// HEPH_* setting) must not change what an example prints.
function exampleEnv(binDir) {
  const keep = ["HOME", "USER", "LOGNAME", "TMPDIR", "SSL_CERT_FILE", "NIX_SSL_CERT_FILE",
    "NIX_PATH", "NIX_REMOTE", "HTTPS_PROXY", "HTTP_PROXY", "NO_PROXY"];
  const env = Object.fromEntries(
    keep.filter((k) => process.env[k] !== undefined).map((k) => [k, process.env[k]]),
  );
  return {
    ...env,
    PATH: `${binDir}:${process.env.PATH}`,
    LANG: "C.UTF-8",
    TZ: "UTC",
    TERM: "dumb",
    NO_COLOR: "1",
    HEPH_DISABLE_TELEMETRY: "1",
    HEPH_NO_SESSION: "1",
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_CONFIG_SYSTEM: "/dev/null",
  };
}

function runCommand(cmd, cwd, env) {
  return new Promise((done) => {
    // Its own process group, so a timeout also ends what the command started.
    const child = spawn("bash", ["-c", `{ ${cmd}\n} 2>&1`], {
      cwd, env, stdio: ["ignore", "pipe", "pipe"], detached: true,
    });
    const chunks = [];
    let timedOut = false;
    child.stdout.on("data", (d) => chunks.push(d));
    child.stderr.on("data", (d) => chunks.push(d));
    const timer = setTimeout(() => {
      timedOut = true;
      process.kill(-child.pid, "SIGKILL");
    }, TIMEOUT_MS);
    child.on("error", (err) => {
      clearTimeout(timer);
      done({ output: String(err), exit: -1 });
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      let output = Buffer.concat(chunks).toString("utf8");
      if (timedOut) output += `\n[no result after ${TIMEOUT_MS / 1000}s]`;
      done({ output, exit: code ?? -1 });
    });
  });
}

async function writeWorkspace(example, dir, version) {
  for (const file of example.files) {
    const path = join(dir, file.path);
    await mkdir(dirname(path), { recursive: true });
    let content = file.segments.map((s) => s.code).join("\n").replaceAll("<HEPH_VERSION>", version);
    if (!content.endsWith("\n")) content += "\n";
    await writeFile(path, content);
    if (file.mode === "x") await chmod(path, 0o755);
  }
}

// Make the change the run's note asks the reader to make, before its command.
async function applyEdit({ edit, note }, dir) {
  if (!edit) return;
  const path = join(dir, edit.path);
  const before = await readFile(path, "utf8");
  if (before.split(edit.find).length !== 2) {
    throw new Error(`the edit of ${edit.path} must match exactly one place: ${edit.find}`);
  }
  // The page only has the note to go by, so it has to spell the change out.
  const told = (edit.replace || edit.find).trim();
  if (!note.includes(told)) throw new Error(`the note doesn't mention the edit: ${told}`);
  await writeFile(path, before.replace(edit.find, () => edit.replace));
}

// A line diff: "-" is what the page shows, "+" is what heph printed.
function diff(expected, actual) {
  const a = expected.split("\n");
  const b = actual.split("\n");
  const lcs = Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i -= 1) {
    for (let j = b.length - 1; j >= 0; j -= 1) {
      lcs[i][j] = a[i] === b[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
    }
  }
  const lines = [];
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      lines.push(`  ${a[i]}`);
      i += 1;
      j += 1;
    } else if (j >= b.length || (i < a.length && lcs[i + 1][j] >= lcs[i][j + 1])) {
      lines.push(`- ${a[i]}`);
      i += 1;
    } else {
      lines.push(`+ ${b[j]}`);
      j += 1;
    }
  }
  return lines.map((l) => `      ${l}`).join("\n");
}

async function removeWorkspace(dir) {
  // heph's cache holds read-only files and directories.
  spawnSync("chmod", ["-R", "u+w", dir]);
  await rm(dir, { recursive: true, force: true });
}

// Runs every command of an example, in order: one may change the workspace for
// the ones after it.
async function runExample(example, dir, { env, version, run: runOne }) {
  await mkdir(dir, { recursive: true });
  await writeWorkspace(example, dir, version);
  if (example.git) {
    const { exit, output } = await runCommand(
      "git init -q . && git add -A && git -c user.name=x -c user.email=x@example.com commit -qm init",
      dir,
      env,
    );
    if (exit !== 0) throw new Error(`git setup failed: ${output}`);
  }
  const results = [];
  for (const run of example.runs) {
    await applyEdit(run, dir);
    const { output, exit } = await runOne(run.cmd, dir, env);
    results.push({ output: tidy(output, dir), exit });
  }
  return results;
}

async function checkExample(example, { root, env, version, terminal }) {
  const [ci, tty] = await Promise.all([
    runExample(example, join(root, "ci", example.slug), { env, version, run: runCommand }),
    terminal && example.terminal !== false
      ? runExample(example, join(root, "terminal", example.slug), {
        env,
        version,
        run: (cmd, cwd) => runInTerminal(cmd, { cwd, env, timeout: TIMEOUT_MS }),
      })
      : null,
  ]);
  // Each pass has its own times, so each side of each pass numbers its own.
  const [wantCi, gotCi, wantTty, gotTty, asCi] = Array.from({ length: 5 }, createNormalizer);
  const problems = [];
  const results = [];
  example.runs.forEach((run, i) => {
    const shown = run.output.split("\n").some((l) => SUMMARY.test(l));
    const actual = splitSummary(ci[i].output, shown);
    const parts = [];
    const compare = (title, want, got) => {
      if (want !== got) parts.push(`${title && `      ${title}:\n`}${diff(want, got)}`);
    };
    const compareExit = (title, got) => {
      const want = run.exit ?? 0;
      if (want !== got) parts.push(`      ${title}: page expects ${want}, got ${got}`);
    };
    compareExit("exit code", ci[i].exit);
    const ciText = gotCi(actual.output);
    compare("", wantCi(run.output), ciText);
    compare("summary (not shown on the page)", run.summary ?? "", actual.summary);
    if (tty) {
      const text = shown ? tty[i].output : dropDone(tty[i].output);
      const got = gotTty(text);
      compareExit("exit code in a terminal", tty[i].exit);
      compare("in a terminal", wantTty(run.terminal ?? run.output), got);
      if (asCi(text) !== ciText) actual.terminal = text;
    } else if (run.terminal !== undefined) {
      actual.terminal = run.terminal;
    }
    results.push({ ...actual, exit: ci[i].exit });
    if (parts.length) {
      problems.push([`    $ ${run.cmd.replaceAll("\n", "\n      ")}`, ...parts].join("\n"));
    }
  });
  for (const result of results) {
    if (tty && result.terminal !== undefined) {
      result.terminal = useValuesOf(gotCi, asCi, result.terminal);
    }
  }
  return { problems, results };
}

async function loadExamples() {
  const names = (await readdir(EXAMPLES)).filter((f) => /^\d+-.*\.json$/.test(f)).sort();
  const examples = await Promise.all(names.map(async (name) => {
    const path = join(EXAMPLES, name);
    return { path, ...JSON.parse(await readFile(path, "utf8")) };
  }));
  const index = JSON.parse(await readFile(join(EXAMPLES, "index.json"), "utf8"));
  const listed = index.groups.flatMap((g) => g.slugs).join("\n");
  const present = examples.map((e) => e.slug).join("\n");
  if (listed !== present) {
    throw new Error(`index.json and the example files disagree:\n${diff(listed, present)}`);
  }
  return examples;
}

// Resolve heph, and give the examples a directory holding only it to put first
// on PATH, so they run this one whatever its file is called.
async function findHeph(root) {
  const wanted = process.env.HEPH_BIN
    ?? spawnSync("bash", ["-c", "command -v heph"], { encoding: "utf8" }).stdout.trim();
  if (!wanted) throw new Error("heph is not on PATH. Install it, or set HEPH_BIN.");
  const bin = await realpath(resolve(wanted));
  const binDir = join(root, "bin");
  await mkdir(binDir);
  await symlink(bin, join(binDir, "heph"));
  const res = spawnSync(bin, ["version", "--json"], {
    encoding: "utf8", cwd: root, env: exampleEnv(binDir),
  });
  if (res.status !== 0) throw new Error(`${bin} version --json failed: ${res.stderr || res.error}`);
  return { bin, binDir, version: JSON.parse(res.stdout).version };
}

function has(tool) {
  return spawnSync("bash", ["-c", `command -v ${tool}`]).status === 0;
}

async function main() {
  const args = process.argv.slice(2);
  const update = args.includes("--update");
  const keep = args.includes("--keep");
  const unknown = args.find((a) => a.startsWith("-") && !["--update", "--keep"].includes(a));
  if (unknown) throw new Error(`unknown option ${unknown}`);
  const slugs = args.filter((a) => !a.startsWith("-"));

  let examples = await loadExamples();
  const missing = slugs.find((s) => !examples.some((e) => e.slug === s));
  if (missing) throw new Error(`no example named ${missing}`);
  if (slugs.length) examples = examples.filter((e) => slugs.includes(e.slug));

  // realpath: on macOS the temp directory is a symlink, and heph prints the target.
  const root = await realpath(await mkdtemp(join(tmpdir(), "by-example-")));
  const failed = [];
  const skipped = [];
  let updated = 0;
  try {
    const { bin, binDir, version } = await findHeph(root);
    console.log(`Checking ${examples.length} examples with heph ${version} (${bin})\n`);
    const env = exampleEnv(binDir);
    // Skipping is a convenience on a laptop. In CI it would hide a difference.
    const terminal = has("script");
    if (!terminal) {
      if (process.env.CI) throw new Error("the `script` program is needed to run heph in a terminal");
      console.log("Not checking what heph prints in a terminal: it needs the `script` program.\n");
    }
    const queue = [...examples];
    const worker = async () => {
      for (let example = queue.shift(); example; example = queue.shift()) {
        const lacks = (example.requires ?? []).filter((t) => !has(t));
        if (lacks.length) {
          skipped.push(example.slug);
          console.log(`  - ${example.slug}: not checked, needs ${lacks.join(", ")}`);
          continue;
        }
        const { problems, results } = await checkExample(example, {
          root, env, version, terminal,
        })
          .catch((err) => ({ problems: [`    ${err.message}`], results: null }));
        if (!problems.length) {
          console.log(`  ✓ ${example.slug}`);
        } else if (update && results) {
          const { path, ...data } = example;
          // The whole example, not only the runs that differ: they show the
          // same times and hashes as their neighbours.
          data.runs = data.runs.map(({ note, edit, cmd }, i) => {
            const { output, terminal: tty, summary, exit } = results[i];
            return {
              note,
              ...(edit && { edit }),
              cmd,
              output,
              ...(tty !== undefined && { terminal: tty }),
              ...(summary && { summary }),
              ...(exit !== 0 && { exit }),
            };
          });
          await writeFile(path, `${JSON.stringify(data, null, 2)}\n`);
          updated += 1;
          console.log(`  ↻ ${example.slug}: updated`);
        } else {
          failed.push(example.slug);
          console.log(`  ✗ ${example.slug}\n${problems.join("\n")}\n`);
        }
      }
    };
    const jobs = Math.max(1, Math.min(4, Math.floor(availableParallelism() / 2)));
    await Promise.all(Array.from({ length: jobs }, worker));
  } finally {
    if (keep) console.log(`\nWorkspaces kept in ${root}`);
    else await removeWorkspace(root);
  }

  const passed = examples.length - failed.length - skipped.length - updated;
  console.log(`\n${passed} match, ${failed.length} differ, ${skipped.length} not checked${update ? `, ${updated} updated` : ""}`);
  if (failed.length) {
    console.log('"-" is what the page shows, "+" is what heph printed. If heph is right, run');
    console.log(`  check-by-example --update ${failed.join(" ")}\nand review the diff.`);
  }
  // Skipping is a convenience on a laptop. In CI it would hide an example.
  if (failed.length || (skipped.length && process.env.CI)) process.exitCode = 1;
}

main().catch((err) => {
  console.error(`error: ${err.message}`);
  process.exitCode = 1;
});
