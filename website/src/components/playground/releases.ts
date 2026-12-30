import { PLAYGROUND_PROXY } from '../../constants';

// heph publishes its binaries as GitHub release assets on this repo (the same
// one install.sh pulls from). The playground VM is linux/arm64.
const ARTIFACTS_REPO = 'hephbuild/heph-artifacts-v1';
const BINARY_ASSET = 'heph_linux_arm64';
// A plugin's library, published only as zstd. Plugins without one (Starlark, or
// on another plugin's host) are left out.
const PLUGIN_LIB = /^plugin-(.+)-lib_linux_arm64\.zst$/;
// The same in releases from before `plugin-<name>.json`.
const OLD_PLUGIN_LIB = /^heph-(.+)-plugin_linux_arm64\.so$/;
// Plugins with nothing to do in the playground: devenv needs Nix, gha needs a
// GitHub Actions run, wasm only runs other plugins.
const SKIPPED_PLUGINS = new Set(['devenv', 'gha', 'wasm']);

export interface Release {
  tag: string;
  /** The release GitHub marks as latest. */
  latest: boolean;
  /** The heph binary for linux/arm64. */
  binary: string;
  /** External plugins shipped with this release, by name. */
  plugins: PluginAsset[];
  /** Byte size of every asset, by name. */
  sizes: Record<string, number>;
}

export interface PluginAsset {
  /** Its name, e.g. `go`. */
  id: string;
  manifest: string;
  /** The library's asset, without the `.zst` of its compressed copy. */
  lib: string;
}

interface GhRelease {
  tag_name: string;
  draft: boolean;
  published_at: string | null;
  assets: { name: string; size: number }[];
}

function toRelease(r: GhRelease, latestTag: string): Release {
  const names = new Set(r.assets.map((a) => a.name));
  const plugins = [...names]
    .map((name): PluginAsset | null => {
      const id = PLUGIN_LIB.exec(name)?.[1];
      if (id) return { id, manifest: `plugin-${id}.json`, lib: `plugin-${id}-lib_linux_arm64` };
      const oldId = OLD_PLUGIN_LIB.exec(name)?.[1];
      return oldId ? { id: oldId, manifest: `heph-${oldId}-plugin.json`, lib: name } : null;
    })
    .filter((p): p is PluginAsset => !!p && !SKIPPED_PLUGINS.has(p.id) && names.has(p.manifest))
    .sort((a, b) => a.id.localeCompare(b.id));
  return {
    tag: r.tag_name,
    latest: r.tag_name === latestTag,
    binary: BINARY_ASSET,
    plugins,
    sizes: Object.fromEntries(r.assets.map((a) => [a.name, a.size])),
  };
}

async function gh<T>(path: string, signal?: AbortSignal): Promise<T> {
  const res = await fetch(`https://api.github.com/repos/${ARTIFACTS_REPO}/${path}`, {
    signal,
    headers: { Accept: 'application/vnd.github+json' },
  });
  if (!res.ok) {
    const hint = res.status === 403 ? ' (rate limited, try again later)' : '';
    throw new Error(`GitHub releases API: HTTP ${res.status}${hint}`);
  }
  return res.json() as Promise<T>;
}

/**
 * Recent releases that ship a linux/arm64 binary, newest first, with the
 * release GitHub marks as latest always included. The releases API answers
 * CORS requests directly; only the asset downloads need the proxy.
 *
 * Sorted here: every release has the same `created_at` (they all tag one
 * commit), so GitHub falls back to the tag name, which puts build.98 first.
 */
export async function listReleases(signal?: AbortSignal): Promise<Release[]> {
  const [recent, latest] = await Promise.all([
    gh<GhRelease[]>('releases?per_page=40', signal),
    gh<GhRelease>('releases/latest', signal),
  ]);
  const all = recent.some((r) => r.tag_name === latest.tag_name) ? recent : [latest, ...recent];
  return all
    .filter((r) => !r.draft && r.assets.some((a) => a.name === BINARY_ASSET))
    .sort((a, b) => (b.published_at ?? '').localeCompare(a.published_at ?? ''))
    .map((r) => toRelease(r, latest.tag_name));
}

