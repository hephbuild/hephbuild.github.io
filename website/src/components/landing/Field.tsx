import { useEffect, useRef } from 'react';
import { startField } from './fieldEngine';

const QUIET = 'h1, h2, p, .heph-actions, .heph-install';
const COVER = '.heph-demo';

/**
 * The ambient glyph field of a blue band. Put it first inside the band: it
 * fills the band, sits behind the content and never takes the pointer.
 */
export function Field() {
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const el = canvas.current;
    const host = el?.parentElement;
    if (!el || !host) return undefined;
    return startField(el, host, { ink: '#fff', quiet: QUIET, cover: COVER });
  }, []);

  return <canvas ref={canvas} className="heph-field" aria-hidden="true" />;
}
