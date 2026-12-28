import path from 'node:path';
import {
  fileContent, loadExamples, loadIndex, type Example,
} from './examples';
import {
  GIT_NOTE, PAGES_DIR, RUN_HEADING, SEE_HEADING, TAKEAWAY_HEADING, WORKSPACE_HEADING,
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

/** Swaps what follows a level 2 heading, up to the next one, and the heading unless it is kept. */
function replaceSection(
  tree: Node,
  heading: string,
  replace: (body: Node[]) => Node[],
  keepHeading = false,
): void {
  const nodes = tree.children ?? [];
  const at = nodes.findIndex((n) => headingText(n) === heading);
  if (at < 0) throw new Error(`by-example: no "${heading}" section`);
  const next = nodes.findIndex((n, i) => i > at && headingText(n) !== undefined);
  const end = next < 0 ? nodes.length : next;
  const start = keepHeading ? at + 1 : at;
  nodes.splice(start, end - start, ...replace(nodes.slice(at + 1, end)));
}

/** "[Title](path): idea" becomes the title with the idea under it. */
function splitIdea(item: Node): void {
  const paragraph = item.children?.[0];
  const [link, ...idea] = paragraph?.children ?? [];
  if (!paragraph || link?.type !== 'link' || !idea[0]?.value?.startsWith(': ')) {
    throw new Error('by-example: an entry of the overview is not "[Title](path): idea"');
  }
  idea[0].value = idea[0].value.slice(2);
  paragraph.children = [link, {
    type: 'mdxJsxTextElement', name: 'span', attributes: [], children: idea,
  }];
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

  const run = (r: Example['runs'][number], notes = true) => element('ExampleRun', {
    cmd: r.cmd,
    ci: r.output,
    terminal: r.terminal,
  }, notes ? [note(r.note)] : []);

  const overview = (nodes: Node[], first: Example): Node[] => {
    const at = nodes.findIndex((n) => headingText(n) !== undefined);
    const groups: Node[][] = [];
    nodes.slice(at).forEach((n) => {
      if (n.type === 'list') n.children?.forEach(splitIdea);
      if (headingText(n) !== undefined) groups.push([]);
      groups[groups.length - 1]?.push(n);
    });
    // A taste of the first example: its BUILD file, in one piece, and a run that prints something.
    const build = first.files.filter((f) => f.path === 'BUILD').map((f) => element('ExampleFile', {
      path: f.path, lang: f.lang, segments: JSON.stringify([fileContent(f)]),
    }, []));
    const shown = first.runs.find((r) => r.output);
    return [
      element('ExampleHero', { startTitle: first.title, startPath: `/docs/by-example/${first.slug}` }, [
        element('div', {}, nodes.slice(0, at)),
        element('div', {}, [...build, ...(shown ? [run(shown, false)] : [])]),
      ]),
      element('ExampleToc', {}, groups.map((g) => element('section', {}, g))),
    ];
  };

  return (tree: Node, file: { path: string }) => {
    if (path.dirname(file.path) !== PAGES_DIR) return;
    const slug = path.basename(file.path, '.md');
    const examples = loadExamples();
    const nodes = tree.children ?? [];
    if (slug === 'index') {
      const [first] = examples;
      if (first) nodes.splice(0, nodes.length, ...overview([...nodes], first));
      return;
    }
    const example = examples.find((e) => e.slug === slug);
    if (!example) throw new Error(`by-example: no example for ${file.path}`);
    const group = loadIndex().groups.find((g) => g.slugs.includes(slug))?.label;
    replaceSection(tree, WORKSPACE_HEADING, () => [element('ExampleFiles', {}, files(example))]);
    replaceSection(tree, RUN_HEADING, () => [
      ...(example.git ? this.parse(GIT_NOTE).children ?? [] : []),
      element('ExampleRuns', {
        views: example.runs.some((r) => r.terminal !== undefined) ? 'true' : undefined,
      }, example.runs.map((r) => run(r))),
    ], true);
    replaceSection(tree, TAKEAWAY_HEADING, (body) => [element('ExampleTakeaway', {}, body)]);
    replaceSection(tree, SEE_HEADING, (body) => [element('ExampleSee', {}, body)]);
    nodes.splice(nodes.findIndex((n) => n.type === 'heading'), 0, element('ExampleTrail', { group }, []));
  };
}
