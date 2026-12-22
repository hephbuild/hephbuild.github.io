import { useEffect, type RefObject } from 'react';

type Corner = 'tl' | 'tr' | 'bl' | 'br';
const CORNERS: Corner[] = ['tl', 'tr', 'bl', 'br'];

/** How close the pointer gets before a cross starts to turn. */
const REACH = 120;

/** A registration cross. Its corner class puts it on a real intersection. */
export function Cross({ at }: { at: Corner }) {
  return <span className={`heph-x heph-x-${at}`} aria-hidden="true" />;
}

/** A cross on each corner of a `position: relative` parent. */
export function Corners() {
  return (
    <>
      {CORNERS.map((at) => <Cross key={at} at={at} />)}
    </>
  );
}

/**
 * The two hairlines down the edges of the 1200px measure, with a cross where
 * each meets the top of its band. Goes first inside a band.
 */
export function Rules() {
  return (
    <span className="heph-rules" aria-hidden="true">
      <Cross at="tl" />
      <Cross at="tr" />
    </span>
  );
}

interface Mark { el: HTMLElement; x: number; y: number; near: number; }

/** Crosses turn and light up as the pointer comes near them. */
export function useNearbyCrosses(root: RefObject<HTMLElement>): void {
  useEffect(() => {
    const el = root.current;
    if (!el) return undefined;
    let marks: Mark[] | undefined;
    let frame = 0;
    let px = 0;
    let py = 0;

    // Page positions, so scrolling doesn't mean measuring again.
    function measure(): Mark[] {
      return Array.from(el!.querySelectorAll<HTMLElement>('.heph-x'))
        .map((x) => ({ el: x, r: x.getBoundingClientRect() }))
        .filter(({ r }) => r.width > 0)
        .map(({ el: x, r }) => ({
          el: x,
          x: r.left + r.width / 2 + window.scrollX,
          y: r.top + r.height / 2 + window.scrollY,
          near: 0,
        }));
    }

    function update(): void {
      frame = 0;
      marks ??= measure();
      marks.forEach((m) => {
        const d = Math.hypot(m.x - px, m.y - py);
        const near = Math.round(Math.max(0, 1 - d / REACH) * 20) / 20;
        if (near === m.near) return;
        Object.assign(m, { near });
        if (near) m.el.style.setProperty('--near', String(near));
        else m.el.style.removeProperty('--near');
      });
    }

    function onMove(e: PointerEvent): void {
      if (e.pointerType !== 'mouse') return;
      px = e.pageX;
      py = e.pageY;
      if (!frame) frame = requestAnimationFrame(update);
    }

    const resized = new ResizeObserver(() => {
      marks?.forEach((m) => m.el.style.removeProperty('--near'));
      marks = undefined;
    });
    resized.observe(el);
    window.addEventListener('pointermove', onMove, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      resized.disconnect();
      window.removeEventListener('pointermove', onMove);
    };
  }, [root]);
}
