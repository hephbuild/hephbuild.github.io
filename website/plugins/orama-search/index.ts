/**
 * Local hybrid search — the build step.
 *
 * Docs are chunked at their headings, embedded once at build time, quantised to
 * int8 and written to `static/search/index.json`. The embedding model and the
 * ONNX WebAssembly runtime are copied next to it, so the browser fetches
 * everything from this origin: no search backend, no CDN, no third party. The
 * matching client half lives in `theme/SearchBar`.
 *
 * Embeddings are cached twice: the index against a digest of the corpus +
 * settings, so a rebuild that did not touch the docs skips the model entirely,
 * and each vector against its own text, so an edit only re-embeds its chunks.
 */
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { LoadContext, Plugin } from '@docusaurus/types';
import { chunkMarkdown } from './markdown';
import { quantize, type QuantizedVector } from './shared/quantize';
import { SEARCH_INDEX_VERSION, type SearchChunk, type SearchIndexFile } from './shared/types';

export interface OramaSearchOptions {
  /**
   * Hugging Face id of a sentence-embedding model with ONNX weights. Anything
   * with an `onnx/model_quantized.onnx` works; `dim` must match its width.
   */
  model?: string;
  /** Embedding width of `model`. */
  dim?: number;
}

const DEFAULTS = {
  // 23 MB quantised, 384 dimensions. Every visitor who searches pays for this
  // download, so it is deliberately the small end of the useful range — a
  // stronger model like Xenova/gte-small costs 34 MB for a modest gain.
  model: 'Xenova/all-MiniLM-L6-v2',
  dim: 384,
} satisfies Required<OramaSearchOptions>;

/** Everything transformers.js needs to run a text model offline. */
const MODEL_FILES = [
  'config.json',
  'tokenizer.json',
  'tokenizer_config.json',
  'onnx/model_quantized.onnx',
];

const HF_ENDPOINT = 'https://huggingface.co';

/** Where the generated assets land, relative to `static/`. */
const OUT_DIR = 'search';

interface DocEntry {
  title: string;
  permalink: string;
  source: string;
}

/** Pulls the current docs version out of the docs plugin's loaded content. */
function collectDocs(allContent: Record<string, Record<string, unknown>>): DocEntry[] {
  const docsPlugin = allContent['docusaurus-plugin-content-docs'] ?? {};

  return Object.values(docsPlugin).flatMap((instance) => {
    const versions = (instance as { loadedVersions?: unknown[] } | undefined)?.loadedVersions ?? [];
    const current = versions.filter((v) => (v as { isLast?: boolean }).isLast !== false);
    return current.flatMap((version) => (version as { docs?: DocEntry[] }).docs ?? []);
  });
}

/** Downloads a model file once; later builds reuse the cache directory. */
async function fetchModelFile(model: string, file: string, cacheDir: string): Promise<string> {
  const target = path.join(cacheDir, model, file);
  if (existsSync(target)) return target;

  const url = `${HF_ENDPOINT}/${model}/resolve/main/${file}`;
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`orama-search: cannot download ${url} — HTTP ${response.status}`);
  }

  await fs.mkdir(path.dirname(target), { recursive: true });
  await fs.writeFile(target, Buffer.from(await response.arrayBuffer()));
  return target;
}

/** Walks up from `from` until it finds `node_modules/<pkg>` (npm workspaces
 *  hoist to the repo root, but a nested install must keep working). */
function resolvePackageDir(from: string, pkg: string): string {
  let dir = from;
  for (;;) {
    const candidate = path.join(dir, 'node_modules', pkg);
    if (existsSync(candidate)) return candidate;
    const parent = path.dirname(dir);
    if (parent === dir) throw new Error(`orama-search: cannot locate ${pkg} from ${from}`);
    dir = parent;
  }
}

async function copyModelAssets(model: string, cacheDir: string, outDir: string): Promise<void> {
  await Promise.all(MODEL_FILES.map(async (file) => {
    const source = await fetchModelFile(model, file, cacheDir);
    const target = path.join(outDir, 'models', model, file);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.copyFile(source, target);
  }));
}

/** Copies the ONNX WebAssembly runtime so the browser never touches a CDN. */
async function copyRuntimeAssets(siteDir: string, outDir: string): Promise<void> {
  const dist = path.join(resolvePackageDir(siteDir, 'onnxruntime-web'), 'dist');
  const target = path.join(outDir, 'ort');
  await fs.mkdir(target, { recursive: true });

  const files = (await fs.readdir(dist)).filter((f) => /^ort-wasm.*\.(wasm|mjs)$/.test(f));
  await Promise.all(files.map((f) => fs.copyFile(path.join(dist, f), path.join(target, f))));
}

async function embedAll(
  texts: string[],
  model: string,
  cacheDir: string,
): Promise<QuantizedVector[]> {
  const { env, pipeline } = await import('@huggingface/transformers');

  // Same weights the browser loads, so a query embeds into the same space as
  // the chunks it is compared against.
  env.allowRemoteModels = false;
  env.localModelPath = cacheDir;

  const extract = await pipeline('feature-extraction', model, { dtype: 'q8' });

  const vectors: QuantizedVector[] = [];
  // One text per pass: in a batch, a quantised model's output for a text depends
  // on its neighbours, so a cached vector would not match a fresh one. It is no
  // slower, and it is how the browser embeds a query.
  for (let i = 0; i < texts.length; i += 1) {
    // Sequential on purpose — passes share one session; racing them only
    // multiplies memory.
    // eslint-disable-next-line no-await-in-loop
    const output = await extract(texts[i] ?? '', { pooling: 'mean', normalize: true });
    vectors.push(quantize((output.tolist() as number[][])[0] ?? []));
  }

  await extract.dispose();
  return vectors;
}

