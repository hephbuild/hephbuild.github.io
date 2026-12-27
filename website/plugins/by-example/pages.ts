import { createHash } from 'node:crypto';
import {
  mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync,
} from 'node:fs';
import path from 'node:path';
import type { SidebarsConfig } from '@docusaurus/plugin-content-docs';
import { GITHUB_DOCS_URL } from '../../src/constants';
import {
  fileContent, loadExamples, loadIndex, type Example, type ExampleIndex,
} from './examples';

/** Generated and gitignored. The docs plugin picks the pages up like any other. */
export const PAGES_DIR = path.join(__dirname, '..', '..', 'docs', 'by-example');

export const WORKSPACE_HEADING = 'The workspace';
export const RUN_HEADING = 'Run it';
export const GIT_NOTE = 'The workspace must be a git repository. Run `git init && git add -A` in it first.';

function fence(lang: string, code: string, title?: string): string {
  const longest = Math.max(2, ...(code.match(/`+/g) ?? []).map((t) => t.length));
  const ticks = '`'.repeat(longest + 1);
  return `${ticks}${lang}${title ? ` title="${title}"` : ''}\n${code}\n${ticks}`;
}

function frontMatter(fields: Record<string, string | boolean>): string {
  const lines = Object.entries(fields).map(([k, v]) => `${k}: ${JSON.stringify(v)}`);
  return `---\n${lines.join('\n')}\n---`;
}

/**
 * Plain Markdown: what agents and the search index read. For people, ./remark.ts
 * swaps the body of the two main sections for the annotated layout.
 */
function examplePage(example: Example): string {
  const files = example.files.flatMap((file) => {
    const notes = file.segments.map((s) => s.note).filter(Boolean);
    return [
      ...(notes.length > 1 ? [notes.map((n) => `- ${n}`).join('\n')] : notes),
      ...(file.mode === 'x' ? [`\`${file.path}\` must be executable.`] : []),
      fence(file.lang, fileContent(file), file.path),
    ];
  });
  const runs = example.runs.flatMap((run) => [
    run.note,
    fence('bash', run.cmd),
    ...(run.output ? [fence('text', run.output, 'Output')] : []),
    ...(run.exit ? [`The exit code is ${run.exit}.`] : []),
  ]);
  return [
    frontMatter({
      title: example.title,
      description: example.idea.replaceAll('`', ''),
      hide_table_of_contents: true,
      custom_edit_url: `${GITHUB_DOCS_URL}/tree/main/website/by-example/${example.source}`,
      // ./remark.ts reads more than this page shows, so a change there has to
      // change the page too, or the bundler would reuse its cached version.
      example_digest: createHash('sha256').update(JSON.stringify(example)).digest('hex').slice(0, 12),
    }),
    `# ${example.title}`,
    example.intro,
    `## ${WORKSPACE_HEADING}`,
    ...files,
    `## ${RUN_HEADING}`,
    ...(example.git ? [GIT_NOTE] : []),
    ...runs,
    '## Remember',
    example.takeaway,
    '## Read next',
    example.see.map((s) => `- [${s.title}](${s.path})`).join('\n'),
  ].join('\n\n').concat('\n');
}

function overviewPage(index: ExampleIndex, examples: Example[]): string {
  const numbers = new Map(examples.map((e, i) => [e.slug, { ...e, n: i + 1 }]));
  return [
    frontMatter({
      title: 'Heph by example',
      description: 'Learn heph one idea at a time, with complete workspaces to run and their real output.',
      hide_table_of_contents: true,
      custom_edit_url: `${GITHUB_DOCS_URL}/tree/main/website/by-example/index.json`,
    }),
    '# Heph by example',
    index.thesis,
    'To follow along, [install heph](/docs/getting-started) and paste each page\'s files into an '
      + 'empty directory. The output shown is what heph really printed. Hashes and times will differ '
      + 'on your machine.',
    ...index.groups.flatMap((group) => [
      `## ${group.label}`,
      group.slugs.map((slug) => {
        const e = numbers.get(slug);
        if (!e) throw new Error(`by-example/index.json lists "${slug}", which has no example file`);
        return `${e.n}. [${e.title}](/docs/by-example/${slug}): ${e.idea}`;
      }).join('\n'),
    ]),
  ].join('\n\n').concat('\n');
}

/** Writes the pages. Leaves one that didn't change alone, so a dev server doesn't rebuild it. */
export function writePages(): void {
  const examples = loadExamples();
  const pages = new Map([
    ['index.md', overviewPage(loadIndex(), examples)],
    ...examples.map((e) => [`${e.slug}.md`, examplePage(e)] as const),
  ]);
  mkdirSync(PAGES_DIR, { recursive: true });
  const present = new Set(readdirSync(PAGES_DIR));
  present.forEach((name) => {
    if (!pages.has(name)) rmSync(path.join(PAGES_DIR, name));
  });
  pages.forEach((content, name) => {
    const file = path.join(PAGES_DIR, name);
    if (!present.has(name) || readFileSync(file, 'utf8') !== content) writeFileSync(file, content);
  });
}

/** The section's own sidebar: the examples in order, under their groups. */
export function byExampleSidebar(): SidebarsConfig[string] {
  return [
    { type: 'doc', id: 'by-example/index', label: 'Overview' },
    ...loadIndex().groups.map((group) => ({
      type: 'category' as const,
      label: group.label,
      collapsible: false,
      items: group.slugs.map((slug) => `by-example/${slug}`),
    })),
  ];
}
