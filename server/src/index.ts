import { startServer } from './server';

process.on('unhandledRejection', (reason) => console.error('[process] unhandled rejection', reason));
process.on('uncaughtException', (err) => console.error('[process] uncaught exception', err));

const running = await startServer();

const shutdown = (signal: string) => {
  console.log(`[server] ${signal} received, shutting down`);
  running.close().finally(() => process.exit(0));
  setTimeout(() => process.exit(0), 5000).unref();
};
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
