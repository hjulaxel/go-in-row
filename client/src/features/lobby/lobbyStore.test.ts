/**
 * Lobby store: subscription ref-counting, REST vs socket ordering and the
 * optimistic/hidden seek overlays. The socket and REST client are faked.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LobbySnapshot, PublicUser, Seek } from '@gir/shared';

type Handler = (...args: unknown[]) => void;

const fake = vi.hoisted(() => {
  const handlers = new Map<string, Handler[]>();
  return {
    handlers,
    emitted: [] as { event: string; payload?: unknown }[],
    connected: true,
    ackResult: { ok: true } as { ok: boolean; error?: string },
    restResult: null as unknown,
    restDeferred: null as null | { resolve: (v: unknown) => void; reject: (e: unknown) => void },
    fire(event: string, ...args: unknown[]) {
      for (const h of handlers.get(event) ?? []) h(...args);
    },
  };
});

vi.mock('../../lib/socket', () => ({
  socket: {
    get connected() {
      return fake.connected;
    },
    on(event: string, h: Handler) {
      fake.handlers.set(event, [...(fake.handlers.get(event) ?? []), h]);
    },
    emit(event: string, payload?: unknown) {
      fake.emitted.push({ event, payload });
    },
  },
  emitAck: async (event: string, payload: unknown) => {
    fake.emitted.push({ event, payload });
    return fake.ackResult;
  },
}));

vi.mock('../../lib/api', () => ({
  api: {
    get: () =>
      new Promise((resolve, reject) => {
        fake.restDeferred = { resolve, reject };
      }),
  },
  errorMessage: (e: unknown) => (e instanceof Error ? e.message : 'error'),
}));

const store = await import('./lobbyStore');

const me: PublicUser = { id: 'me', username: 'me', rating: 1500, provisional: true, isBot: false, isGuest: false, isFounder: false, avatarUrl: null };
const bot: PublicUser = { id: 'bot', username: 'Kestrel', rating: 1760, provisional: false, isBot: true, isGuest: false, isFounder: false, avatarUrl: null };

const mkSeek = (id: string, user: PublicUser, corr = false): Seek => ({
  id,
  user,
  timeControl: corr ? { kind: 'correspondence', daysPerMove: 3 } : { kind: 'realtime', initial: 300, increment: 3 },
  rated: false,
  color: 'random',
  createdAt: '2026-12-20T10:00:00Z',
});

const snap = (seeks: Seek[], correspondence: Seek[] = []): LobbySnapshot => ({
  seeks,
  correspondence,
  liveGames: [],
  counts: { online: 5, games: 2 },
});

const ids = () => {
  const v = store.getLobbyView();
  return { live: v.seeks.map((s) => s.id), corr: v.correspondence.map((s) => s.id) };
};

let release: (() => void) | null = null;

/** Let pending promise callbacks run. */
const flush = async () => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
};

/** Fake time only moves forward across tests (the store remembers when snapshots arrived). */
let clock = Date.now();

beforeEach(() => {
  vi.useFakeTimers();
  clock += 3_600_000;
  vi.setSystemTime(clock);
  fake.emitted.length = 0;
  fake.connected = true;
  fake.ackResult = { ok: true };
  release = store.retainLobby();
});

afterEach(() => {
  release?.();
  release = null;
  // Reset to an empty lobby for the next test: past every grace period, then an empty snapshot.
  vi.advanceTimersByTime(60_000);
  fake.fire('lobby:snapshot', snap([]));
  clock = Date.now();
  vi.useRealTimers();
});

