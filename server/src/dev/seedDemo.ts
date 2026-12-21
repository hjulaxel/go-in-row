/** `npm run seed:demo [-- --remove]`: load or delete the demo players (demoPlayers.ts). Stop the dev server first. */
import { config } from '../config';
import { initDb } from '../db';
import { isLocalDatabase, removeDemoPlayers, seedDemoPlayers } from './demoPlayers';

if (!isLocalDatabase(config.databaseUrl, config.isProduction)) {
  console.error('Demo players are for local databases only; DATABASE_URL points elsewhere or NODE_ENV is production.');
  process.exit(1);
}
const db = await initDb();
try {
  if (process.argv.includes('--remove')) {
    console.log(`Removed ${await removeDemoPlayers(db)} demo players and their games.`);
  } else {
    const { players, games } = await seedDemoPlayers(db);
    console.log(`Added ${players} demo players and ${games} games.`);
  }
} finally {
  await db.close();
}
