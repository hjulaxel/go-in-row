/**
 * Integration-test helpers: an in-memory server plus HTTP/socket clients
 * that keep their own session cookie (each TestClient = one browser).
 *
 *   const srv = await startTestServer();
 *   const alice = await srv.client();                 // guest session
 *   await alice.register('alice');                    // now a registered user
 *   const res = await alice.get<UserProfile>('/api/users/alice');
 *   const sock = await alice.socket();                // authenticated socket
 *   await srv.close();
 */
import { io as ioClient, type Socket } from 'socket.io-client';
import type { ClientToServerEvents, Me, ServerToClientEvents, SessionResponse } from '@gir/shared';
import { isBadUsername } from '../lib/wordFilter';
import { startServer, type RunningServer } from '../server';

export type TestSocket = Socket<ServerToClientEvents, ClientToServerEvents>;

export class TestClient {
  cookie = '';
  me!: Me;
  private sockets: TestSocket[] = [];
  constructor(private readonly base: string) {}

  async request<T>(method: string, path: string, body?: unknown): Promise<{ status: number; data: T }> {
    const res = await fetch(this.base + path, {
      method,
      headers: { 'content-type': 'application/json', ...(this.cookie ? { cookie: this.cookie } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const set = res.headers.getSetCookie?.() ?? [];
    for (const c of set) {
      const [pair] = c.split(';');
      if (pair.startsWith('gir_sid=')) this.cookie = pair.endsWith('=') ? '' : pair;
    }
    const text = await res.text();
    return { status: res.status, data: (text ? JSON.parse(text) : null) as T };
  }

  /** Like request() but throws on non-2xx. */
  async call<T>(method: string, path: string, body?: unknown): Promise<T> {
    const r = await this.request<T>(method, path, body);
    if (r.status >= 300) throw new Error(`${method} ${path} → ${r.status} ${JSON.stringify(r.data)}`);
    return r.data;
  }
  get<T>(path: string) {
    return this.call<T>('GET', path);
  }
  post<T>(path: string, body: unknown = {}) {
    return this.call<T>('POST', path, body);
  }
  patch<T>(path: string, body: unknown) {
    return this.call<T>('PATCH', path, body);
  }
  del<T>(path: string) {
    return this.call<T>('DELETE', path);
  }

  /** Send raw bytes (e.g. a picture) with this client's cookie; the reply is parsed as JSON. */
  async upload<T>(method: string, path: string, bytes: Uint8Array, contentType: string): Promise<{ status: number; data: T }> {
    const res = await fetch(this.base + path, {
      method,
      headers: { 'content-type': contentType, ...(this.cookie ? { cookie: this.cookie } : {}) },
      body: bytes,
    });
    const text = await res.text();
    return { status: res.status, data: (text ? JSON.parse(text) : null) as T };
  }

  async session(): Promise<Me> {
    this.me = (await this.get<SessionResponse>('/api/session')).user;
    return this.me;
  }

  async register(username: string, password = 'secret123'): Promise<Me> {
    if (!this.cookie) await this.session();
    this.me = (await this.post<SessionResponse>('/api/auth/register', { username, password })).user;
    return this.me;
  }

  async login(username: string, password = 'secret123'): Promise<Me> {
    this.me = (await this.post<SessionResponse>('/api/auth/login', { username, password })).user;
    return this.me;
  }

  /** Connected, authenticated socket. */
  async socket(): Promise<TestSocket> {
    const s: TestSocket = ioClient(this.base, {
      transports: ['websocket'],
      extraHeaders: this.cookie ? { cookie: this.cookie } : {},
      forceNew: true,
      reconnection: false,
    });
    this.sockets.push(s);
    await new Promise<void>((resolve, reject) => {
      s.once('connect', () => resolve());
      s.once('connect_error', reject);
    });
    return s;
  }

  /** Emit with ack and await the answer. */
  emit<E extends keyof ClientToServerEvents>(s: TestSocket, event: E, payload?: unknown): Promise<any> {
    return new Promise((resolve) => {
      if (payload === undefined) (s.emit as any)(event, resolve);
      else (s.emit as any)(event, payload, resolve);
    });
  }

  closeSockets(): void {
    for (const s of this.sockets) s.disconnect();
    this.sockets = [];
  }
}

export interface TestServer extends RunningServer {
  client(): Promise<TestClient>;
}

export async function startTestServer(opts: { houseBots?: boolean } = {}): Promise<TestServer> {
  const running = await startServer({ port: 0, databaseUrl: '', dataDir: 'memory', houseBots: opts.houseBots ?? false });
  const clients: TestClient[] = [];
  return {
    ...running,
    async client() {
      const c = new TestClient(running.url);
      await c.session();
      clients.push(c);
      return c;
    },
    async close() {
      for (const c of clients) c.closeSockets();
      await running.close();
    },
  };
}

/** Wait for the next `event` on a socket (with timeout). */
export function nextEvent<E extends keyof ServerToClientEvents>(
  s: TestSocket,
  event: E,
  timeoutMs = 5000,
  predicate: (...args: Parameters<ServerToClientEvents[E]>) => boolean = () => true,
): Promise<Parameters<ServerToClientEvents[E]>[0]> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      s.off(event, handler as never);
      reject(new Error(`Timed out waiting for ${String(event)}`));
    }, timeoutMs);
    const handler = (...args: Parameters<ServerToClientEvents[E]>) => {
      if (!predicate(...args)) return;
      clearTimeout(timer);
      s.off(event, handler as never);
      resolve(args[0]);
    };
    s.on(event, handler as never);
  });
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

let nameCounter = 0;
/**
 * A unique username the server accepts: prefix, a counter and 4 random
 * characters ("p12x7qa"). Names the word filter refuses are skipped ("p155…"
 * reads as "piss"), so registering with one never fails by chance.
 */
export function testUsername(prefix: string): string {
  for (;;) {
    const name = `${prefix}${++nameCounter}${Math.random().toString(36).slice(2, 6)}`;
    if (!isBadUsername(name)) return name;
  }
}
