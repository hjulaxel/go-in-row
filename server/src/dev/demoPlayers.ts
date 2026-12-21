/**
 * Demo data: 100 fictional members who each played a few games against each
 * other, on at most two days a week. For local databases, to see the
 * community page and profiles with people in them. Loaded by hand with
 * `npm run seed:demo` (seedDemo.ts); the server never runs this.
 *
 * Demo rows are recognised by their ids (DEMO_PREFIX), and every profile says
 * it is fictional.
 */
import { initialPosition, opposite, play, toCoord, type Color, type EndReason } from '@gir/shared';
import { chooseMove, seededRandom } from '@gir/shared/ai';
import type { Db, Queryable } from '../db';
import { rateGame, type Glicko } from '../games/rating';

export const DEMO_PREFIX = 'demo-';
export const DEMO_BIO = 'Fictional demo player.';
const WEEKS = 4;
const DAYS_PER_WEEK = 2;
const DAY_MS = 86_400_000;

export const DEMO_NAMES = `
  AdaLind albin_k AmberFox anders77 Anneli_S arvid-n Astrid13 BeaMoreau benno_w BirkHolm
  bjornen Camille_R carlos_mv CedarJo Celine88 chess_dropout Clara-B cloudberry Dagny_L dan_the_go
  DaraOkafor Desmond_P diego_rv Ebba_T edvin_h EikoTan ElinStrom elliot_g Emre_Y erik_vb
  FarahN felix_dm FridaLo gabriel_s Gosta52 greta_h HanaMori hannes_k Hedvig_A henrik-l
  IdaBerg igor_pv IngridW iris_m IvanKolar jakob_f Jasmin_T joanna_z JonasEk julia_rn
  KaiserKarl kasper_o Katja_V kenji_sato KlaraDahl lars_erik LeilaH leo_marsh LinneaB lovisa_g
  LucaBianchi maja_ek Malte_J marco_dl MatildaR mei_ling Melker_N mira_js MoaSund nadia_kr
  nils_petter NoahWick nora_fj OlleBrandt omar_ht OskarLund otto_vm pablo_cz PernillaS petra_no
  QuietRiver rasmus_b RebeckaF robin_ash RosaMendez rune_sk SagaNord samir_q SelmaHolt sigge_p
  SofiaRiis stina_ml TeaAndGo theo_lv TildeM tomas_wr ulla_bee VeraNyman viggo_st WilmaEk
`
  .trim()
  .split(/\s+/);

/** [initial, increment] in seconds. */
const TIME_CONTROLS = [
  [300, 3],
  [600, 5],
  [900, 10],
] as const;

interface Player extends Glicko {
  id: string;
  username: string;
  /** Engine level that plays this person's moves. */
  level: number;
  quota: number;
  games: number;
  wins: number;
  losses: number;
  draws: number;
  joined: number;
  lastSeen: number;
  week: number;
  daysThisWeek: number;
}

export interface SeedOptions {
  now?: number;
  seed?: number;
  /** Engine time per move, ms. */
  moveTimeMs?: number;
}

/** Delete the demo players and every game they took part in. Returns how many players went. */
export async function removeDemoPlayers(db: Db): Promise<number> {
  return db.tx(removeIn);
}

async function removeIn(q: Queryable): Promise<number> {
  const like = `${DEMO_PREFIX}%`;
  await q.query('DELETE FROM games WHERE black_id LIKE $1 OR white_id LIKE $1', [like]);
  return (await q.query('DELETE FROM users WHERE id LIKE $1 RETURNING id', [like])).length;
}

