import type { Config } from '@docusaurus/types';
import type * as Preset from '@docusaurus/preset-classic';
import type { PrismTheme } from 'prism-react-renderer';
import { GITHUB_DOCS_URL, GITHUB_URL } from './src/constants';
import { ogDocs, ogPages } from './src/og/render';
import remarkByExample from './plugins/by-example/remark';

/**
 * Code colors, for every code block and for By example. They are variables
 * (`--code-*` in src/css/custom.css), so one theme serves both color modes.
 */
const blueprintCode: PrismTheme = {
  plain: { color: 'var(--ink)', backgroundColor: 'var(--code-well)' },
  styles: [
    { types: ['comment', 'prolog', 'cdata'], style: { color: 'var(--muted)', fontStyle: 'italic' } },
    { types: ['keyword', 'builtin', 'boolean', 'important'], style: { color: 'var(--code-word)' } },
    { types: ['string', 'char', 'attr-value', 'inserted', 'url'], style: { color: 'var(--code-string)' } },
    { types: ['number', 'constant', 'symbol'], style: { color: 'var(--code-number)' } },
    { types: ['key', 'atrule', 'property', 'attr-name', 'rule', 'tag', 'selector'], style: { color: 'var(--ac)' } },
    { types: ['function', 'class-name'], style: { color: 'var(--ac)' } },
    { types: ['deleted'], style: { color: 'var(--danger)' } },
  ],
};

/** Old docs URL → where its content lives now. */
const redirects = Object.entries({
  'first-build': '/docs/by-example/hello-world',
  'consuming-outputs': '/docs/concepts/targets',
  matrices: '/docs/plugins/buildfile-matrix',
  validate: '/docs/reference/validate',
  'formatting-build-files': '/docs/plugins/buildfile-checks',
  'checking-build-files': '/docs/plugins/buildfile-checks',
  'remote-cache': '/docs/concepts/remote-cache',
  'inspecting-builds': '/docs/reference/inspecting',
  'failure-outputs': '/docs/concepts/failures',
  sessions: '/docs/concepts/sessions',
  entrypoints: '/docs/concepts/entrypoints',
  'attached-targets': '/docs/concepts/attached-targets',
  'editor-setup': '/docs/editor-setup',
  'claude-code-plugin': '/docs/guides/agents',
}).map(([page, to]) => ({ from: `/docs/guides/${page}`, to }));

