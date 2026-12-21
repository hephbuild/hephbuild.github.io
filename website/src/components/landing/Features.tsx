import { Fragment } from 'react';
import {
  Cross, Corners, Dim, Icon, Title, type IconName,
} from '@heph/uikit';
import { SectionHead } from './SectionHead';

interface Feature {
  n: string;
  icon: IconName;
  title: string;
  body: string;
}

const FEATURES: Feature[] = [
  {
    n: '01',
    icon: 'terminal',
    title: 'Any command',
    body: 'Tests, linters, codegen, container images, deploys. If you can run it in a shell, heph can run it.',
  },
  {
    n: '02',
    icon: 'database',
    title: 'Run it once',
    body: 'Results are cached and shared through your own storage. A command runs again when its declared inputs change.',
  },
  {
    n: '03',
    icon: 'git-branch',
    title: 'Portable',
    body: 'Tools are declared in the repo, so they follow the branch and the project. On Linux and Apple silicon Macs.',
  },
  {
    n: '04',
    icon: 'box',
    title: 'Reproducible',
    body: 'Commands start in a clean environment with the tools they declare, instead of whatever is on the machine.',
  },
  {
    n: '05',
    icon: 'workflow',
    title: 'Access and approvals',
    body: 'A command names the credentials it needs, and heph gets them wherever it runs. Deploys can wait for a person.',
  },
  {
    n: '06',
    icon: 'fingerprint',
    title: 'Towards provable',
    body: 'Look up the inputs behind any result today. OS-level isolation and signed results are on the roadmap.',
  },
];

/** Six-cell feature grid with crosses at every intersection. Non-interactive. */
export function Features() {
  return (
    <section
      style={{ position: 'relative', borderBottom: '1px solid var(--hair)', background: 'var(--paper)' }}
    >
      <Corners />
      <SectionHead fig="FIG.02 / 06" kicker="The system" title="Everything a repo needs to run" right="＋ WHY HEPH" />
      <div className="heph-features-grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)' }}>
        {FEATURES.map((f, i) => (
          <div
            key={f.n}
            style={{
              position: 'relative',
              padding: '30px 26px 34px',
              borderRight: i % 3 !== 2 ? '1px solid var(--hair)' : 'none',
              borderTop: i >= 3 ? '1px solid var(--hair)' : 'none',
            }}
          >
            {/* intersection cross at top-left */}
            <div style={{
              position: 'absolute', top: 0, left: 0, transform: 'translate(-50%,-50%)', zIndex: 2,
            }}
            >
              <Cross size={11} />
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
              <span style={{
                fontFamily: 'var(--font-mono)', fontSize: 12, color: 'var(--faint)', letterSpacing: '0.05em',
              }}
              >
                {f.n}
              </span>
              <Icon name={f.icon} size={18} color="var(--ac)" />
            </div>
            <Title
              level={3}
              style={{
                fontFamily: 'var(--font-display)',
                fontWeight: 600,
                fontSize: 18,
                letterSpacing: '-0.01em',
                margin: '26px 0 8px',
                color: 'var(--ink)',
              }}
            >
              <span style={{
                color: 'var(--faint)', fontFamily: 'var(--font-mono)', fontWeight: 400, fontSize: 14,
              }}
              >
                └─
                {' '}
              </span>
              {f.title}
            </Title>
            <p style={{
              fontSize: 13.5, lineHeight: 1.6, margin: 0, color: 'var(--muted)',
            }}
            >
              {f.body}
            </p>
          </div>
        ))}
      </div>
    </section>
  );
}

/* ---- ASCII pipeline ------------------------------------------------------ */
interface Step { label: string; cap: string; ac: boolean; }
const STEPS: Step[] = [
  { label: 'SOURCE', cap: 'inputs', ac: false },
  { label: 'HASH', cap: 'xxh3', ac: false },
  { label: 'SANDBOX', cap: 'clean env', ac: false },
  { label: 'CACHE', cap: 'outputs', ac: true },
  { label: 'ARTIFACT', cap: '✓ cached', ac: false },
];

/** ASCII pipeline diagram using `──▶` connectors. */
export function AsciiGraph() {
  return (
    <section
      style={{ position: 'relative', borderBottom: '1px solid var(--hair)', background: 'var(--paper)' }}
    >
      <Corners />
      <SectionHead
        fig="FIG.03 / 06"
        kicker="The pipeline"
        title="From source to result"
        right="SOURCE ──▶ ARTIFACT"
      />
      <div className="heph-ascii" style={{ position: 'relative', padding: '44px 40px 40px' }}>
        <div style={{ maxWidth: 520, margin: '0 auto 30px' }}>
          <Dim label="hashed · sandboxed · cached" />
        </div>
        {/* node row */}
        <div
          className="heph-ascii-row"
          style={{
            display: 'flex',
            alignItems: 'flex-start',
            justifyContent: 'center',
            gap: 0,
            fontFamily: 'var(--font-mono)',
          }}
        >
          {STEPS.map((s, i) => (
            <Fragment key={s.label}>
              <div style={{
                display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10, width: 116,
              }}
              >
                <div
                  style={{
                    width: '100%',
                    textAlign: 'center',
                    padding: '14px 6px',
                    fontSize: 13,
                    letterSpacing: '0.06em',
                    border: `1px solid ${s.ac ? 'var(--ac)' : 'var(--hair-strong)'}`,
                    color: s.ac ? 'var(--ac)' : 'var(--ink)',
                    background: s.ac ? 'var(--ac-soft)' : 'var(--paper)',
                  }}
                >
                  {s.label}
                </div>
                <span style={{
                  fontSize: 11,
                  color: s.cap.startsWith('✓') ? 'var(--ac)' : 'var(--muted)',
                  letterSpacing: '0.04em',
                }}
                >
                  {s.cap}
                </span>
              </div>
              {i < STEPS.length - 1 && (
                <div style={{
                  display: 'flex',
                  alignItems: 'center',
                  height: 48,
                  color: 'var(--faint)',
                  fontSize: 15,
                  padding: '0 2px',
                }}
                >
                  ──▶
                </div>
              )}
            </Fragment>
          ))}
        </div>
        {/* baseline construction line */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 0,
            marginTop: 30,
            fontFamily: 'var(--font-mono)',
            fontSize: 11,
            color: 'var(--faint)',
          }}
        >
          <span>└</span>
          <span style={{ flex: 1, borderTop: '1px dashed var(--hair-strong)', margin: '0 10px' }} />
          <span style={{ color: 'var(--muted)', letterSpacing: '0.1em', whiteSpace: 'nowrap' }}>
            SAME INPUTS → RESULT REUSED
          </span>
          <span style={{ flex: 1, borderTop: '1px dashed var(--hair-strong)', margin: '0 10px' }} />
          <span>┘</span>
        </div>
      </div>
    </section>
  );
}
