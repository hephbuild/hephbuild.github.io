/* The ambient field behind the blue bands: a grid of faint glyphs with one
   resting pattern. Anything that disturbs it (the first paint, the pointer, a
   click, a stamp landing in the demo) turns cells into hex digits for a moment,
   and they settle back into exactly the same pattern. Nothing is drawn while
   the field is at rest. */

/** Sparse to dense. The ridges are drawn with the slash from the logo. */
const REST = ' ·:-=+/';
const HEX = '0123456789abcdef';
const GLYPHS = REST + HEX;

const FONT_PX = 13;
const CELL_W = 9;
const CELL_H = 17;
/** 30 frames a second is plenty for something this quiet. */
const FRAME_MS = 33;
const SETTLE_S = 0.2;
const RING_PX = 56;
const SCRAMBLE_ABOVE = 0.16;
const DIGIT_SHARE = 0.45;
/** Brightest a glyph gets. White text over it still clears 4.5:1 on the blue. */
const MAX_ALPHA = 0.2;
const POINTER_REACH = 84;
const AMBIENT_MS: [number, number] = [5200, 9500];

interface Ripple {
  x: number;
  y: number;
  born: number;
  amp: number;
  /** px per second. */
  speed: number;
  /** How far it travels before it has faded out. */
  reach: number;
  /** The first paint: everything ahead of the front is still unsettled. */
  hold?: boolean;
  started?: boolean;
}

interface Box { x: number; y: number; w: number; h: number; }

export interface FieldOptions {
  /** Glyph colour. */
  ink: string;
  /** Elements the field stays quiet around. */
  quiet: string;
  /** Opaque elements, with nothing to draw behind them. */
  cover: string;
}

function hash(x: number, y: number): number {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return s - Math.floor(s);
}

function ease(t: number): number {
  return t * t * (3 - 2 * t);
}

function noise(x: number, y: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = ease(x - ix);
  const fy = ease(y - iy);
  const top = hash(ix, iy) + (hash(ix + 1, iy) - hash(ix, iy)) * fx;
  const bottom = hash(ix, iy + 1) + (hash(ix + 1, iy + 1) - hash(ix, iy + 1)) * fx;
  return top + (bottom - top) * fy;
}

/** The resting pattern, 0 to 1: contour lines over slow terrain. */
function terrain(x: number, y: number): number {
  const height = 0.62 * noise(x / 330, y / 250) + 0.38 * noise(x / 140 + 31, y / 110 + 7);
  const contour = Math.abs(((height * 9) % 1) - 0.5) * 2;
  return contour ** 1.6 * (0.45 + 0.55 * height);
}

function gap(from: number, size: number, at: number): number {
  return Math.max(from - at, 0, at - (from + size));
}

/**
 * Runs the field on `canvas`, sized to `host`. Returns the cleanup.
 */
