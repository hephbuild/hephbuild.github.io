import Link from '@docusaurus/Link';
import { Logo } from '@heph/uikit';
import { Field } from './Field';
import { Cross, EdgeCrosses } from './Blueprint';
import { GITHUB_URL, GITHUB_LABEL } from '../../constants';

interface FooterLink { label: string; href: string; }

const COLS: { h: string; items: FooterLink[] }[] = [
  {
    h: 'Product',
    items: [
      { label: 'Overview', href: '/docs' },
      { label: 'Remote cache', href: '/docs/guides/remote-cache' },
      { label: 'Reproducibility', href: '/docs/concepts/reproducibility' },
      { label: 'Changelog', href: `${GITHUB_URL}/releases` },
    ],
  },
  {
    h: 'Docs',
    items: [
      { label: 'Getting started', href: '/docs/getting-started' },
      { label: 'Your first build', href: '/docs/guides/first-build' },
      { label: 'heph in CI', href: '/docs/guides/ci' },
      { label: 'CLI reference', href: '/docs/reference/cli' },
    ],
  },
  {
    h: 'Project',
    items: [
      { label: 'GitHub', href: GITHUB_URL },
      { label: 'Security', href: `${GITHUB_URL}/security` },
      { label: 'Status', href: `${GITHUB_URL}/actions` },
    ],
  },
];

/** Closing call to action, then the link columns. */
export function Footer() {
  return (
    <footer>
      <div className="heph-band heph-close">
        <Field />
        <EdgeCrosses />
        <div className="heph-in">
          <h2>Run everything one way.</h2>
          <p>
            Take your slowest check. Just one. Run it through heph, then run it from your agent,
            then from CI. It’s the same command every time.
          </p>
          <div className="heph-actions">
            <Link className="heph-cta heph-cta-solid" to="/docs/getting-started">Move your first check</Link>
            <Link className="heph-cta" to={GITHUB_URL}>Star on GitHub</Link>
          </div>
        </div>
      </div>
      <div className="heph-foot">
        <EdgeCrosses />
        <div className="heph-in heph-links">
          <div>
            <Logo height={24} />
            <p>The runtime for your repo.</p>
          </div>
          {COLS.map((c) => (
            <div key={c.h}>
              <Cross at="tl" />
              <Cross at="bl" />
              <h3>{c.h}</h3>
              <ul>
                {c.items.map((item) => (
                  <li key={item.label}><Link to={item.href}>{item.label}</Link></li>
                ))}
              </ul>
            </div>
          ))}
        </div>
        <div className="heph-legal">
          <Cross at="tl" />
          <Cross at="tr" />
          <span>{`© ${new Date().getFullYear()} heph`}</span>
          <span>{GITHUB_LABEL}</span>
        </div>
      </div>
    </footer>
  );
}
