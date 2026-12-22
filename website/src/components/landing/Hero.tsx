import { useState } from 'react';
import Link from '@docusaurus/Link';
import { Icon } from '@heph/uikit';
import { RunAnywhere } from './RunAnywhere';

const INSTALL_CMD = 'curl -fsSL https://hephbuild.github.io/install.sh | sh';

function InstallBar() {
  const [copied, setCopied] = useState(false);

  function copy(): void {
    navigator.clipboard?.writeText(INSTALL_CMD);
    setCopied(true);
    setTimeout(() => setCopied(false), 1400);
  }

  return (
    <button type="button" className="heph-install" onClick={copy}>
      <code>{INSTALL_CMD}</code>
      <span>
        <Icon name={copied ? 'check' : 'copy'} size={16} />
        {copied ? 'Copied' : 'Copy'}
      </span>
    </button>
  );
}

/** Headline, the "run it from anywhere" demo, and the install command. */
export function Hero() {
  return (
    <header className="heph-band heph-hero">
      <div className="heph-in">
        <div className="heph-hero-say">
          <h1>The way to run everything.</h1>
          <div>
            <p>
              heph is the runtime for your repo. Same commands, same tools, same versions, for you,
              your agents and your CI.
            </p>
            <div className="heph-actions">
              <Link className="heph-cta heph-cta-solid" to="/docs/getting-started">Get started</Link>
              <Link className="heph-cta" to="/docs">Read the docs</Link>
            </div>
          </div>
        </div>
        <RunAnywhere />
        <InstallBar />
      </div>
    </header>
  );
}