let allTags: Promise<string[]> | null = null;

/**
 * Every release tag on GitHub, newest first. The API has no release search,
 * but the tag refs come back in a single response, so the picker fetches them
 * once and matches locally. A failed fetch is retried on the next call.
 */
export function listTags(): Promise<string[]> {
  allTags ??= gh<{ ref: string }[]>('git/matching-refs/tags/')
    .then((refs) => refs
      .map((r) => r.ref.replace(/^refs\/tags\//, ''))
      .sort((a, b) => b.localeCompare(a, undefined, { numeric: true })))
    .catch((e: unknown) => {
      allTags = null;
      throw e;
    });
  return allTags;
}

/** One release by tag, or an error if it has no linux/arm64 binary. */
export async function getRelease(
  tag: string,
  latestTag: string,
  signal?: AbortSignal,
): Promise<Release> {
  const r = await gh<GhRelease>(`releases/tags/${encodeURIComponent(tag)}`, signal);
  if (r.draft || !r.assets.some((a) => a.name === BINARY_ASSET)) {
    throw new Error(`${tag} has no linux/arm64 build`);
  }
  return toRelease(r, latestTag);
}

export function assetUrl(tag: string, name: string): string {
  return `https://github.com/${ARTIFACTS_REPO}/releases/download/${encodeURIComponent(tag)}/${name}`;
}

/**
 * The CORS proxy in use: `?proxy=<prefix>` on the page URL wins over the
 * site default. The proxied URL is the prefix followed by the asset URL.
 */
export function proxyPrefix(): string {
  const fromQuery = new URLSearchParams(window.location.search).get('proxy');
  return fromQuery ?? PLAYGROUND_PROXY;
}

const CACHE_NAME = 'heph-playground-assets-v1';

async function openCache(): Promise<Cache | null> {
  try {
    return await caches.open(CACHE_NAME);
  } catch {
    // No Cache Storage (insecure context, privacy mode): download every time.
    return null;
  }
}

// The proxy drops a stream now and then; a download that stops making progress
// is abandoned and started over.
const STALL_MS = 30_000;
const ATTEMPTS = 4;

/** The asset's zstd copy (`<asset>.zst`), when the release publishes one. */
function compressedName(release: Release, name: string): string | null {
  const zst = `${name}.zst`;
  return zst in release.sizes ? zst : null;
}

/**
 * Bytes a download of `name` moves over the network: its zstd copy's size
 * when the release has one, since that is what fetchAsset fetches.
 */
export function transferSize(release: Release, name: string): number {
  return release.sizes[compressedName(release, name) ?? name] ?? 0;
}

/** A body that will not decode: fetching it again won't help. */
class DecodeError extends Error {}

/** Where a download's bytes go as they arrive. */
interface Sink {
  push(chunk: Uint8Array, final?: boolean): void;
  result(): Blob;
}

function collect(): Sink {
  const chunks: Uint8Array[] = [];
  return {
    push: (chunk) => { chunks.push(chunk); },
    result: () => new Blob(chunks as BlobPart[]),
  };
}

/**
 * Decodes a zstd stream as it arrives, so decoding overlaps the download.
 * The result must come to `expected` bytes, the plain asset's size, unless 0:
 * not known.
 */
async function zstdDecoder(expected: number): Promise<Sink> {
  const { Decompress } = await import('fzstd');
  const out = collect();
  let size = 0;
  const d = new Decompress((chunk) => {
    size += chunk.byteLength;
    out.push(chunk);
  });
  return {
    push: (chunk, final) => {
      try {
        d.push(chunk, final);
      } catch (e) {
        throw new DecodeError(`zstd: ${e instanceof Error ? e.message : String(e)}`);
      }
    },
    result: () => {
      if (expected && size !== expected) {
        throw new DecodeError(`zstd: decoded ${size} of ${expected} bytes`);
      }
      return out.result();
    },
  };
}

async function download(
  url: string,
  expected: number,
  sink: Sink,
  onBytes: (done: number) => void,
  signal?: AbortSignal,
): Promise<Blob> {
  const ac = new AbortController();
  const abort = () => ac.abort();
  signal?.addEventListener('abort', abort);
  let watchdog = setTimeout(abort, STALL_MS);
  try {
    const res = await fetch(url, { signal: ac.signal });
    if (!res.ok || !res.body) {
      const detail = await res.text().then((t) => t.slice(0, 300), () => '');
      throw new Error(`HTTP ${res.status}${detail ? ` — ${detail}` : ''}`);
    }
    const reader = res.body.getReader();
    let done = 0;
    for (;;) {
      // eslint-disable-next-line no-await-in-loop -- a stream is read in order
      const next = await reader.read();
      if (next.done) break;
      clearTimeout(watchdog);
      watchdog = setTimeout(abort, STALL_MS);
      sink.push(next.value);
      done += next.value.byteLength;
      onBytes(done);
    }
    if (expected && done !== expected) {
      throw new Error(`truncated: got ${done} of ${expected} bytes`);
    }
    sink.push(new Uint8Array(0), true);
    return sink.result();
  } finally {
    clearTimeout(watchdog);
    signal?.removeEventListener('abort', abort);
  }
}

/**
 * Download one asset through the proxy, retrying a dropped or stalled
 * transfer. With `decodedSize`, the asset is a zstd stream that decodes to
 * that many bytes (0: not known), and the decoded bytes are returned.
 */
async function downloadRetrying(
  release: Release,
  name: string,
  decodedSize: number | null,
  onBytes: (done: number) => void,
  signal?: AbortSignal,
): Promise<Blob> {
  const url = proxyPrefix() + assetUrl(release.tag, name);
  const attempt = async (n: number): Promise<Blob> => {
    try {
      const sink = decodedSize === null ? collect() : await zstdDecoder(decodedSize);
      return await download(url, release.sizes[name] ?? 0, sink, onBytes, signal);
    } catch (e) {
      if (e instanceof DecodeError || signal?.aborted || n + 1 >= ATTEMPTS) {
        throw new Error(`download ${name}: ${e instanceof Error ? e.message : String(e)}`);
      }
      onBytes(0);
      return attempt(n + 1);
    }
  };
  return attempt(0);
}

/**
 * Download a release asset through the proxy, reporting bytes as they land
 * (see transferSize). Where the release publishes a zstd copy, that is
 * fetched and decoded instead, about a quarter of the bytes; should it fail,
 * the plain asset is fetched, if the release has it. Release tags are immutable, so the decoded
 * asset is kept in Cache Storage under its GitHub URL and later boots skip
 * the download.
 */
export async function fetchAsset(
  release: Release,
  name: string,
  onBytes: (done: number) => void,
  signal?: AbortSignal,
): Promise<Blob> {
  const key = assetUrl(release.tag, name);
  const cache = await openCache();
  const hit = await cache?.match(key);
  if (hit) {
    const blob = await hit.blob();
    onBytes(transferSize(release, name));
    return blob;
  }

  const plain = () => downloadRetrying(release, name, null, onBytes, signal);
  const zst = compressedName(release, name);
  const blob = zst
    ? await downloadRetrying(release, zst, release.sizes[name] ?? 0, onBytes, signal)
      .catch((e: unknown) => {
        if (signal?.aborted || !(name in release.sizes)) throw e;
        // eslint-disable-next-line no-console -- the boot carries on regardless
        console.warn(`${zst} failed, fetching ${name} instead:`, e);
        onBytes(0);
        return plain();
      })
    : await plain();
  try {
    await cache?.put(key, new Response(blob, { headers: { 'content-length': String(blob.size) } }));
  } catch {
    // Quota exceeded: the boot still works, the next one downloads again.
  }
  return blob;
}