const config: Config = {
  title: 'heph',
  tagline: 'The runtime for your repo.',
  favicon: 'img/favicon.svg',

  // User/organization GitHub Pages site → served from the domain root.
  url: 'https://hephbuild.github.io',
  baseUrl: '/',
  organizationName: 'hephbuild',
  projectName: 'hephbuild.github.io',
  trailingSlash: false,

  onBrokenLinks: 'throw',

  future: {
    // Rspack, SWC and Lightning CSS instead of webpack, Babel and cssnano.
    faster: {
      rspackBundler: true,
      rspackPersistentCache: true,
      swcJsLoader: true,
      swcJsMinimizer: true,
      lightningCssMinimizer: true,
      mdxCrossCompilerCache: true,
      ssgWorkerThreads: true,
      gitEagerVcs: true,
      // Off: it writes `href=/>`, which the OpenGraph plugin then rewrites to an
      // empty `href`, breaking the logo's link in the static pages.
      swcHtmlMinimizer: false,
    },
    // Needed by the static-page worker threads that `faster` turns on.
    v4: { removeLegacyPostBuildHeadAttribute: true },
  },

  plugins: [
    // By example: writes docs/by-example from by-example/*.json. The remark
    // plugin given to the docs preset below lays those pages out.
    './plugins/by-example/index.ts',
    // Pages that moved keep their old URL. The browser carries the #anchor over.
    ['@docusaurus/plugin-client-redirects', { redirects }],
    // Local hybrid search. Docs are chunked and embedded at build time; the
    // browser runs BM25 and vector similarity together over a static index, with
    // the model served from this origin — no search backend, no third party.
    // The navbar field it renders is styled in src/css/custom.css.
    './plugins/orama-search/index.ts',
    // The /playground VM's root file system and Alpine packages, written to
    // static/playground/ at build time so the VM needs nothing off-site.
    './plugins/playground-vm/index.ts',
    // Blueprint OpenGraph cards, rendered per-page at build time (postBuild)
    // via Satori. PNGs land in build/img/og/ and the og:image / twitter:image
    // meta tags are rewritten to absolute URLs under `url`. See src/og/render.ts.
    [
      '@kas-tle/docusaurus-og',
      {
        path: 'img/og',
        imageRenderers: {
          'docusaurus-plugin-content-docs': ogDocs,
          'docusaurus-plugin-content-pages': ogPages,
        },
      },
    ],
    // Generates /llms.txt (link index) and /llms-full.txt (full docs corpus)
    // at build time, following the llmstxt.org standard so LLMs can ingest the
    // docs. Build-only — does not run under the dev server.
    [
      'docusaurus-plugin-llms',
      {
        docsDir: 'docs',
        // The site root is bespoke marketing chrome; only the docs are useful
        // as an LLM corpus.
        includeBlog: false,
        title: 'heph',
        description: 'heph is the runtime for your repo: the same commands and the same tools for people, agents and CI.',
        // Also emit a per-page .md alongside each route (e.g. /docs/intro.md),
        // so an LLM (or a human) can fetch the raw markdown of any single page.
        generateMarkdownFiles: true,
        // Strip MDX `import` statements (component imports) from the output —
        // they're build-time JSX plumbing, noise in an LLM corpus.
        excludeImports: true,
      },
    ],
  ],

  markdown: {
    hooks: {
      onBrokenMarkdownLinks: 'warn',
    },
  },

  i18n: {
    defaultLocale: 'en',
    locales: ['en'],
  },

  presets: [
    [
      'classic',
      {
        docs: {
          sidebarPath: './sidebars.ts',
          routeBasePath: 'docs',
          beforeDefaultRemarkPlugins: [remarkByExample],
          editUrl: `${GITHUB_DOCS_URL}/tree/main/`,
        },
        blog: false,
        theme: {
          customCss: './src/css/custom.css',
        },
      } satisfies Preset.Options,
    ],
  ],

  themeConfig: {
    // Follows the system until the reader picks a theme. The dark palette is in
    // @heph/uikit's tokens.css.
    colorMode: {
      defaultMode: 'light',
      respectPrefersColorScheme: true,
    },
    navbar: {
      title: 'heph',
      logo: {
        alt: 'heph',
        src: 'img/logo.svg',
        srcDark: 'img/logo-dark.svg',
      },
      items: [
        {
          to: '/docs', label: 'Docs', position: 'left', activeBaseRegex: '^/docs(?!/by-example)',
        },
        { to: '/docs/by-example', label: 'By example', position: 'left' },
        { to: '/playground', label: 'Playground', position: 'left' },
        // Search sits left, right after the wordmark — the blueprint DocTopNav
        // search field. (Without an explicit item Docusaurus auto-appends it to
        // the right; we want the kit's position.)
        { type: 'search', position: 'left' },
        {
          href: GITHUB_URL, label: 'Source', position: 'right', className: 'navbar-source',
        },
      ],
    },
    footer: {
      style: 'light',
      links: [
        {
          title: 'Docs',
          items: [
            { label: 'Quickstart', to: '/docs' },
            { label: 'Targets', to: '/docs/concepts/targets' },
            { label: 'Reproducibility', to: '/docs/concepts/reproducibility' },
            { label: 'CLI reference', to: '/docs/reference/cli' },
          ],
        },
        {
          title: 'Project',
          items: [
            { label: 'GitHub', href: GITHUB_URL },
          ],
        },
      ],
      copyright: `© ${new Date().getFullYear()} heph`,
    },
    prism: {
      theme: blueprintCode,
      darkTheme: blueprintCode,
      additionalLanguages: ['bash', 'python', 'yaml', 'json', 'makefile', 'docker'],
    },
  } satisfies Preset.ThemeConfig,
};

export default config;
