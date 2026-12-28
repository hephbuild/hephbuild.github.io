// Runs a command in a terminal, and gives back what is left on screen when it
// ends. heph shows a live dashboard in a terminal: the raw bytes are mostly
// frames it erased again, so they are played on a screen here.

import { execFileSync, spawn } from "node:child_process";
import { closeSync, constants, mkdtempSync, openSync, rmSync, writeSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const ROWS = 200;
// Wide enough that heph wraps no line of an example.
const COLS = 200;

// The part of a terminal that heph uses: text, moving the cursor, erasing, and
// scrolling a region.
// Lines don't wrap, so a long one stays the one line a reader would copy.
class Screen {
  rows = [[]];

  y = 0;

  x = 0;

  // The rows that scroll, first and last.
  region = [0, ROWS - 1];

  pending = "";

  // `reply` answers the program when it asks where the cursor is.
  constructor(reply) {
    this.reply = reply;
  }

  write(text) {
    const input = this.pending + text;
    let i = 0;
    while (i < input.length) {
      const c = input[i];
      if (c === "\x1b") {
        const rest = input.slice(i);
        // CSI, OSC, then two-character sequences.
        // eslint-disable-next-line no-control-regex
        const m = /^\x1b(?:\[([?<>=]?)([0-9;]*)[ -/]*([@-~])|\][^\x07\x1b]*(?:\x07|\x1b\\)|[^[\]])/.exec(rest);
        if (!m) break; // the rest hasn't arrived yet
        if (m[3]) this.control(m[1], m[2], m[3]);
        i += m[0].length;
      } else {
        const char = String.fromCodePoint(input.codePointAt(i));
        this.put(char);
        i += char.length;
      }
    }
    this.pending = input.slice(i);
  }

  put(char) {
    if (char === "\r") this.x = 0;
    else if (char === "\n") this.y += 1;
    else if (char === "\b") this.x = Math.max(0, this.x - 1);
    else if (char === "\t") this.x = (Math.floor(this.x / 8) + 1) * 8;
    else if (char >= " ") {
      this.row()[this.x] = char;
      this.x += 1;
    }
  }

  row() {
    while (this.rows.length <= this.y) this.rows.push([]);
    return this.rows[this.y];
  }

  control(prefix, params, final) {
    if (prefix) return; // modes, such as hiding the cursor
    const [a, b] = params.split(";").map(Number);
    const by = a || 1;
    if (final === "H") {
      this.y = by - 1;
      this.x = (b || 1) - 1;
    } else if (final === "A") this.y = Math.max(0, this.y - by);
    else if (final === "B") this.y += by;
    else if (final === "C") this.x += by;
    else if (final === "D") this.x = Math.max(0, this.x - by);
    else if (final === "G") this.x = by - 1;
    else if (final === "K") {
      if (a === 2) this.rows[this.y] = [];
      else if (!a) this.row().length = Math.min(this.row().length, this.x);
    } else if (final === "J") {
      if (a === 2) this.rows = [[]];
      else if (!a) {
        this.row().length = Math.min(this.row().length, this.x);
        this.rows.length = this.y + 1;
      }
    } else if (final === "r") {
      this.region = [by - 1, (b || ROWS) - 1];
      this.y = 0;
      this.x = 0;
    } else if (final === "S") this.scroll(-by);
    else if (final === "T") this.scroll(by);
    else if (final === "n" && a === 6) this.reply(`\x1b[${this.y + 1};${this.x + 1}R`);
  }

  // Moves the region's rows down by `n`, or up when negative, and blanks the rest.
  scroll(n) {
    const [first, last] = this.region;
    while (this.rows.length <= last) this.rows.push([]);
    const rows = this.rows.slice(first, last + 1);
    for (let i = 0; i < rows.length; i += 1) this.rows[first + i] = rows[i - n] ?? [];
  }

  text() {
    return this.rows.map((r) => Array.from(r, (c) => c ?? " ").join("").trimEnd()).join("\n");
  }
}

export function runInTerminal(cmd, { cwd, env, timeout }) {
  return new Promise((done) => {
    // The pager and the columns of `ls` are not what an example is about.
    const setup = `stty rows ${ROWS} cols ${COLS}; ls() { command ls -1 "$@"; }`;
    const script = process.platform === "darwin"
      ? 'script -q /dev/null bash -c "$CMD" < <(exec cat "$INPUT")'
      : 'exec script -qec "$CMD" /dev/null < "$INPUT"';
    // script wants a pipe or a terminal as its input, and Node gives a socket. On
    // Linux it never ends once its input has, nor with a second child of its own,
    // such as a cat. So: a named pipe, held open for reading and writing. The
    // script of macOS refuses a named pipe, but is fine with a cat.
    const dir = mkdtempSync(join(tmpdir(), "terminal-"));
    const fifo = join(dir, "input");
    execFileSync("mkfifo", [fifo]);
    // eslint-disable-next-line no-bitwise
    const input = openSync(fifo, constants.O_RDWR | constants.O_NONBLOCK);
    let open = true;
    const cleanUp = () => {
      if (!open) return;
      open = false;
      closeSync(input);
      rmSync(dir, { recursive: true, force: true });
    };
    const child = spawn("bash", ["-c", script], {
      cwd,
      env: {
        ...env, SHELL: "/bin/bash", TERM: "xterm-256color", GIT_PAGER: "cat", CMD: `${setup}\n${cmd}`, INPUT: fifo,
      },
      stdio: ["ignore", "pipe", "pipe"],
      detached: true,
    });
    const screen = new Screen((s) => open && writeSync(input, s));
    const decoder = new TextDecoder();
    let note = "";
    const read = (d) => screen.write(decoder.decode(d, { stream: true }));
    child.stdout.on("data", read);
    child.stderr.on("data", read);
    const kill = () => {
      try {
        process.kill(-child.pid, "SIGKILL");
      } catch { /* already gone */ }
    };
    const timer = setTimeout(() => {
      note = `\n[no result after ${timeout / 1000}s]`;
      kill();
    }, timeout);
    child.on("error", (err) => {
      clearTimeout(timer);
      cleanUp();
      done({ output: String(err), exit: -1 });
    });
    child.on("exit", () => {
      clearTimeout(timer);
      cleanUp();
    });
    child.on("close", (code) => {
      done({ output: screen.text() + note, exit: code ?? -1 });
    });
  });
}
