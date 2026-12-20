/**
 * Server assembly. `startServer()` is used by index.ts and by integration
 * tests (with an in-memory database and port 0).
 */
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { authRouter } from './auth/routes';
import { registerBots, stopBots } from './bots';
import { config } from './config';
import { initDb } from './db';
import { registerGames, stopGames } from './games';
import { createApp, finishApp } from './http/app';
import { bus } from './lib/bus';
import { registerLobby, stopLobby } from './lobby';
import { createIo } from './realtime/io';
import { registerSocial, stopSocial } from './social';

export interface StartOptions {
  port?: number;
  /** Postgres URL; '' = PGlite. */
  databaseUrl?: string;
  /** PGlite directory or 'memory'. */
  dataDir?: string;
  /** Start house bots (lobby fillers, bot-vs-bot games). */
  houseBots?: boolean;
}

export interface RunningServer {
  url: string;
  port: number;
  close(): Promise<void>;
}

export async function startServer(opts: StartOptions = {}): Promise<RunningServer> {
  const database = await initDb({ databaseUrl: opts.databaseUrl, dataDir: opts.dataDir });
  const { app, api } = createApp();
  const server = http.createServer(app);
  const io = createIo(server);

  api.use(authRouter());
  await registerSocial(api);
  await registerGames(api);
  await registerLobby(api);
  await registerBots(api, { houseBots: opts.houseBots ?? config.houseBots });
  finishApp(app, api);

  await new Promise<void>((resolve) => server.listen(opts.port ?? config.port, resolve));
  const port = (server.address() as AddressInfo).port;
  console.log(`[server] listening on http://localhost:${port}`);

  return {
    url: `http://localhost:${port}`,
    port,
    async close() {
      stopBots();
      stopLobby();
      stopGames();
      stopSocial();
      bus.removeAll();
      io.disconnectSockets(true);
      await new Promise<void>((resolve) => io.close(() => resolve()));
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await database.close();
    },
  };
}
