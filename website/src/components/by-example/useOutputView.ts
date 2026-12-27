import { useSyncExternalStore } from 'react';

export type OutputView = 'terminal' | 'ci';

const KEY = 'heph.by-example.output';
const listeners = new Set<() => void>();

// Used when the browser refuses storage, so the choice still holds on this page.
let current: OutputView | null = null;

function read(): OutputView {
  if (current === null) {
    try {
      current = localStorage.getItem(KEY) === 'ci' ? 'ci' : 'terminal';
    } catch {
      current = 'terminal';
    }
  }
  return current;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function set(view: OutputView) {
  current = view;
  try {
    localStorage.setItem(KEY, view);
  } catch {
    // Not remembered for the next visit.
  }
  listeners.forEach((listener) => listener());
}

/** Whether to show what heph prints in a terminal or in CI: one choice for every example. */
export function useOutputView(): [OutputView, (view: OutputView) => void] {
  return [useSyncExternalStore(subscribe, read, () => 'terminal' as const), set];
}
