import {
  useCallback, useEffect, useRef, useState, type ReactNode,
} from 'react';
import type { KernelInstance } from 'unkernel';
import { usePluginData } from '@docusaurus/useGlobalData';
import { Eyebrow } from '@heph/uikit';
import '@xterm/xterm/css/xterm.css';
import { EXAMPLES, type Example } from './examples';
import type { ImageInfo } from './image';
import {
  getRelease, listReleases, transferSize, type Release,
} from './releases';
import type { AttachedTerminal } from './terminal';
import { VersionPicker } from './VersionPicker';
import { bootPlayground, type Progress, type Stage } from './vm';
import './playground.css';

const STAGES: { id: Stage; label: string }[] = [
  { id: 'download', label: 'Download heph + plugins' },
  { id: 'boot', label: 'Boot Alpine Linux' },
  { id: 'install', label: 'Install heph + examples' },
];

type Status =
  | { kind: 'idle' }
  | { kind: 'running'; progress: Progress }
  | { kind: 'ready' }
  | { kind: 'error'; message: string };

function errorMessage(e: unknown): string {
  const code = (e as { code?: string })?.code;
  if (code === 'unsupported-browser') {
    return 'This browser cannot run the VM: it needs WebAssembly JSPI. Use Chrome or Edge 137+, Firefox 153+ or Safari 27+.';
  }
  return e instanceof Error ? e.message : String(e);
}

function Stages({ progress }: { progress: Progress }) {
  const current = STAGES.findIndex((s) => s.id === progress.stage);
  const state = (i: number) => {
    if (i < current) return 'done';
    return i === current ? 'active' : 'todo';
  };
  return (
    <ol className="pg-stages">
      {STAGES.map((s, i) => (
        <li key={s.id} data-state={state(i)}>
          <span>{s.label}</span>
          {i === current && progress.detail && <small>{progress.detail}</small>}
          {i === current && progress.fraction !== undefined && (
            <progress value={progress.fraction} max={1} />
          )}
        </li>
      ))}
    </ol>
  );
}

/** Text with `code spans`, as in the example summaries. */
function Inline({ text }: { text: string }) {
  return (
    <>
      {text.split('`').map((part, i) => (
        // eslint-disable-next-line react/no-array-index-key
        i % 2 ? <code key={i}>{part}</code> : <span key={i}>{part}</span>
      ))}
    </>
  );
}

const VERSION_PARAM = 'version';

/** The release requested with `?version=<tag>`, if any. */
function versionFromUrl(): string | null {
  return new URLSearchParams(window.location.search).get(VERSION_PARAM) || null;
}

/** Keep `?version=` in step with the picker, so the URL can be shared. */
function versionToUrl(tag: string) {
  const url = new URL(window.location.href);
  url.searchParams.set(VERSION_PARAM, tag);
  window.history.replaceState(window.history.state, '', url);
}

/** What a first start downloads for `release`, in MB: its assets and the VM (`vmBytes`). */
function downloadMB(release: Release, vmBytes: number): number {
  const names = [release.binary, ...release.plugins.flatMap((p) => [p.manifest, p.lib])];
  const bytes = names.reduce((n, name) => n + transferSize(release, name), 0);
  return Math.round((bytes + vmBytes) / 1e6);
}

function startLabel(status: Status): string {
  if (status.kind === 'running') return 'Starting…';
  return status.kind === 'ready' ? 'Restart' : 'Start VM';
}