describe('lobby store', () => {
  it('subscribes once for nested consumers and unsubscribes after the last one', () => {
    const second = store.retainLobby();
    expect(fake.emitted.filter((e) => e.event === 'lobby:subscribe')).toHaveLength(1);
    second();
    second(); // releasing twice is harmless
    expect(fake.emitted.some((e) => e.event === 'lobby:unsubscribe')).toBe(false);
    release?.();
    release = null;
    expect(fake.emitted.filter((e) => e.event === 'lobby:unsubscribe')).toHaveLength(1);
  });

  it('re-subscribes on reconnect only while someone is watching', () => {
    fake.emitted.length = 0;
    fake.fire('connect');
    expect(fake.emitted.map((e) => e.event)).toEqual(['lobby:subscribe']);
    release?.();
    release = null;
    fake.emitted.length = 0;
    fake.fire('connect');
    expect(fake.emitted).toEqual([]);
  });

  it('ignores a REST snapshot that arrives after a socket snapshot', async () => {
    fake.fire('lobby:snapshot', snap([mkSeek('fresh', bot)]));
    fake.restDeferred?.resolve(snap([mkSeek('stale', bot)]));
    await flush();
    expect(ids().live).toEqual(['fresh']);
    expect(store.getLobbyView().ready).toBe(true);
  });

  it('keeps counts from the broadcast between snapshots', () => {
    fake.fire('lobby:snapshot', snap([]));
    fake.fire('counts', { online: 42, games: 7 });
    expect(store.getLobbyView().counts).toEqual({ online: 42, games: 7 });
  });

  it('shows an acknowledged seek until a snapshot confirms it, surviving one stale snapshot', () => {
    fake.fire('lobby:snapshot', snap([mkSeek('b1', bot)]));
    store.addOptimisticSeek(mkSeek('mine', me), true);
    expect(ids().live).toEqual(['b1', 'mine']);
    expect(store.seekAllowsBots('mine')).toBe(true);

    // A broadcast built just before the seek existed.
    fake.fire('lobby:snapshot', snap([mkSeek('b1', bot)]));
    expect(ids().live).toEqual(['b1', 'mine']);

    // The confirming snapshot: no duplicate.
    fake.fire('lobby:snapshot', snap([mkSeek('b1', bot), mkSeek('mine', me)]));
    expect(ids().live).toEqual(['b1', 'mine']);
    // Taken by an opponent: gone with the next snapshot.
    fake.fire('lobby:snapshot', snap([mkSeek('b1', bot)]));
    expect(ids().live).toEqual(['b1']);
  });

  it('drops an unconfirmed optimistic seek after the grace period', () => {
    store.addOptimisticSeek(mkSeek('ghost', me), false);
    vi.advanceTimersByTime(500);
    fake.fire('lobby:snapshot', snap([]));
    expect(ids().live).toEqual(['ghost']);
    vi.advanceTimersByTime(3_000);
    expect(ids().live).toEqual([]);
  });

  it('keeps an optimistic seek while no snapshot has arrived since', () => {
    store.addOptimisticSeek(mkSeek('waiting', me), false);
    vi.advanceTimersByTime(10_000);
    expect(ids().live).toEqual(['waiting']);
  });

  it('files correspondence seeks separately and replaces my previous live seek', () => {
    fake.fire('lobby:snapshot', snap([mkSeek('old', me)], [mkSeek('c1', bot, true)]));
    store.addOptimisticSeek(mkSeek('new', me), true);
    store.addOptimisticSeek(mkSeek('c2', me, true), false);
    expect(ids()).toEqual({ live: ['new'], corr: ['c1', 'c2'] });
  });

  it('hides a canceled seek at once and restores it if the server refuses', async () => {
    fake.fire('lobby:snapshot', snap([mkSeek('mine', me), mkSeek('b1', bot)]));
    fake.ackResult = { ok: false, error: 'Seek not found.' };
    const pending = store.cancelSeek('mine');
    expect(ids().live).toEqual(['b1']);
    await expect(pending).resolves.toBe('Seek not found.');
    expect(ids().live).toEqual(['mine', 'b1']);
  });

  it('keeps a canceled seek hidden through snapshots that still list it', async () => {
    fake.fire('lobby:snapshot', snap([mkSeek('mine', me)]));
    await expect(store.cancelSeek('mine')).resolves.toBeNull();
    fake.fire('lobby:snapshot', snap([mkSeek('mine', me)]));
    expect(ids().live).toEqual([]);
    fake.fire('lobby:snapshot', snap([]));
    // Once the server dropped it, the hidden set is cleared and filters nothing else.
    fake.fire('lobby:snapshot', snap([mkSeek('b2', bot)]));
    expect(ids().live).toEqual(['b2']);
  });

  it('reports a failed first load and recovers on retry', async () => {
    vi.resetModules();
    const fresh = await import('./lobbyStore');
    const rel = fresh.retainLobby();
    fake.restDeferred?.reject(new Error('offline'));
    await flush();
    expect(fresh.getLobbyView()).toMatchObject({ ready: false, error: 'offline' });
    fresh.reloadLobby();
    expect(fresh.getLobbyView().error).toBeNull();
    fake.restDeferred?.resolve(snap([mkSeek('b1', bot)]));
    await flush();
    expect(fresh.getLobbyView()).toMatchObject({ ready: true, error: null });
    expect(fresh.getLobbyView().seeks.map((x) => x.id)).toEqual(['b1']);
    rel();
  });
});