export function startField(
  target: HTMLCanvasElement,
  host: HTMLElement,
  { ink, quiet, cover }: FieldOptions,
): () => void {
  const canvas = target;
  const maybe = canvas.getContext('2d');
  if (!maybe) return () => {};
  const ctx: CanvasRenderingContext2D = maybe;
  const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const atlas = document.createElement('canvas');

  let dpr = 1;
  let cw = CELL_W;
  let lh = CELL_H;
  let cols = 0;
  let rows = 0;
  let rest = new Uint8Array(0);
  let shown = new Uint8Array(0);
  let base = new Float32Array(0);
  let calm = new Float32Array(0);
  let heat = new Float32Array(0);
  let alpha = new Float32Array(0);
  /** Cells a passing front turns into digits. The rest only brighten. */
  let digits = new Uint8Array(0);

  let ripples: Ripple[] = [];
  const pointer = { x: 0, y: 0, at: -1e9 };
  let onScreen = false;
  let raf = 0;
  let last = 0;
  let ambient: ReturnType<typeof setTimeout> | undefined;
  let relayout = 0;
  let disposed = false;

  function boxes(selector: string, origin: DOMRect): Box[] {
    if (!selector) return [];
    return Array.from(host.querySelectorAll(selector)).map((el) => {
      const r = el.getBoundingClientRect();
      return {
        x: (r.left - origin.left) * dpr,
        y: (r.top - origin.top) * dpr,
        w: r.width * dpr,
        h: r.height * dpr,
      };
    });
  }

  function drawAtlas(): void {
    atlas.width = cw * GLYPHS.length;
    atlas.height = lh;
    const a = atlas.getContext('2d');
    if (!a) return;
    a.font = `500 ${FONT_PX * dpr}px "IBM Plex Mono", ui-monospace, monospace`;
    a.textAlign = 'center';
    a.textBaseline = 'middle';
    a.fillStyle = ink;
    GLYPHS.split('').forEach((glyph, i) => a.fillText(glyph, (i + 0.5) * cw, lh / 2));
  }

  function paint(i: number, glyph: number, a: number): void {
    const x = (i % cols) * cw;
    const y = Math.floor(i / cols) * lh;
    ctx.clearRect(x, y, cw, lh);
    shown[i] = glyph;
    alpha[i] = a;
    if (glyph === 0 || a <= 0) return;
    ctx.globalAlpha = a;
    ctx.drawImage(atlas, glyph * cw, 0, cw, lh, x, y, cw, lh);
  }

  /** Advances one frame. Returns whether anything is still unsettled. */
  function step(now: number, dt: number): boolean {
    const decay = Math.exp(-dt / SETTLE_S);
    const width = RING_PX * dpr;
    ripples = ripples.filter((r) => ((now - r.born) / 1000) * r.speed < r.reach + RING_PX);
    const radii = ripples.map((r) => ((now - r.born) / 1000) * r.speed * dpr);
    const near = now - pointer.at < 180;
    const reach = POINTER_REACH * dpr;
    let unsettled = ripples.length > 0 || near;

    for (let i = 0; i < heat.length; i += 1) {
      const q = calm[i] ?? 0;
      if (q > 0) {
        const x = ((i % cols) + 0.5) * cw;
        const y = (Math.floor(i / cols) + 0.5) * lh;
        let h = (heat[i] ?? 0) * decay;
        for (let k = 0; k < ripples.length; k += 1) {
          const r = ripples[k] as Ripple;
          const d = Math.hypot(x - r.x, y - r.y);
          const behind = (radii[k] ?? 0) - d;
          if (r.hold && behind < 0) {
            h = Math.max(h, r.amp);
          } else if (behind >= 0 && behind < width) {
            const fade = r.hold ? 1 : Math.max(0, 1 - (d / (r.reach * dpr)) ** 2);
            h = Math.max(h, r.amp * fade * (1 - behind / width));
          }
        }
        if (near) {
          const d = Math.hypot(x - pointer.x, y - pointer.y);
          if (d < reach) h = Math.max(h, 0.85 * (1 - d / reach) ** 2);
        }
        if (h < 0.03) h = 0;
        heat[i] = h;
        if (h > 0) unsettled = true;

        let glyph = shown[i] ?? 0;
        if (h <= SCRAMBLE_ABOVE) {
          glyph = rest[i] ?? 0;
          digits[i] = 0;
        } else {
          // Decided once per pass, and never right behind text.
          if (digits[i] === 0) digits[i] = q > 0.8 && Math.random() < DIGIT_SHARE ? 2 : 1;
          if (digits[i] === 2 && (glyph < REST.length || Math.random() < 0.2)) {
            glyph = REST.length + Math.floor(Math.random() * HEX.length);
          }
        }
        const lit = (glyph < REST.length ? (base[i] ?? 0) : 0.08 * q) + h * 0.12 * q;
        const a = Math.round(Math.min(MAX_ALPHA, lit) * 40) / 40;
        if (glyph !== shown[i] || a !== alpha[i]) paint(i, glyph, a);
      }
    }
    return unsettled;
  }

  function queueAmbient(): void {
    clearTimeout(ambient);
    if (still || !onScreen || document.hidden) return;
    const [min, max] = AMBIENT_MS;
    ambient = setTimeout(() => {
      ripples.push({
        x: Math.random() * canvas.width,
        y: Math.random() * canvas.height,
        born: performance.now(),
        amp: 0.5,
        speed: 230,
        reach: 520,
      });
      // eslint-disable-next-line @typescript-eslint/no-use-before-define
      wake();
    }, min + Math.random() * (max - min));
  }

  function frame(now: number): void {
    raf = requestAnimationFrame(frame);
    if (now - last < FRAME_MS - 2) return;
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    if (step(now, dt)) return;
    // Settled: stop drawing until something disturbs it again.
    cancelAnimationFrame(raf);
    raf = 0;
    queueAmbient();
  }

  function wake(): void {
    if (raf || still || !onScreen || document.hidden || disposed) return;
    clearTimeout(ambient);
    last = performance.now() - FRAME_MS;
    raf = requestAnimationFrame(frame);
  }

  function sleep(): void {
    cancelAnimationFrame(raf);
    raf = 0;
    clearTimeout(ambient);
  }

  function ripple(clientX: number, clientY: number, amp: number, reach: number): void {
    const r = canvas.getBoundingClientRect();
    ripples.push({
      x: (clientX - r.left) * dpr,
      y: (clientY - r.top) * dpr,
      born: performance.now(),
      amp,
      speed: 440,
      reach,
    });
    wake();
  }

  function layout(first: boolean): void {
    const r = host.getBoundingClientRect();
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    cw = Math.round(CELL_W * dpr);
    lh = Math.round(CELL_H * dpr);
    canvas.width = Math.max(1, Math.round(r.width * dpr));
    canvas.height = Math.max(1, Math.round(r.height * dpr));
    cols = Math.ceil(canvas.width / cw);
    rows = Math.ceil(canvas.height / lh);
    const n = cols * rows;
    rest = new Uint8Array(n);
    shown = new Uint8Array(n);
    base = new Float32Array(n);
    calm = new Float32Array(n);
    heat = new Float32Array(n);
    alpha = new Float32Array(n);
    digits = new Uint8Array(n);
    drawAtlas();

    const texts = boxes(quiet, r);
    const covers = boxes(cover, r);
    const soft = 64 * dpr;
    for (let i = 0; i < n; i += 1) {
      const x = ((i % cols) + 0.5) * cw;
      const y = (Math.floor(i / cols) + 0.5) * lh;
      const level = terrain(x / dpr, y / dpr);
      const glyph = Math.min(REST.length - 1, Math.floor(level * REST.length * 1.25));
      const hidden = covers.some((b) => gap(b.x, b.w, x) === 0 && gap(b.y, b.h, y) === 0);
      const d = texts.reduce(
        (m, b) => Math.min(m, Math.hypot(gap(b.x, b.w, x), gap(b.y, b.h, y))),
        soft,
      );
      const q = hidden ? 0 : 0.38 + 0.62 * ease(d / soft);
      rest[i] = glyph;
      calm[i] = q;
      base[i] = (0.055 + 0.1 * level) * q;
      if (q > 0 && (still || !first)) paint(i, glyph, Math.round((base[i] ?? 0) * 40) / 40);
    }
    if (still || !first) return;
    // Start as noise and settle from the top left, where reading starts.
    ripples = [{
      x: 0,
      y: 0,
      born: performance.now(),
      amp: 0.42,
      speed: 1500,
      reach: Math.hypot(r.width, r.height),
      hold: true,
    }];
    wake();
  }

  function onMove(e: PointerEvent): void {
    if (e.pointerType !== 'mouse' || !onScreen) return;
    const r = canvas.getBoundingClientRect();
    if (e.clientY < r.top - POINTER_REACH || e.clientY > r.bottom + POINTER_REACH) return;
    pointer.x = (e.clientX - r.left) * dpr;
    pointer.y = (e.clientY - r.top) * dpr;
    pointer.at = performance.now();
    wake();
  }

  function onDown(e: PointerEvent): void {
    const r = canvas.getBoundingClientRect();
    if (!onScreen || e.clientY < r.top || e.clientY > r.bottom) return;
    ripple(e.clientX, e.clientY, 0.9, 620);
  }

  // The demo's stamps: one is drawn, then the same one lands on the others.
  // Matched by element, because the build renames keyframes.
  function onStamp(e: AnimationEvent): void {
    const el = e.target as Element;
    const drawn = el.classList.contains('heph-stamp-line');
    if (!drawn && !el.classList.contains('heph-stamp-ink')) return;
    const r = el.getBoundingClientRect();
    ripple(r.left + r.width / 2, r.top + r.height / 2, drawn ? 1 : 0.6, drawn ? 1100 : 700);
  }

  function onVisibility(): void {
    if (document.hidden) sleep();
    else if (ripples.length > 0) wake();
    else queueAmbient();
  }

  let built = false;
  const resized = new ResizeObserver(() => {
    cancelAnimationFrame(relayout);
    relayout = requestAnimationFrame(() => {
      layout(!built);
      built = true;
    });
  });
  const seen = new IntersectionObserver((entries) => {
    onScreen = entries.some((entry) => entry.isIntersecting);
    // A band further down settles when it is first scrolled to, not before.
    if (onScreen) {
      ripples.filter((r) => r.hold && !r.started)
        .forEach((r) => Object.assign(r, { born: performance.now(), started: true }));
    }
    if (!onScreen) sleep();
    else if (ripples.length > 0) wake();
    else queueAmbient();
  });

  // Glyphs are measured once the mono font is in, or the atlas is drawn in a fallback.
  document.fonts.ready.then(() => {
    if (disposed) return;
    seen.observe(host);
    resized.observe(host);
    if (still) return;
    window.addEventListener('pointermove', onMove, { passive: true });
    window.addEventListener('pointerdown', onDown, { passive: true });
    host.addEventListener('animationend', onStamp);
    document.addEventListener('visibilitychange', onVisibility);
  });

  return () => {
    disposed = true;
    sleep();
    cancelAnimationFrame(relayout);
    seen.disconnect();
    resized.disconnect();
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerdown', onDown);
    host.removeEventListener('animationend', onStamp);
    document.removeEventListener('visibilitychange', onVisibility);
  };
}
