import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

/** website/by-example: the only source of the pages, run for real by `check-by-example`. */
export const EXAMPLES_DIR = path.join(__dirname, '..', '..', 'by-example');

export interface ExampleFile {
  path: string;
  lang: string;
  /** `x`: the file must be executable. */
  mode?: string;
  /** Joined with newlines, the segments are the exact file. */
  segments: { note: string; code: string }[];
}

export interface ExampleRun {
  note: string;
  cmd: string;
  /** What heph prints without a terminal, as in CI or for an agent. */
  output: string;
  /** What it prints in a terminal, when that is different. */
  terminal?: string;
  exit?: number;
}

export interface Example {
  /** File name, such as `01-hello-world.json`. */
  source: string;
  slug: string;
  title: string;
  idea: string;
  intro: string;
  /** The workspace must be a git repository. */
  git?: boolean;
  files: ExampleFile[];
  runs: ExampleRun[];
  takeaway: string;
  see: { title: string; path: string }[];
}

export interface ExampleIndex {
  thesis: string;
  groups: { label: string; slugs: string[] }[];
}

function readJson<T>(file: string): T {
  return JSON.parse(readFileSync(path.join(EXAMPLES_DIR, file), 'utf8')) as T;
}

export function loadIndex(): ExampleIndex {
  return readJson<ExampleIndex>('index.json');
}

/** Every example, in reading order. */
export function loadExamples(): Example[] {
  return readdirSync(EXAMPLES_DIR)
    .filter((f) => /^\d+-.*\.json$/.test(f))
    .sort()
    .map((source) => ({ ...readJson<Omit<Example, 'source'>>(source), source }));
}

export function fileContent(file: ExampleFile): string {
  return file.segments.map((s) => s.code).join('\n').replace(/\n+$/, '');
}