/** Replace any earlier demo players with a fresh set whose last games are recent. */
export async function seedDemoPlayers(db: Db, opts: SeedOptions = {}): Promise<{ players: number; games: number }> {
  const now = opts.now ?? Date.now();
  const rnd = seededRandom(opts.seed ?? 13);
  const int = (lo: number, hi: number) => lo + Math.floor(rnd() * (hi - lo + 1));
  const start = now - WEEKS * 7 * DAY_MS;

  return db.tx(async (q) => {
    await removeIn(q);
    const taken = new Set(
      (await q.query<{ username_lower: string }>('SELECT username_lower FROM users WHERE username_lower = ANY($1::text[])', [
        DEMO_NAMES.map((n) => n.toLowerCase()),
      ])).map((r) => r.username_lower),
    );
    const players: Player[] = DEMO_NAMES.filter((n) => !taken.has(n.toLowerCase())).map((username, i) => {
      const joined = start - int(1, 60 * 24) * 3_600_000;
      return {
        id: `${DEMO_PREFIX}${i + 1}`,
        username,
        level: int(1, 4),
        quota: int(3, 6),
        rating: 1500,
        rd: 350,
        vol: 0.06,
        games: 0,
        wins: 0,
        losses: 0,
        draws: 0,
        joined,
        lastSeen: joined,
        week: -1,
        daysThisWeek: 0,
      };
    });
    for (const p of players) {
      await q.query('INSERT INTO users (id, username, username_lower, bio, created_at, last_seen_at) VALUES ($1, $2, $3, $4, $5, $5)', [
        p.id,
        p.username,
        p.username.toLowerCase(),
        DEMO_BIO,
        new Date(p.joined),
      ]);
    }

    let games = 0;
    for (let day = 0; day < WEEKS * 7; day++) {
      const week = Math.floor(day / 7);
      const free = players.filter((p) => {
        if (p.week !== week) Object.assign(p, { week, daysThisWeek: 0 });
        return p.games < p.quota && p.daysThisWeek < DAYS_PER_WEEK && rnd() < 0.3;
      });
      for (let i = free.length - 1; i > 0; i--) {
        const j = int(0, i);
        [free[i], free[j]] = [free[j], free[i]];
      }
      for (let i = 0; i + 1 < free.length; i += 2) {
        // Ends before `now`: the last day starts 24 h ago and games take well under 3 h.
        const at = start + day * DAY_MS + int(0, 20 * 60) * 60_000;
        await playGame(q, `${DEMO_PREFIX}${++games}`, free[i], free[i + 1], at);
      }
    }

    for (const p of players) {
      await q.query(
        `UPDATE users SET rating = $2, rating_rd = $3, rating_vol = $4, games_played = $5, wins = $6, losses = $7, draws = $8,
           last_seen_at = $9 WHERE id = $1`,
        [p.id, p.rating, p.rd, p.vol, p.games, p.wins, p.losses, p.draws, new Date(p.lastSeen)],
      );
    }
    return { players: players.length, games };
  });

  /** One rated game, moves chosen by the engine at each player's level. */
  async function playGame(q: Queryable, id: string, black: Player, white: Player, at: number): Promise<void> {
    const [initial, increment] = TIME_CONTROLS[int(0, TIME_CONTROLS.length - 1)];
    const clock = { black: initial * 1000, white: initial * 1000 };
    const moves: string[] = [];
    const times: number[] = [];
    // Some games end in resignation instead of being played out.
    const resignAt = rnd() < 0.25 ? int(24, 50) : Infinity;
    let pos = initialPosition();
    let winner: Color | null = null;
    let reason: EndReason = 'agreement';
    while (moves.length < 120) {
      if (moves.length >= resignAt) {
        winner = opposite(pos.toMove);
        reason = 'resign';
        break;
      }
      const mover = pos.toMove === 'black' ? black : white;
      const move = chooseMove(pos, mover.level, { timeMs: opts.moveTimeMs ?? 12, random: rnd });
      const result = move === null ? null : play(pos, move);
      if (!result?.ok) throw new Error(`demo game ${id}: no legal move at ply ${pos.ply}`);
      const spent = Math.min(int(1500, 14_000), Math.floor(clock[pos.toMove] / 4));
      // As in real games, clocks don't run for either side's first move.
      if (moves.length >= 2) clock[pos.toMove] += increment * 1000 - spent;
      moves.push(toCoord(move!));
      times.push(spent);
      pos = result.position;
      if (pos.outcome) {
        winner = pos.outcome.winner;
        reason = pos.outcome.reason;
        break;
      }
    }

    const ended = new Date(at + times.reduce((a, b) => a + b, 0));
    const before = { black: Math.round(black.rating), white: Math.round(white.rating) };
    const next = rateGame(black, white, winner === 'black' ? 1 : winner === 'white' ? 0 : 0.5);
    Object.assign(black, next.black);
    Object.assign(white, next.white);
    await q.query(
      `INSERT INTO games (id, status, rated, source, tc_kind, tc_initial, tc_increment, black_id, white_id, black_rating, white_rating,
         black_rating_diff, white_rating_diff, moves, move_times, clock_black_ms, clock_white_ms, winner, end_reason,
         created_at, last_move_at, ended_at)
       VALUES ($1, 'finished', TRUE, 'lobby', 'realtime', $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $17)`,
      [
        id,
        initial,
        increment,
        black.id,
        white.id,
        before.black,
        before.white,
        Math.round(black.rating) - before.black,
        Math.round(white.rating) - before.white,
        JSON.stringify(moves),
        JSON.stringify(times),
        clock.black,
        clock.white,
        winner,
        reason,
        new Date(at),
        ended,
      ],
    );
    for (const [p, color] of [
      [black, 'black'],
      [white, 'white'],
    ] as const) {
      p.games++;
      p.daysThisWeek++;
      p.lastSeen = ended.getTime();
      if (winner === null) p.draws++;
      else if (winner === color) p.wins++;
      else p.losses++;
      await q.query('INSERT INTO rating_history (user_id, game_id, rating, created_at) VALUES ($1, $2, $3, $4)', [p.id, id, Math.round(p.rating), ended]);
    }
  }
}

/**
 * Whether demo players may be written to this database: the embedded one or a
 * Postgres on this machine. On the public site invented people would pass for
 * real members.
 */
export function isLocalDatabase(databaseUrl: string, isProduction: boolean): boolean {
  if (isProduction) return false;
  if (!databaseUrl) return true;
  try {
    const url = new URL(databaseUrl);
    return ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) && !url.searchParams.has('host');
  } catch {
    return false;
  }
}
