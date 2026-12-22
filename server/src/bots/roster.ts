/**
 * The house bots: eight computer players with their own names, strengths and
 * temperaments. They are ordinary user rows (`is_bot = true`) so they appear
 * in games, profiles and the leaderboard like everybody else.
 *
 * `seedRoster()` runs at boot: it creates missing bots and loads existing
 * ones. Existing rows are never recreated or renamed, so ratings and game
 * histories survive restarts. Bot rows that no longer match a profile stay
 * playable (their running games continue) but are "retired": they are not
 * offered as opponents and do not seek games.
 */
import { MAX_LEVEL, MIN_LEVEL } from '@gir/shared/ai';
import { db } from '../db';
import { createUser, type UserRow } from '../users/repo';

/** How quickly a bot plays relative to the default human-like pace. */
export type BotPacing = 'brisk' | 'steady' | 'deliberate';

export const PACING_MULTIPLIER: Record<BotPacing, number> = {
  brisk: 0.7,
  steady: 1,
  deliberate: 1.3,
};

export interface HouseBotProfile {
  name: string;
  /** 1 (beginner) … 8 (strongest). */
  level: number;
  description: string;
  /** Brain id (see bots/brain.ts). */
  brain: string;
  pacing: BotPacing;
  /** Lines the bot may say when a game starts / ends. */
  greetings: readonly string[];
  farewells: readonly string[];
}

const DEFAULT_GREETINGS = ['Good luck!', 'Have fun!', 'Good luck, have fun!'];
const DEFAULT_FAREWELLS = ['Good game!', 'Thanks for the game!', 'Good game, thanks!'];

export const HOUSE_BOT_PROFILES: readonly HouseBotProfile[] = [
  {
    name: 'Pebble',
    level: 1,
    description: 'Just learned the rules and loves placing stones. A gentle first opponent.',
    brain: 'builtin',
    pacing: 'brisk',
    greetings: ['Hi! Good luck!', 'Have fun!'],
    farewells: ['Good game! That was fun.', 'Thanks for playing with me!'],
  },
  {
    name: 'Moss',
    level: 2,
    description: 'Grows slowly but steadily. Sometimes notices your threats.',
    brain: 'builtin',
    pacing: 'steady',
    greetings: DEFAULT_GREETINGS,
    farewells: DEFAULT_FAREWELLS,
  },
  {
    name: 'Heron',
    level: 3,
    description: 'Patient and calm. Waits by the water for you to slip.',
    brain: 'builtin',
    pacing: 'deliberate',
    greetings: ['Good luck.', 'Have a nice game.'],
    farewells: DEFAULT_FAREWELLS,
  },
  {
    name: 'Juniper',
    level: 4,
    description: 'A friendly club player who enjoys a good fight.',
    brain: 'builtin',
    pacing: 'steady',
    greetings: ['Good luck, have fun!', 'Let’s have a good one!'],
    farewells: ['Good game!', 'Thanks, that was a good fight!'],
  },
  {
    name: 'Basalt',
    level: 5,
    description: 'Solid as rock. Blocks everything and waits for a mistake.',
    brain: 'builtin',
    pacing: 'deliberate',
    greetings: ['Good luck.'],
    farewells: ['Good game.', 'Thanks for the game.'],
  },
  {
    name: 'Kestrel',
    level: 6,
    description: 'A sharp attacker that spots open fours from far away.',
    brain: 'builtin',
    pacing: 'brisk',
    greetings: ['Good luck!', 'gl hf!'],
    farewells: ['gg!', 'Good game!', 'Thanks for the game!'],
  },
  {
    name: 'Obsidian',
    level: 7,
    description: 'Cold, precise and very hard to trick.',
    brain: 'builtin',
    pacing: 'steady',
    greetings: ['Good luck.'],
    farewells: ['Good game.', 'Well played.'],
  },
  {
    name: 'Tengen',
    level: 8,
    description: 'Named after the centre point of the board. Plays its very best moves.',
    brain: 'builtin',
    pacing: 'deliberate',
    greetings: ['Good luck. I will play my best.', 'Have a good game.'],
    farewells: ['Thank you for the game.', 'Good game.'],
  },
  {
    name: 'Goirator-nano',
    level: 5,
    description: 'Early GoRowNet neural checkpoint (5k steps). Fast, intuitive club-level play.',
    brain: 'gorownet-nano',
    pacing: 'brisk',
    greetings: ['Good luck!', 'Let’s play!'],
    farewells: ['Good game!', 'Thanks for the game!'],
  },
  {
    name: 'Goirator-micro',
    level: 6,
    description: 'GoRowNet neural checkpoint (20k steps) with light MCTS search.',
    brain: 'gorownet-micro',
    pacing: 'brisk',
    greetings: ['Good luck, have fun!', 'Ready when you are.'],
    farewells: ['Good game!', 'Well played!'],
  },
  {
    name: 'Goirator-mini',
    level: 7,
    description: 'GoRowNet neural checkpoint (50k steps) with tactical MCTS search.',
    brain: 'gorownet-mini',
    pacing: 'steady',
    greetings: ['Good luck.', 'Have a good game.'],
    farewells: ['Good game.', 'Well played.'],
  },
  {
    name: 'Goirator',
    level: 8,
    description: 'Full GoRowNet neural network (200k steps, 4.66M self-play games) + MCTS.',
    brain: 'gorownet',
    pacing: 'deliberate',
    greetings: ['Good luck. Bring your best.', 'Have a good game.'],
    farewells: ['Thank you for the game.', 'Good game.'],
  },
];

