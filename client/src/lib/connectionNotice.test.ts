import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createConnectionNotice, type ConnectionNotice } from './connectionNotice';

describe('connection notice', () => {
  let shown: boolean;
  let notice: ConnectionNotice;
  const make = (connected: boolean, visible = true) => {
    shown = false;
    notice = createConnectionNotice({ connected, visible }, (v) => (shown = v), 5000);
  };

  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    notice.dispose();
    vi.useRealTimers();
  });

  it('stays quiet while the first connection is made quickly', () => {
    make(false);
    vi.advanceTimersByTime(1500);
    notice.setConnected(true);
    vi.advanceTimersByTime(10_000);
    expect(shown).toBe(false);
  });

  it('says so when the first connection takes too long', () => {
    make(false);
    vi.advanceTimersByTime(4999);
    expect(shown).toBe(false);
    vi.advanceTimersByTime(1);
    expect(shown).toBe(true);
  });

  it('ignores a short drop', () => {
    make(true);
    notice.setConnected(false);
    vi.advanceTimersByTime(3000);
    notice.setConnected(true);
    vi.advanceTimersByTime(10_000);
    expect(shown).toBe(false);
  });

  it('shows a long drop and hides it as soon as the connection is back', () => {
    make(true);
    notice.setConnected(false);
    vi.advanceTimersByTime(5000);
    expect(shown).toBe(true);
    notice.setConnected(true);
    expect(shown).toBe(false);
  });

  it('measures each drop on its own', () => {
    make(true);
    notice.setConnected(false);
    vi.advanceTimersByTime(4000);
    notice.setConnected(true);
    notice.setConnected(false);
    vi.advanceTimersByTime(4000);
    expect(shown).toBe(false);
    vi.advanceTimersByTime(1000);
    expect(shown).toBe(true);
  });

  it('does not count time while the page is hidden, and gives a returning tab a fresh grace', () => {
    make(true);
    notice.setVisible(false);
    notice.setConnected(false);
    vi.advanceTimersByTime(60_000);
    expect(shown).toBe(false);
    notice.setVisible(true);
    vi.advanceTimersByTime(2000);
    notice.setConnected(true);
    vi.advanceTimersByTime(10_000);
    expect(shown).toBe(false);
  });

  it('hides the notice while the page is hidden and brings it back after the grace', () => {
    make(true);
    notice.setConnected(false);
    vi.advanceTimersByTime(5000);
    expect(shown).toBe(true);
    notice.setVisible(false);
    expect(shown).toBe(false);
    notice.setVisible(true);
    vi.advanceTimersByTime(5000);
    expect(shown).toBe(true);
  });
});
