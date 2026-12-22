import {
  useEffect, useRef, useState, type CSSProperties,
} from 'react';

type Role = 'ran' | 'reused' | 'too';

interface Place {
  who: string;
  file: string;
  use: string;
  notes: string[];
}

const PLACES: Place[] = [
  {
    who: 'You',
    file: 'README.md',
    use: 'How people set up',
    notes: [
      'Install Go 1.24, not 1.25.',
      'On the release branch? Downgrade to 1.23.',
      'Passes here, fails in CI? Ask around.',
    ],
  },
  {
    who: 'Your agent',
    file: 'AGENTS.md',
    use: 'How agents set up',
    notes: [
      'Install the same Go as README.md.',
      'Linter missing? Find the right version.',
      'Can’t reproduce a CI failure? Guess.',
    ],
  },
  {
    who: 'CI',
    file: 'ci.yml',
    use: 'How CI sets up',
    notes: [
      '# keep in sync with README.md',
      '# release branch needs its own Go',
      '# failed? try running it again',
    ],
  },
];

const SAID: Record<Role, string> = { ran: 'ran it', reused: 'reused it', too: 'did too' };

/** When the setup notes have all been crossed out and the first run starts. */
const FIRST_RUN_MS = 1900;
const REPLAY_MS = 300;
const STORY_MS = 2300;

function roleOf(place: number, origin: number): Role {
  if (place === origin) return 'ran';
  const firstOther = origin === 0 ? 1 : 0;
  return place === firstOther ? 'reused' : 'too';
}

function outcome(origin: number): string {
  const others = PLACES.map((_, i) => i).filter((i) => i !== origin);
  return [origin, ...others]
    .map((i) => `${PLACES[i]?.who} ${SAID[roleOf(i, origin)]}.`)
    .join(' ');
}

function Stamp({ who, role, distance }: { who: string; role: Role; distance: number }) {
  return (
    <div
      className="heph-stamp"
      data-role={role}
      style={{ '--hop': `${(distance - 1) * 0.14 + 0.06}s` } as CSSProperties}
    >
      <span className="heph-stamp-box" aria-hidden="true">
        <svg viewBox="0 0 104 30" preserveAspectRatio="none">
          <rect className="heph-stamp-slot" x="1" y="1" width="102" height="28" />
        </svg>
        <span className="heph-stamp-wait">running</span>
        <span className="heph-stamp-ink">
          <svg viewBox="0 0 104 30" preserveAspectRatio="none">
            <rect className="heph-stamp-line" x="1" y="1" width="102" height="28" pathLength="1" />
          </svg>
          <span className="heph-stamp-word">✓ passed</span>
        </span>
      </span>
      <small>
        <b>{who}</b>
        {' '}
        <em>{SAID[role]}</em>
      </small>
    </div>
  );
}

/**
 * Three setup guides get crossed out and one command replaces them. One place
 * runs it, and the same result then lands on the other two. Plays once on load;
 * the button replays it from the next place. The markup is the finished state,
 * so it still tells the story with reduced motion or without JavaScript.
 */
export function RunAnywhere() {
  const [origin, setOrigin] = useState(1);
  const [plays, setPlays] = useState(0);
  const [announced, setAnnounced] = useState('');
  const root = useRef<HTMLDivElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>();

  useEffect(() => {
    // Start somewhere different each visit, unless hydration came so late that
    // the first run is already on screen.
    const elapsed = Number(root.current?.querySelector('del')?.getAnimations()[0]?.currentTime ?? 0);
    if (elapsed < FIRST_RUN_MS - 500) setOrigin(Math.floor(Math.random() * PLACES.length));
    return () => clearTimeout(timer.current);
  }, []);

  function replay(): void {
    const next = (origin + 1) % PLACES.length;
    setOrigin(next);
    setPlays((n) => n + 1);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setAnnounced(outcome(next)), STORY_MS);
  }

  const start = plays === 0 ? FIRST_RUN_MS : REPLAY_MS;

  return (
    <div className="heph-demo" ref={root} style={{ '--start': `${start}ms` } as CSSProperties}>
      <div className="heph-docs">
        {PLACES.map((p, i) => (
          <div key={p.file} className="heph-doc">
            <div className="heph-doc-head">
              <div>
                <h2>{p.file}</h2>
                <p>{p.use}</p>
              </div>
              <Stamp
                key={plays}
                who={p.who}
                role={roleOf(i, origin)}
                distance={Math.abs(i - origin)}
              />
            </div>
            <ul>
              {p.notes.map((note, j) => (
                <li key={note}>
                  <del style={{ '--delay': `${0.5 + (i * p.notes.length + j) * 0.12}s` } as CSSProperties}>
                    {note}
                  </del>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
      <div className="heph-one">
        <div>
          <code>heph run //app:test</code>
          <button type="button" className="heph-again" onClick={replay}>
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <path d="M13.5 8a5.5 5.5 0 1 1-1.6-3.9M13.5 2v3h-3" />
            </svg>
            Run it from somewhere else
          </button>
          <span className="heph-sr" aria-live="polite">{announced}</span>
        </div>
        <p>
          One line for all three. The repo pins the tools, so you can repeat a CI run at your desk,
          and so can your agent.
        </p>
      </div>
    </div>
  );
}