/** Two bots that prefer to meet each other in showcase games until they have played `games` of them. */
export interface RivalryProfile {
  /** Profile names. */
  bots: readonly [string, string];
  /** Total showcase games between the two; after that they are paired like everybody else. */
  games: number;
}

/** The strongest search bots against the neural bots of the same level. */
export const RIVALRY_PROFILES: readonly RivalryProfile[] = [
  { bots: ['Goirator', 'Tengen'], games: 20 },
  { bots: ['Goirator-mini', 'Obsidian'], games: 20 },
];

/** Rating a new house bot starts with: 960 (level 1) … 2080 (level 8). */
export function botStartingRating(level: number): number {
  return 800 + 160 * level;
}

/** Bots start with a low rating deviation so they are not shown as provisional. */
export const BOT_STARTING_RD = 60;

export interface HouseBot {
  id: string;
  username: string;
  level: number;
  description: string;
  brain: string;
  pacing: BotPacing;
  greetings: readonly string[];
  farewells: readonly string[];
  /** A bot row with no matching profile: keeps playing its games, offers no new ones. */
  retired: boolean;
}

const byId = new Map<string, HouseBot>();
const byName = new Map<string, HouseBot>();
/** House bots fill the lobby (HOUSE_BOTS on). Off: bots only play when asked to. */
let lobbyBots = false;

export function setLobbyBotsEnabled(on: boolean): void {
  lobbyBots = on;
}

export function lobbyBotsEnabled(): boolean {
  return lobbyBots;
}

function clampLevel(level: number | null | undefined): number {
  const n = Number(level ?? 4);
  return Math.min(MAX_LEVEL, Math.max(MIN_LEVEL, Number.isFinite(n) ? Math.round(n) : 4));
}

function remember(bot: HouseBot): void {
  byId.set(bot.id, bot);
  byName.set(bot.username.toLowerCase(), bot);
}

function fromRow(row: Pick<UserRow, 'id' | 'username' | 'bot_level'>, profile: HouseBotProfile | null): HouseBot {
  return {
    id: row.id,
    username: row.username,
    level: profile?.level ?? clampLevel(row.bot_level),
    description: profile?.description ?? '',
    brain: profile?.brain ?? 'builtin',
    pacing: profile?.pacing ?? 'steady',
    greetings: profile?.greetings ?? DEFAULT_GREETINGS,
    farewells: profile?.farewells ?? DEFAULT_FAREWELLS,
    retired: profile === null,
  };
}

/** Usernames a profile may live under: its name, or "<Name>Bot" if a human already took the name. */
function candidateNames(profile: HouseBotProfile): string[] {
  return [profile.name, `${profile.name}Bot`];
}

