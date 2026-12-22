import type { ReactNode } from 'react';
import Link from '@docusaurus/Link';
import { Corners, EdgeCrosses } from './Blueprint';

/** Why it matters now, in the words of the launch speech. */
export function Story() {
  return (
    <section className="heph-band">
      <EdgeCrosses />
      <div className="heph-in heph-split">
        <h2>Your agents will only ever be as good as the checks behind them.</h2>
        <div className="heph-prose">
          <p>
            Your laptop has one setup. CI has another. Now agents need a third. They drift apart,
            and you find out when something passes in one place and fails in another.
          </p>
          <p>
            A person sighs and presses the button again. An agent believes what it’s told, and goes
            off to fix code that was never broken.
          </p>
          <p><strong>It should be one setup, for everyone.</strong></p>
        </div>
      </div>
    </section>
  );
}

interface PromiseCard {
  name: string;
  title: string;
  body: string;
  roadmap?: boolean;
  note: string;
}

const PROMISES: PromiseCard[] = [
  {
    name: 'Portable',
    title: 'The same tools everywhere',
    body: 'The repo pins its whole toolchain, tool by tool or as a full environment. Every command gets those versions, whatever the machine has installed. Switch branch, and the tools switch too.',
    note: 'On Linux and Apple silicon Macs, with Nix or a container engine.',
  },
  {
    name: 'Fast',
    title: 'The quickest check is the one you don’t repeat',
    body: 'Same code, same tools, same command? You already have the answer. heph reuses the result, whoever ran it first, and runs it again when something it depends on changes.',
    note: 'Shared through your own S3, GCS or Azure bucket, between machines of the same platform.',
  },
  {
    name: 'Reproducible',
    title: 'Repeat a CI run at your desk',
    body: 'A command sees only what the repo declares: its inputs, its tools and its settings. So a check means the same thing wherever it runs, and your agent can reproduce a failure before it fixes it.',
    roadmap: true,
    note: 'OS-level isolation, to block files a command didn’t declare.',
  },
  {
    name: 'Provable',
    title: 'Know what “passed” means',
    body: 'Every result can tell you which code it checked, with which tools, and who ran it. Results are signed, so CI can accept the work your agent already did.',
    roadmap: true,
    note: 'Signed results. Today, you can look up the inputs behind any result.',
  },
];

