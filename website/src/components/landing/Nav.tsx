import Link from '@docusaurus/Link';
import ColorModeToggle from '@theme/Navbar/ColorModeToggle';
import {
  Logo, Button, Flex,
} from '@heph/uikit';
import { GITHUB_URL, GITHUB_LABEL } from '../../constants';
import { useLatestVersion } from '../../hooks/useLatestVersion';

const NAV_LINKS = [
  { to: '/docs', label: 'DOCS' },
  { to: '/docs/by-example', label: 'BY EXAMPLE' },
  { to: '/playground', label: 'PLAYGROUND' },
];

interface StatusItem { label: string; href?: string; }

const STATUS_TAIL: StatusItem[] = [
  { label: 'LLMS.TXT', href: '/llms.txt' },
];

/** Technical status strip + minimal mono nav. */
export function Nav() {
  const { version } = useLatestVersion();
  const status: StatusItem[] = [{ label: version ? `v${version}` : 'v…' }, ...STATUS_TAIL];
  return (
    <div style={{ background: 'var(--paper)', position: 'relative', zIndex: 1 }}>
      {/* technical status strip */}
      <div
        className="heph-nav-status"
        style={{
          display: 'flex',
          alignItems: 'center',
          height: 30,
          borderBottom: '1px solid var(--hair)',
          fontFamily: 'var(--font-mono)',
          fontSize: 11,
          color: 'var(--faint)',
          letterSpacing: '0.06em',
        }}
      >
        {status.map((t, i) => (
          <span
            key={t.label}
            style={{
              padding: '0 16px',
              borderRight: '1px solid var(--hair)',
              height: '100%',
              display: 'flex',
              alignItems: 'center',
              color: i === status.length - 1 ? 'var(--ac)' : 'var(--faint)',
              // Reserve width for the version cell so it doesn't reflow when
              // the async version resolves (v… -> v1.8.0).
              ...(i === 0 ? { minWidth: 92, boxSizing: 'border-box' } : {}),
            }}
          >
            {t.href ? (
              <a href={t.href} style={{ color: 'inherit', textDecoration: 'none' }}>{t.label}</a>
            ) : (
              t.label
            )}
          </span>
        ))}
        <span
          className="heph-nav-ghlabel"
          style={{
            marginLeft: 'auto',
            padding: '0 16px',
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            height: '100%',
            color: 'var(--faint)',
          }}
        >
          {GITHUB_LABEL}
        </span>
      </div>

      {/* main nav */}
      <nav
        className="heph-nav-main"
        style={{
          position: 'relative',
          display: 'flex',
          alignItems: 'center',
          height: 66,
          borderBottom: '1px solid var(--hair)',
        }}
      >
        <div
          className="heph-nav-logo"
          style={{
            display: 'flex',
            alignItems: 'center',
            padding: '0 24px',
            height: '100%',
            borderRight: '1px solid var(--hair)',
          }}
        >
          <Logo height={26} />
        </div>
        <div className="heph-nav-docs" style={{ display: 'flex', height: '100%' }}>
          {NAV_LINKS.map((l) => (
            <Link
              key={l.to}
              to={l.to}
              style={{
                display: 'flex',
                alignItems: 'center',
                padding: '0 18px',
                fontFamily: 'var(--font-mono)',
                fontSize: 12.5,
                letterSpacing: '0.08em',
                color: 'var(--muted)',
                textDecoration: 'none',
                borderRight: '1px solid var(--hair)',
              }}
              onMouseEnter={(e) => { e.currentTarget.style.color = 'var(--ink)'; }}
              onMouseLeave={(e) => { e.currentTarget.style.color = 'var(--muted)'; }}
              onFocus={(e) => { e.currentTarget.style.color = 'var(--ink)'; }}
              onBlur={(e) => { e.currentTarget.style.color = 'var(--muted)'; }}
            >
              {l.label}
            </Link>
          ))}
        </div>
        <div className="heph-nav-theme"><ColorModeToggle /></div>
        <Flex className="heph-nav-actions" align="center" gap={16} style={{ marginLeft: 16, paddingRight: 18 }}>
          <span className="heph-nav-source">
            <Button variant="secondary" size="sm" icon="github" href={GITHUB_URL}>Source</Button>
          </span>
          <Button variant="primary" size="sm" iconRight="arrow-right" href="/docs/getting-started">Get started</Button>
        </Flex>
      </nav>
    </div>
  );
}