/**
 * Create missing house bots and load every bot row into memory.
 * Safe to call on every boot (and concurrently from two instances).
 */
export async function seedRoster(): Promise<HouseBot[]> {
  clearRoster();
  const rows = await db.query<UserRow>('SELECT id, username, username_lower, is_bot, bot_level FROM users WHERE is_bot');
  const botRows = new Map(rows.map((r) => [r.username_lower, r]));
  const claimed = new Set<string>();

  for (const profile of HOUSE_BOT_PROFILES) {
    let row: Pick<UserRow, 'id' | 'username' | 'bot_level'> | null = null;
    for (const name of candidateNames(profile)) {
      const existing = botRows.get(name.toLowerCase());
      if (existing) {
        row = existing;
        break;
      }
      const taken = await db.one('SELECT 1 FROM users WHERE username_lower = $1', [name.toLowerCase()]);
      if (taken) continue; // a human owns this name; try the next candidate
      try {
        row = await createUser({
          username: name,
          isBot: true,
          rating: botStartingRating(profile.level),
          ratingRd: BOT_STARTING_RD,
          botLevel: profile.level,
        });
        console.log(`[bots] created house bot ${name} (level ${profile.level})`);
      } catch (err) {
        // Another instance created it at the same moment: use theirs.
        row = await db.one<UserRow>('SELECT id, username, bot_level FROM users WHERE username_lower = $1 AND is_bot', [name.toLowerCase()]);
        if (!row) console.warn(`[bots] could not create house bot ${name}`, err);
      }
      if (row) break;
    }
    if (!row) {
      console.warn(`[bots] skipping house bot ${profile.name}: every candidate username is taken`);
      continue;
    }
    claimed.add(row.id);
    remember(fromRow(row, profile));
  }

  for (const row of rows) {
    if (!claimed.has(row.id)) remember(fromRow(row, null));
  }
  return listHouseBots();
}

/** Any bot (retired ones included) by user id. */
export function getHouseBot(userId: string): HouseBot | undefined {
  return byId.get(userId);
}

export function isHouseBot(userId: string): boolean {
  return byId.has(userId);
}

/** Active (non-retired) bot by username, case-insensitive. */
export function findHouseBotByUsername(username: string): HouseBot | undefined {
  const bot = byName.get(username.toLowerCase());
  return bot && !bot.retired ? bot : undefined;
}

/** Active bots, weakest first. */
export function listHouseBots(opts: { includeRetired?: boolean } = {}): HouseBot[] {
  return [...byId.values()].filter((b) => opts.includeRetired || !b.retired).sort((a, b) => a.level - b.level || a.username.localeCompare(b.username));
}

export interface Rivalry {
  bots: [HouseBot, HouseBot];
  games: number;
}

/** The rivalries whose two bots are both active. */
export function listRivalries(): Rivalry[] {
  const active = listHouseBots();
  const find = (name: string) => {
    const profile = HOUSE_BOT_PROFILES.find((p) => p.name === name);
    return profile && candidateNames(profile).map((n) => active.find((b) => b.username === n)).find((b) => b !== undefined);
  };
  return RIVALRY_PROFILES.flatMap(({ bots, games }) => {
    const a = find(bots[0]);
    const b = find(bots[1]);
    return a && b ? [{ bots: [a, b] as [HouseBot, HouseBot], games }] : [];
  });
}

/** Showcase games two bots have played (or are playing) against each other. */
export async function countShowcaseGames(aId: string, bId: string): Promise<number> {
  const row = await db.one<{ n: number }>(
    `SELECT count(*)::int AS n FROM games
      WHERE source = 'house' AND status <> 'aborted'
        AND ((black_id = $1 AND white_id = $2) OR (black_id = $2 AND white_id = $1))`,
    [aId, bId],
  );
  return row?.n ?? 0;
}

/** Number of active house bots (counted as "online" in the lobby counters while they fill the lobby). */
export function activeBotCount(): number {
  let n = 0;
  for (const b of byId.values()) if (!b.retired) n++;
  return n;
}

export function clearRoster(): void {
  byId.clear();
  byName.clear();
}