/** The four promises. Anything not shipped yet says so at the foot of its card. */
export function Promises() {
  return (
    <section className="heph-band heph-tint">
      <EdgeCrosses />
      <div className="heph-in">
        <h2>One way to run everything, four promises</h2>
        <div className="heph-cards">
          {PROMISES.map((p) => (
            <article key={p.name} className="heph-card">
              <Corners />
              <p className="heph-card-name">{p.name}</p>
              <h3>{p.title}</h3>
              <p>{p.body}</p>
              <p className="heph-card-note">
                {p.roadmap ? <b>On the roadmap: </b> : null}
                {p.note}
              </p>
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}

const BUILD_FILE = `tools = target(
    name = "tools",
    driver = "nix",
    nixpkgs = "github:NixOS/nixpkgs/25.05",
    packages = ["pkgs.ripgrep"],
    programs = ["rg"],
)

target(
    name = "version",
    driver = "bash",
    tools = tools,
    run = "rg --version | head -1 > $OUT",
    out = "version.txt",
)`;

/** A pinned tool, in full, and what running it prints. */
export function Toolchain() {
  return (
    <section className="heph-band">
      <EdgeCrosses />
      <div className="heph-in heph-split heph-split-code">
        <div>
          <h2>The tools come with the code</h2>
          <div className="heph-prose">
            <p>
              Two machines can run the same command with two different compilers, and then they
              aren’t running the same check. So the version lives in the repo, next to the code
              that needs it.
            </p>
            <p>
              Whoever runs this gets ripgrep 14.1.1. On a branch that pins an older one, they get
              the older one. Nothing to upgrade, and nothing to downgrade on the way back.
            </p>
            <p>
              <Link to="/docs/concepts/runners">Use a whole devenv shell or container instead</Link>
            </p>
          </div>
        </div>
        <div className="heph-code">
          <p>BUILD</p>
          {/* Focusable so a keyboard user can scroll the code sideways. */}
          {/* eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex */}
          <pre tabIndex={0}>{BUILD_FILE}</pre>
          <pre className="heph-code-out">
            <b>$ heph run //:version --cat-out</b>
            {'\nripgrep 14.1.1'}
          </pre>
        </div>
      </div>
    </section>
  );
}

const MORE: { title: string; body: string }[] = [
  {
    title: 'Any command',
    body: 'Tests, linters, code generation, container images, deploys. If it runs in a shell, it runs in heph.',
  },
  {
    title: 'Credentials where they’re needed',
    body: 'A command names the access it needs, and heph gets it wherever the command runs.',
  },
  {
    title: 'Approvals for the big ones',
    body: 'A deploy can wait until a person says yes.',
  },
  {
    title: 'Inside the CI you have',
    body: 'Your CI service still decides when and where. heph takes care of what runs.',
  },
];

export function More() {
  return (
    <section className="heph-band heph-tint">
      <EdgeCrosses />
      <div className="heph-in">
        <h2>It doesn’t care whether you’d call it a build</h2>
        <div className="heph-more">
          {MORE.map((m) => (
            <div key={m.title}>
              <h3>{m.title}</h3>
              <p>{m.body}</p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

// Text next to a link is one string on purpose: HTML minification merges
// neighbouring text nodes, which React would then report as a mismatch.
const QUESTIONS: { id: string; q: ReactNode; a: ReactNode }[] = [
  {
    id: 'nix',
    q: 'Why not just use Nix or devenv?',
    a: 'Do. heph uses them to supply the tools. It adds the part that runs the commands: which tools each one needs, what it depends on, and whether it has to run again.',
  },
  {
    id: 'task',
    q: (
      <>
        {'Why not '}
        <code>just</code>
        {' or '}
        <code>task</code>
        ?
      </>
    ),
    a: 'They give a command a name, then run it with whatever tools each machine has. So the same recipe can pass for you and fail in CI. heph brings the right tools with the command, and shares the result, so your agent and CI don’t redo what you already ran. You can move your recipes over one at a time.',
  },
  {
    id: 'scripts',
    q: 'Will my scripts work as they are?',
    a: 'Yes, once you list the tools each one uses. heph doesn’t pick up whatever else is on the machine, so a script that works for you works for everyone on the repo.',
  },
  {
    id: 'trust',
    q: 'Can I trust a result from another machine?',
    a: (
      <>
        {'You decide who can write to the shared cache, and you can give anyone else '}
        <Link to="/docs/guides/remote-cache">read-only access</Link>
        . Signed results are on the roadmap.
      </>
    ),
  },
  {
    id: 'sandbox',
    q: 'How do I know a result is right?',
    a: (
      <>
        {'Each command runs in its own sandbox, with the inputs, tools and settings you declare. Declare what a command uses, and heph knows exactly when a result still holds and when to run it again. '}
        <Link to="/docs/concepts/sandbox">How the sandbox works</Link>
        .
      </>
    ),
  },
  {
    id: 'production',
    q: 'Is it ready for production?',
    a: 'heph is alpha, so expect breaking changes. Start with one slow check that you can afford to rerun.',
  },
];

export function Questions() {
  return (
    <section className="heph-band">
      <EdgeCrosses />
      <div className="heph-in">
        <h2>Straight answers</h2>
        <dl className="heph-faq">
          {QUESTIONS.map(({ id, q, a }) => (
            <div key={id}>
              <dt>{q}</dt>
              <dd>{a}</dd>
            </div>
          ))}
        </dl>
      </div>
    </section>
  );
}
