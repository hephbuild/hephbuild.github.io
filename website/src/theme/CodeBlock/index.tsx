import type { ReactNode } from 'react';
import CodeBlock from '@theme-original/CodeBlock';
import Admonition from '@theme/Admonition';
import type CodeBlockType from '@theme/CodeBlock';
import type { WrapperProps } from '@docusaurus/types';
import { useLatestVersion, RELEASES_PAGE_URL } from '../../hooks/useLatestVersion';

type Props = WrapperProps<typeof CodeBlockType>;

// Shown in place of the version when resolution fails — the reader swaps it out.
const VERSION_PLACEHOLDER = '<VERSION>';

/**
 * Wraps the theme `CodeBlock`: in a block that names the latest released heph
 * version, substitutes it into the source — `<HEPH_VERSION>` becomes the
 * release tag and `<HEPH_VERSION_URL>` the URL-encoded version, without its `v`.
 * While loading they show `v…` and `latest`; if resolution fails it renders an error notice above
 * the block and shows `<VERSION>` as a placeholder. Other blocks pass through.
 */
export default function CodeBlockWrapper(props: Props): ReactNode {
  const { version, error } = useLatestVersion();
  const { children } = props;

  if (
    typeof children === 'string'
    && /<HEPH_VERSION(_URL)?>/.test(children)
  ) {
    const v = error ? VERSION_PLACEHOLDER : (version ?? 'latest');
    const tag = error ? VERSION_PLACEHOLDER : `v${version ?? '…'}`;
    const code = children
      .replace(/<HEPH_VERSION>/g, tag)
      .replace(/<HEPH_VERSION_URL>/g, encodeURIComponent(v));
    return (
      <>
        {error && (
          <Admonition type="danger" title="Could not resolve the latest version">
            <p>
              Open the
              {' '}
              <a href={RELEASES_PAGE_URL} target="_blank" rel="noreferrer">
                releases page
              </a>
              {' '}
              and replace
              {' '}
              <code>{VERSION_PLACEHOLDER}</code>
              {' '}
              below with the latest tag.
            </p>
          </Admonition>
        )}
        <CodeBlock {...props}>{code}</CodeBlock>
      </>
    );
  }

  return <CodeBlock {...props} />;
}