/** Embeds the texts the last build didn't, and remembers exactly this corpus. */
async function embedCached(
  texts: string[],
  model: string,
  dim: number,
  cacheDir: string,
): Promise<{ vectors: QuantizedVector[]; embedded: number }> {
  const file = path.join(cacheDir, 'vectors.json');
  const keys = texts.map((text) => createHash('sha256')
    .update(JSON.stringify([model, dim, SEARCH_INDEX_VERSION, text]))
    .digest('hex'));

  const known = new Map<string, QuantizedVector>(
    existsSync(file) ? Object.entries(JSON.parse(await fs.readFile(file, 'utf8'))) : [],
  );
  const missing = new Map(
    keys.flatMap((key, i) => (known.has(key) ? [] : [[key, texts[i] ?? ''] as const])),
  );

  if (missing.size > 0) {
    const fresh = await embedAll([...missing.values()], model, cacheDir);
    [...missing.keys()].forEach((key, i) => {
      const vector = fresh[i];
      if (vector) known.set(key, vector);
    });
  }

  const vectors = keys.map((key) => {
    const vector = known.get(key);
    if (!vector) throw new Error('orama-search: a chunk was not embedded');
    return vector;
  });

  // Renamed in, so an interrupted build never leaves half a cache.
  await fs.writeFile(`${file}.tmp`, JSON.stringify(
    Object.fromEntries(keys.map((key, i) => [key, vectors[i]])),
  ));
  await fs.rename(`${file}.tmp`, file);
  return { vectors, embedded: missing.size };
}

export default function oramaSearchPlugin(
  context: LoadContext,
  options: OramaSearchOptions = {},
): Plugin<void> {
  const { model, dim } = { ...DEFAULTS, ...options };
  const { siteDir } = context;
  const outDir = path.join(siteDir, 'static', OUT_DIR);
  const cacheDir = path.join(siteDir, '.search-cache');
  const indexPath = path.join(outDir, 'index.json');

  return {
    name: 'orama-search',

    getThemePath() {
      return path.join(siteDir, 'plugins', 'orama-search', 'theme');
    },

    configureWebpack(_config, isServer) {
      // The embedding runtime is browser-only. Left alone, the server bundle
      // would resolve transformers.js to its Node build and drag in native ONNX
      // binaries it can never use during pre-rendering.
      if (isServer) return { resolve: { alias: { '@huggingface/transformers': false } } };
      // Its own comment calls this one safe to ignore: a branch for CommonJS.
      return {
        ignoreWarnings: [{ module: /@huggingface\/transformers\//, message: /import\.meta/ }],
      };
    },

    async allContentLoaded({ allContent }) {
      const docs = collectDocs(allContent as Record<string, Record<string, unknown>>);
      if (docs.length === 0) return;

      // Read concurrently but keep the result ordered by permalink: the chunk
      // order feeds the cache digest, so interleaved pushes would change the
      // hash on every build and re-embed the whole corpus for nothing.
      const ordered = [...docs].sort((a, b) => a.permalink.localeCompare(b.permalink));
      const perDoc = await Promise.all(ordered.map(async (doc) => {
        const file = doc.source.replace(/^@site\//, `${siteDir}/`);
        const markdown = await fs.readFile(file, 'utf8');

        return chunkMarkdown(markdown).map((chunk) => ({
          u: chunk.anchor ? `${doc.permalink}#${chunk.anchor}` : doc.permalink,
          t: doc.title,
          h: chunk.heading,
          b: chunk.breadcrumb,
          c: chunk.content,
        }));
      }));

      const chunks: Omit<SearchChunk, 'e'>[] = perDoc.flat();

      // The heading trail goes into the embedding: a chunk read on its own is
      // often ambiguous, the same chunk under "Remote cache > Concurrency" is not.
      const texts = chunks.map((chunk) => {
        const trail = [chunk.t, chunk.b].filter(Boolean).join(' > ');
        return `${trail}\n${chunk.c}`;
      });

      const hash = createHash('sha256')
        .update(JSON.stringify({
          model, dim, version: SEARCH_INDEX_VERSION, texts,
        }))
        .digest('hex');

      if (existsSync(indexPath)) {
        const existing = JSON.parse(await fs.readFile(indexPath, 'utf8')) as SearchIndexFile;
        if (existing.hash === hash) return;
      }

      // Wipe first: the output is keyed by model id, so switching models would
      // otherwise leave the old weights behind and ship both.
      await fs.rm(outDir, { recursive: true, force: true });
      await fs.mkdir(outDir, { recursive: true });
      await copyModelAssets(model, cacheDir, outDir);
      await copyRuntimeAssets(siteDir, outDir);

      const { vectors, embedded } = await embedCached(texts, model, dim, cacheDir);

      const index: SearchIndexFile = {
        version: SEARCH_INDEX_VERSION,
        hash,
        model,
        dim,
        chunks: chunks.map((chunk, i) => ({ ...chunk, e: vectors[i] ?? quantize([]) })),
      };

      await fs.writeFile(indexPath, JSON.stringify(index));
      // eslint-disable-next-line no-console -- build-step progress, like every other plugin
      console.log(`[orama-search] indexed ${chunks.length} chunks from ${docs.length} docs (${embedded} embedded)`);
    },
  };
}
