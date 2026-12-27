import path from 'node:path';
import { loadExamples, type Example } from './examples';
import {
  GIT_NOTE, PAGES_DIR, RUN_HEADING, WORKSPACE_HEADING,
} from './pages';

/** As much of a Markdown syntax tree as this needs. */
interface Node {
  type: string;
  value?: string;
  children?: Node[];
  [key: string]: unknown;
}

type Attributes = Record<string, string | undefined>;

function element(name: string, attributes: Attributes, children: Node[]): Node {
  return {
    type: 'mdxJsxFlowElement',
    name,
    attributes: Object.entries(attributes)
      .filter(([, value]) => value !== undefined)
      .map(([key, value]) => ({ type: 'mdxJsxAttribute', name: key, value })),
    children,
  };
}

function headingText(node: Node): string | undefined {
  return node.type === 'heading' && node.depth === 2 ? node.children?.[0]?.value : undefined;
}

/** Swaps what follows a level 2 heading, up to the next one. */
function replaceSection(tree: Node, heading: string, body: Node[]): void {
  const nodes = tree.children ?? [];
  const at = nodes.findIndex((n) => headingText(n) === heading);
  if (at < 0) throw new Error(`by-example: no "${heading}" section`);
  const next = nodes.findIndex((n, i) => i > at && headingText(n) !== undefined);
  nodes.splice(at + 1, (next < 0 ? nodes.length : next) - at - 1, ...body);
}

/**
 * Turns a generated page (see ./pages.ts) into the layout people see: each note
 * beside the lines or the command it is about. The notes stay Markdown, so their
 * links are checked like those of any other page.
 */
export default function remarkByExample(this: { parse: (text: string) => Node }) {
  const note = (text: string) => element('ExampleNote', {}, text ? this.parse(text).children ?? [] : []);

  const files = (example: Example) => example.files.map((file) => element('ExampleFile', {
    path: file.path,
    lang: file.lang,
    executable: file.mode === 'x' ? 'true' : undefined,
    segments: JSON.stringify(file.segments.map((s) => s.code)),
  }, file.segments.map((s) => note(s.note))));

  const runs = (example: Example) => element('ExampleRuns', {}, example.runs.map((run) => element('ExampleRun', {
    cmd: run.cmd,
    ci: run.output,
    terminal: run.terminal,
  }, [note(run.note)])));

  return (tree: Node, file: { path: string }) => {
    if (path.dirname(file.path) !== PAGES_DIR) return;
    const slug = path.basename(file.path, '.md');
    const example = loadExamples().find((e) => e.slug === slug);
    if (!example) return; // the overview
    const before = example.git ? this.parse(GIT_NOTE).children ?? [] : [];
    replaceSection(tree, WORKSPACE_HEADING, files(example));
    replaceSection(tree, RUN_HEADING, [...before, runs(example)]);
  };
}