export function Playground() {
  // The kernel and the root file system, measured by plugins/playground-vm.
  const { vmBytes } = usePluginData('playground-vm') as ImageInfo;
  const [releases, setReleases] = useState<Release[] | null>(null);
  const [releasesError, setReleasesError] = useState<string | null>(null);
  const [tag, setTag] = useState('');
  // A release picked from search, outside the recent list.
  const [picked, setPicked] = useState<Release | null>(null);
  const [pickError, setPickError] = useState<string | null>(null);
  const pickAbortRef = useRef<AbortController | null>(null);
  const [status, setStatus] = useState<Status>({ kind: 'idle' });
  const termEl = useRef<HTMLDivElement>(null);
  const vmRef = useRef<KernelInstance | null>(null);
  const termRef = useRef<AttachedTerminal | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const [openExample, setOpenExample] = useState(EXAMPLES[0]?.dir ?? '');
  // Steps run in this VM, as "<dir>/<index>".
  const [doneSteps, setDoneSteps] = useState<ReadonlySet<string>>(new Set());

  // Fetch a release outside the recent list: one picked from search, or
  // asked for with `?version=`.
  const loadPicked = useCallback((next: string, latest: string) => {
    pickAbortRef.current?.abort();
    const ac = new AbortController();
    pickAbortRef.current = ac;
    getRelease(next, latest, ac.signal).then(setPicked, (e: unknown) => {
      if (!ac.signal.aborted) setPickError(errorMessage(e));
    });
  }, []);

  useEffect(() => {
    const ac = new AbortController();
    const wanted = versionFromUrl();
    listReleases(ac.signal).then((rs) => {
      setReleases(rs);
      const latest = (rs.find((r) => r.latest) ?? rs[0])?.tag ?? '';
      setTag(wanted ?? latest);
      if (wanted && !rs.some((r) => r.tag === wanted)) loadPicked(wanted, latest);
    }).catch((e: unknown) => {
      if (!ac.signal.aborted) setReleasesError(errorMessage(e));
    });
    return () => {
      ac.abort();
      pickAbortRef.current?.abort();
    };
  }, [loadPicked]);

  const teardown = useCallback(() => {
    abortRef.current?.abort();
    termRef.current?.dispose();
    termRef.current = null;
    vmRef.current?.stop();
    vmRef.current = null;
  }, []);

  useEffect(() => teardown, [teardown]);

  // The terminal stays hidden until the VM is ready, and a hidden element
  // can't take focus: focus it once the render that reveals it is done.
  useEffect(() => {
    if (status.kind === 'ready') termRef.current?.xterm.focus();
  }, [status.kind]);

  const release = releases?.find((r) => r.tag === tag)
    ?? (picked?.tag === tag ? picked : undefined);

  const pickTag = (next: string) => {
    pickAbortRef.current?.abort();
    setTag(next);
    setPickError(null);
    versionToUrl(next);
    if (releases?.some((r) => r.tag === next) || picked?.tag === next) return;
    loadPicked(next, releases?.find((r) => r.latest)?.tag ?? '');
  };

  const start = async () => {
    if (!release || !termEl.current) return;
    teardown();
    setDoneSteps(new Set());
    const ac = new AbortController();
    abortRef.current = ac;
    setStatus({ kind: 'running', progress: { stage: 'download' } });
    try {
      const { vm } = await bootPlayground(release, (progress) => {
        if (!ac.signal.aborted) setStatus({ kind: 'running', progress });
      }, ac.signal);
      if (ac.signal.aborted) {
        vm.stop();
        return;
      }
      vmRef.current = vm;
      const { attachTerminal } = await import('./terminal');
      // Revealed first: the terminal sizes itself to the element.
      termEl.current.hidden = false;
      termRef.current = await attachTerminal(vm, termEl.current, {
        fontFamily: 'IBM Plex Mono, ui-monospace, monospace',
        fontSize: 13,
        theme: { background: '#0b0c0f', foreground: '#e6e7ea', cursor: '#5a7dff' },
      });
      if (ac.signal.aborted) return;
      setStatus({ kind: 'ready' });
    } catch (e) {
      if (!ac.signal.aborted) setStatus({ kind: 'error', message: errorMessage(e) });
    }
  };

  const runStep = (ex: Example, index: number, command: string) => {
    termRef.current?.write(`cd ~/examples/${ex.dir} && ${command}\r`);
    setDoneSteps((prev) => new Set(prev).add(`${ex.dir}/${index}`));
    termRef.current?.xterm.focus();
  };

  const running = status.kind === 'running';
  const ready = status.kind === 'ready';

  let placeholder: ReactNode = null;
  if (status.kind === 'idle') {
    placeholder = (
      <p>
        Pick a version and start the VM.
        {release
          ? ` The first start downloads about ${downloadMB(release, vmBytes)}\u00a0MB; `
          : ' The first start downloads heph, its plugins and the VM; '}
        later starts reuse the cached copy.
      </p>
    );
  } else if (status.kind === 'running') {
    placeholder = <Stages progress={status.progress} />;
  } else if (status.kind === 'error') {
    placeholder = <pre className="pg-error">{status.message}</pre>;
  }

  return (
    <div className="pg">
      <header className="pg-head">
        <Eyebrow>Playground</Eyebrow>
        <h1>Try heph in your browser</h1>
        <p>
          A real Linux VM — Alpine on an emulated arm64 CPU — boots in this tab with heph and
          every plugin of the release you pick. Nothing to install.
        </p>
      </header>

      <div className="pg-controls">
        {/* Not a wrapping <label>: its click would reopen the list after a pick. */}
        <div className="pg-field">
          {/* eslint-disable-next-line jsx-a11y/label-has-associated-control -- in VersionPicker */}
          <label htmlFor="pg-version">heph version</label>
          <VersionPicker
            id="pg-version"
            releases={releases}
            placeholder={releasesError ? 'unavailable' : 'loading releases…'}
            value={tag}
            onChange={pickTag}
            disabled={running}
          />
        </div>
        <button type="button" className="pg-start" onClick={start} disabled={!release || running}>
          {startLabel(status)}
        </button>
        {release && (
          <div className="pg-plugins">
            <span>plugins</span>
            {release.plugins.length
              ? release.plugins.map((p) => <code key={p.stem}>{p.stem.replace(/^heph-|-plugin$/g, '')}</code>)
              : <em>none</em>}
          </div>
        )}
      </div>
      {releasesError && (
        <div className="pg-error">
          {`Could not list releases: ${releasesError}`}
        </div>
      )}
      {pickError && (
        <div className="pg-error">
          {`Could not load ${tag}: ${pickError}`}
        </div>
      )}

      <div className="pg-body">
        <div className="pg-term-wrap">
          <div ref={termEl} className="pg-term" hidden={!ready} />
          {!ready && <div className="pg-term-placeholder">{placeholder}</div>}
        </div>

        <aside className="pg-examples">
          <Eyebrow>Examples</Eyebrow>
          <p className="pg-offline">
            The VM reaches the internet through a public proxy: try
            {' '}
            <code>apk add go</code>
            . Every example target sleeps for a second, so you can watch heph&apos;s dashboard.
          </p>
          <ul className="pg-ex-list">
            {EXAMPLES.map((ex) => {
              const open = ex.dir === openExample;
              const next = ex.steps.findIndex((_, i) => !doneSteps.has(`${ex.dir}/${i}`));
              return (
                <li key={ex.dir} data-open={open}>
                  <button
                    type="button"
                    className="pg-ex-head"
                    aria-expanded={open}
                    onClick={() => setOpenExample(ex.dir)}
                  >
                    <strong>{ex.title}</strong>
                    <small>{`~/examples/${ex.dir}`}</small>
                  </button>
                  {open && (
                    <div className="pg-ex-body">
                      <p><Inline text={ex.summary} /></p>
                      <ol className="pg-steps">
                        {ex.steps.map((step, i) => {
                          let state = 'todo';
                          if (doneSteps.has(`${ex.dir}/${i}`)) state = 'done';
                          else if (i === next) state = 'next';
                          return (
                            <li key={step.label} data-state={state}>
                              <button type="button" disabled={!ready} onClick={() => runStep(ex, i, step.run)}>
                                <span>{step.label}</span>
                                <code>{step.run}</code>
                              </button>
                              <p><Inline text={step.expect} /></p>
                            </li>
                          );
                        })}
                      </ol>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
          <p className="pg-note">
            Each step types its command into the terminal. Every example also has a
            {' '}
            <code>README</code>
            ; edit its files with
            {' '}
            <code>vi</code>
            {' '}
            and rebuild to see what changes.
          </p>
        </aside>
      </div>
    </div>
  );
}
