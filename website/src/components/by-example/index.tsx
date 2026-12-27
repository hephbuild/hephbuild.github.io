import {
  Children, useEffect, useId, useState, type ReactNode,
} from 'react';
import useDocusaurusContext from '@docusaurus/useDocusaurusContext';
import { Highlight, type PrismTheme, type Token } from 'prism-react-renderer';
import { RELEASES_PAGE_URL, useLatestVersion } from '../../hooks/useLatestVersion';
import { useOutputView } from './useOutputView';
import styles from './styles.module.css';

function CopyButton({ text, label }: { text: string; label: string }): ReactNode {
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) return undefined;
    const timer = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(timer);
  }, [copied]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
    } catch {
      // No permission: the code can still be selected by hand.
    }
  };

  return (
    <button type="button" className={styles.copy} onClick={copy} aria-label={label}>
      <span aria-live="polite">{copied ? 'Copied' : 'Copy'}</span>
    </button>
  );
}

/** What a segment or a command is about, beside it on a wide screen and above it on a phone. */
export function ExampleNote({ children }: { children?: ReactNode }): ReactNode {
  return <div className={styles.note}>{children}</div>;
}

interface ExampleFileProps {
  path: string;
  lang: string;
  executable?: string;
  /** JSON: the parts of the file, one per note. Joined with newlines they are the file. */
  segments: string;
  /** One `ExampleNote` per segment. */
  children?: ReactNode;
}

/** A file of the example's workspace, with a note beside each part. */
export function ExampleFile({
  path, lang, executable, segments, children,
}: ExampleFileProps): ReactNode {
  const { version, error } = useLatestVersion();
  const { siteConfig } = useDocusaurusContext();
  // Code sits on a dark well in both color modes, so there is one theme.
  const { theme } = siteConfig.themeConfig.prism as { theme: PrismTheme };
  const notes = Children.toArray(children);

  // As in theme/CodeBlock: readers get the latest release in their .hephconfig.
  const release = error ? '<VERSION>' : `v${version ?? '…'}`;
  const parts = (JSON.parse(segments) as string[])
    .map((code) => code.replaceAll('<HEPH_VERSION>', release));
  const usesVersion = segments.includes('<HEPH_VERSION>');
  const content = parts.join('\n').replace(/\n*$/, '\n');

  // Highlight the file as a whole, since a string can span parts, then cut it.
  let line = 0;
  const cuts = parts.map((code) => {
    const start = line;
    line += code.split('\n').length;
    // The blank lines before the next part are in the file, but needn't show.
    return [start, start + code.trimEnd().split('\n').length] as const;
  });

  return (
    <section className={styles.file} aria-label={path}>
      <div className={styles.header}>
        <span className={styles.name}>{path}</span>
        {executable && <span className={styles.mode}>executable</span>}
        <CopyButton text={content} label={`Copy ${path}`} />
      </div>
      {usesVersion && error && (
        <p className={styles.versionError}>
          Could not look up the latest version. Replace
          {' '}
          <code>{'<VERSION>'}</code>
          {' '}
          with the latest tag on the
          {' '}
          <a href={RELEASES_PAGE_URL} target="_blank" rel="noreferrer">releases page</a>
          .
        </p>
      )}
      <Highlight code={parts.join('\n')} language={lang} theme={theme}>
        {({ tokens, getLineProps, getTokenProps }) => {
          const renderLine = (tokensOfLine: Token[], n: number) => (
            <span key={n} {...getLineProps({ line: tokensOfLine })}>
              {tokensOfLine.map((token, i) => (
                // eslint-disable-next-line react/no-array-index-key -- tokens never reorder
                <span key={i} {...getTokenProps({ token })} />
              ))}
              {'\n'}
            </span>
          );
          const rows = cuts.map(([start, end], i) => (
            <div className={styles.row} key={start}>
              {notes[i]}
              {/* eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- it scrolls */}
              <pre className={styles.code} tabIndex={0}>
                <code>{tokens.slice(start, end).map((l, n) => renderLine(l, start + n))}</code>
              </pre>
            </div>
          ));
          // eslint-disable-next-line react/jsx-no-useless-fragment -- it must return one element
          return <>{rows}</>;
        }}
      </Highlight>
    </section>
  );
}

/** The commands of an example, in order. */
export function ExampleRuns({ children }: { children?: ReactNode }): ReactNode {
  return <section className={styles.runs}>{children}</section>;
}

interface ExampleRunProps {
  cmd: string;
  /** What heph prints without a terminal. */
  ci?: string;
  /** What it prints in one, when that is different. */
  terminal?: string;
  children?: ReactNode;
}

const VIEWS = [['terminal', 'Terminal'], ['ci', 'CI']] as const;

/** A command and its output. One choice of Terminal or CI holds for every run on the site. */
export function ExampleRun({
  cmd, ci = '', terminal, children,
}: ExampleRunProps): ReactNode {
  const id = useId();
  const [view, setView] = useOutputView();
  const both = terminal !== undefined;
  const output = both && view === 'terminal' ? terminal : ci;

  return (
    <div className={styles.row}>
      {children}
      <div className={styles.run}>
        <div className={both ? styles.runHeader : styles.runCopy}>
          {both && (
            <div className={styles.views} role="group" aria-label="Show the output in">
              {VIEWS.map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  className={styles.view}
                  aria-pressed={view === value}
                  aria-controls={id}
                  onClick={() => setView(value)}
                >
                  {label}
                </button>
              ))}
            </div>
          )}
          <CopyButton text={cmd} label="Copy the command" />
        </div>
        {/* eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- it scrolls */}
        <pre className={styles.code} id={id} tabIndex={0}>
          <code>
            {cmd.split('\n').map((l) => (
              <span key={l} className={styles.cmd}>{`${l}\n`}</span>
            ))}
            {output && <span className={styles.output}>{output}</span>}
          </code>
        </pre>
      </div>
    </div>
  );
}
