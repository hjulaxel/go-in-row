import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** Minimal document/window doubles: the blink only needs title, hidden and events. */
function fakeDom() {
  const listeners = new Map<string, Set<() => void>>();
  const target = () => ({
    addEventListener: (type: string, fn: () => void) => {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type)!.add(fn);
    },
    removeEventListener: (type: string, fn: () => void) => listeners.get(type)?.delete(fn),
  });
  const doc = { title: 'Go in Row', hidden: true, ...target() };
  const win = {
    setInterval: (fn: () => void, ms: number) => setInterval(fn, ms),
    clearInterval: (id: number) => clearInterval(id),
    ...target(),
  };
  const fire = (type: string) => [...(listeners.get(type) ?? [])].forEach((fn) => fn());
  const count = () => [...listeners.values()].reduce((n, s) => n + s.size, 0);
  return { doc, win, fire, count };
}

describe('flashTitle', () => {
  let dom: ReturnType<typeof fakeDom>;
  let notify: typeof import('./notify');

  beforeEach(async () => {
    vi.useFakeTimers();
    dom = fakeDom();
    vi.stubGlobal('document', dom.doc);
    vi.stubGlobal('window', dom.win);
    vi.resetModules();
    notify = await import('./notify');
  });
  afterEach(() => {
    notify.stopFlashTitle();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('blinks and restores the title when the tab becomes visible', () => {
    notify.flashTitle('Your turn');
    vi.advanceTimersByTime(1000);
    expect(dom.doc.title).toBe('● Your turn');
    vi.advanceTimersByTime(1000);
    expect(dom.doc.title).toBe('Go in Row');
    vi.advanceTimersByTime(1000);
    dom.doc.hidden = false;
    dom.fire('visibilitychange');
    expect(dom.doc.title).toBe('Go in Row');
    vi.advanceTimersByTime(5000);
    expect(dom.doc.title).toBe('Go in Row');
    expect(dom.count()).toBe(0);
  });

  it('adopts a title the page sets while blinking (the game page opening)', () => {
    notify.flashTitle('Your game started');
    vi.advanceTimersByTime(1000);
    expect(dom.doc.title).toBe('● Your game started');
    // The game page renders and sets its own title.
    dom.doc.title = 'Your turn · vs bob · Go in Row';
    vi.advanceTimersByTime(1000);
    expect(dom.doc.title).toBe('● Your game started');
    vi.advanceTimersByTime(1000);
    expect(dom.doc.title).toBe('Your turn · vs bob · Go in Row');
    vi.advanceTimersByTime(1000);
    dom.doc.hidden = false;
    dom.fire('focus');
    expect(dom.doc.title).toBe('Your turn · vs bob · Go in Row');
  });

  it('keeps a title the page set after the last blink when it stops', () => {
    notify.flashTitle('Your game started');
    vi.advanceTimersByTime(2000);
    dom.doc.title = 'bob vs alice · Go in Row';
    dom.doc.hidden = false;
    dom.fire('visibilitychange');
    expect(dom.doc.title).toBe('bob vs alice · Go in Row');
  });

  it('does not stop while the tab is still hidden, and a new blink replaces the old one', () => {
    notify.flashTitle('New challenge');
    dom.fire('focus'); // still hidden
    vi.advanceTimersByTime(1000);
    expect(dom.doc.title).toBe('● New challenge');
    notify.flashTitle('Your turn');
    expect(dom.doc.title).toBe('Go in Row');
    expect(dom.count()).toBe(2); // one visibilitychange + one focus listener
    vi.advanceTimersByTime(1000);
    expect(dom.doc.title).toBe('● Your turn');
  });
});
