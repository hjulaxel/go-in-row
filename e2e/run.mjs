// Two-browser end-to-end suite. Each scenario boots its own server (production
// bundle, in-memory database) and drives fresh browser contexts like people
// would: clicking, typing, reloading.
//
//   npm run build && npm run e2e          all scenarios
//   node e2e/run.mjs 1 3                  only scenarios 1 and 3
//
// Prints one PASS/FAIL line per scenario and exits non-zero if any failed.
// Screenshots go to e2e/artifacts/e2e-*.png (failures: e2e-FAIL-*.png).
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import {
  PASSWORD,
  ROOT,
  analysisBoard,
  assert,
  clickPoint,
  gameBoard,
  heard,
  launch,
  notificationsSince,
  person,
  setHidden,
  shot,
  shownMoves,
  signup,
  sleep,
  soundsSince,
  startServer,
  titlesSince,
  toastTexts,
  waitUntil,
} from './lib.mjs';

if (!existsSync(path.join(ROOT, 'server', 'dist', 'index.js')) || !existsSync(path.join(ROOT, 'client', 'dist', 'index.html'))) {
  console.error('Build first: npm run build');
  process.exit(2);
}

/* ------------------------------------------------------------------ */
/* Scenario context                                                    */
/* ------------------------------------------------------------------ */

class Scenario {
  constructor(id, title, server, browser) {
    this.id = id;
    this.title = title;
    this.server = server;
    this.browser = browser;
    this.people = [];
    /** Soft-check failures: the scenario goes on but fails at the end. */
    this.failures = [];
    /** Observations worth reporting that are not failures. */
    this.notes = [];
    /** Console errors matching these are expected (e.g. a deliberate 404). */
    this.allowedConsole = [];
    this.shots = [];
  }

  async person(name, opts) {
    const p = await person(this.browser, this.server.url, name, opts);
    this.people.push(p);
    return p;
  }

  /** Soft assertion: record and continue. */
  check(cond, msg) {
    if (!cond) {
      this.failures.push(msg);
      this.log(`  ✗ ${msg}`);
    }
    return !!cond;
  }

  note(msg) {
    this.notes.push(msg);
    this.log(`  · ${msg}`);
  }

  log(msg) {
    if (process.env.E2E_VERBOSE !== '0') console.log(`  [${this.id}] ${msg}`);
  }

  async shot(p, label) {
    const file = `e2e-${this.id}-${label}.png`;
    try {
      this.shots.push(await shot(p.page, file));
    } catch {
      /* page closed */
    }
    return path.join('e2e', 'artifacts', file);
  }
}

/* ------------------------------------------------------------------ */
/* Shared UI steps                                                     */
/* ------------------------------------------------------------------ */

const gameIdOf = (page) => /\/game\/([^/?#]+)/.exec(page.url())?.[1] ?? null;

/** Wait until the page is on /game/<id>; returns the id. */
async function onGamePage(p, timeout = 15_000) {
  await p.page.waitForURL(/\/game\/[^/]+$/, { timeout });
  await gameBoard(p.page).waitFor({ timeout });
  return gameIdOf(p.page);
}

/** The viewer's color on the game page ("black" | "white" | null). */
async function myColor(page) {
  if (await page.locator('section[aria-label="Black (you)"]').count()) return 'black';
  if (await page.locator('section[aria-label="White (you)"]').count()) return 'white';
  return null;
}

/** Wait for "your turn" on the board, then click `coord` (and confirm if asked). */
async function playMove(p, coord, { confirm = false, expectPly } = {}) {
  const board = gameBoard(p.page);
  await waitUntil(async () => /your turn/.test((await board.getAttribute('aria-label')) ?? ''), {
    timeout: 15_000,
    msg: `${p.name}'s turn to play ${coord}`,
  });
  const before = await shownMoves(p.page);
  await clickPoint(p.page, board, coord);
  if (confirm) {
    const bar = p.page.getByRole('group', { name: 'Confirm your move' });
    await bar.waitFor({ timeout: 5000 });
    assert((await bar.innerText()).includes(coord), `confirmation bar names ${coord}`);
    await bar.getByRole('button', { name: 'Confirm' }).click();
  }
  // The stone shows at once (optimistic); the opponent's next playMove() waits
  // for "your turn" on their board, which only the server's state can give.
  const target = expectPly ?? before + 1;
  await waitUntil(async () => (await shownMoves(p.page)) >= target, { timeout: 10_000, msg: `${p.name}'s move ${coord} to show` });
}

/** Wait until the viewer's board shows `n` moves. */
async function waitForMoves(p, n, timeout = 15_000) {
  await waitUntil(async () => (await shownMoves(p.page)) >= n, { timeout, msg: `${p.name} to see ${n} moves` });
}

/** Open the Create a game dialog and post a real-time seek. */
async function createSeek(p, { preset = '5+3', rated = false, allowBots = false, color = 'Random' } = {}) {
  const { page } = p;
  await page.getByRole('button', { name: 'Create a game' }).first().click();
  const dialog = page.getByRole('dialog', { name: 'Create a game' });
  await dialog.waitFor();
  await dialog.getByRole('group', { name: 'Kind of game' }).getByRole('button', { name: 'Real time' }).click();
  await dialog.getByRole('group', { name: 'Quick presets' }).getByRole('button', { name: new RegExp(`^${preset.replace('+', '\\+')}`) }).click();
  await dialog.getByRole('button', { name: rated ? 'Rated' : 'Casual', exact: true }).click();
  const bots = dialog.getByRole('checkbox', { name: /Let a computer accept/ });
  if ((await bots.isChecked()) !== allowBots) await bots.click();
  const colorName = { Black: 'Play black (moves first)', White: 'Play white', Random: 'Random color' }[color];
  await dialog.getByRole('button', { name: colorName }).click();
  await dialog.waitFor({ state: 'detached', timeout: 5000 });
  await page.getByText('Waiting for an opponent…').waitFor({ timeout: 5000 });
}

/** In the lobby, click the seek row posted by `owner`. */
async function acceptSeekOf(p, owner) {
  const row = p.page.locator('section[aria-label="Lobby"] tbody tr', { hasText: owner });
  await row.first().waitFor({ timeout: 10_000 });
  await row.first().click();
}

/** Play a game alternately: `moves` are [player, coord] pairs. */
async function playSequence(moves, opts = {}) {
  let ply = 0;
  for (const [p, coord] of moves) {
    ply++;
    await playMove(p, coord, { ...opts, expectPly: ply });
  }
}

const resultPanel = (page) => page.getByRole('region', { name: 'Game result' });

/* ------------------------------------------------------------------ */
/* Scenario 1: seek accepted → notification, five in a row, rematch    */
/* ------------------------------------------------------------------ */

async function seekAccepted(s) {
  const alice = await s.person('alice');
  const bob = await s.person('bob');
  const carl = await s.person('carl'); // a guest watching the lobby
  await Promise.all([signup(alice, 'alice'), signup(bob, 'bob'), carl.page.goto('/')]);
  s.log('signed up alice and bob');

  // Alice posts a casual 5+3 game, no computer opponent, and waits in the lobby.
  await createSeek(alice, { preset: '5+3', rated: false, allowBots: false, color: 'Random' });
  const waiting = await alice.page.locator('text=Waiting for an opponent…').locator('..').innerText();
  s.check(/Blitz · 5\+3/.test(waiting) && /Casual/.test(waiting), `Alice's waiting card shows "Blitz · 5+3 · Casual" (got: ${waiting.replace(/\n/g, ' | ')})`);
  s.check(/Keep this tab open/.test(waiting), 'waiting card says no computer will take the game (allowBots off)');
  await s.shot(alice, 'alice-waiting');

  // Bob sees the seek and clicks it.
  await bob.page.goto('/');
  const row = bob.page.locator('section[aria-label="Lobby"] tbody tr', { hasText: 'alice' });
  await row.first().waitFor({ timeout: 10_000 });
  const rowText = await row.first().innerText();
  s.check(/5\+3/.test(rowText) && /Casual/.test(rowText), `Bob's lobby row shows 5+3 Casual (got: ${rowText.replace(/\s+/g, ' ')})`);
  await s.shot(bob, 'bob-lobby');

  const carlRow = carl.page.locator('section[aria-label="Lobby"] tbody tr', { hasText: 'alice' });
  s.check(await carlRow.first().waitFor({ timeout: 10_000 }).then(() => true, () => false), 'a guest in the lobby sees alice\'s seek too');

  // Alice's tab is in the background while she waits.
  await setHidden(alice.page, true);
  const t0 = await alice.page.evaluate(() => Date.now());
  const tb = await bob.page.evaluate(() => Date.now());
  await acceptSeekOf(bob, 'alice');
  const [gameId, aliceGameId] = await Promise.all([onGamePage(bob), onGamePage(alice)]);
  s.check(gameId && gameId === aliceGameId, `both players are on the same /game/<id> (bob ${gameId}, alice ${aliceGameId})`);
  s.log(`game ${gameId}`);
  s.check(await heard(bob.page, 'start', tb), 'Bob hears the game-start sound too');
  // The guest's lobby drops the seek and lists the new game in progress.
  s.check(await carlRow.first().waitFor({ state: 'detached', timeout: 5000 }).then(() => true, () => false), 'the accepted seek disappears from the guest\'s lobby');
  s.check(
    await carl.page.locator(`section[aria-labelledby="live-games-title"] a[href="/game/${gameId}"]`).waitFor({ timeout: 5000 }).then(() => true, () => false),
    'the guest sees alice vs bob under "Games in progress"',
  );

  // What Alice observed.
  await sleep(2500); // let the title blink a couple of times
  const titles = await titlesSince(alice.page, t0);
  const notes = await notificationsSince(alice.page, t0);
  s.check(await heard(alice.page, 'start', t0), 'Alice hears the game-start sound');
  s.check(
    notes.some((n) => /starting|started/i.test(n.title) && /bob/.test(n.body)),
    `Alice gets a desktop notification naming bob (got ${JSON.stringify(notes)})`,
  );
  s.check(titles.some((t) => /● Your game started/.test(t)), `Alice's tab title blinks (titles: ${JSON.stringify(titles.slice(0, 6))})`);
  // Back to the tab: the blinking stops and the title is the game's title again.
  await setHidden(alice.page, false);
  await sleep(1200);
  const titleAfter = await alice.page.title();
  s.check(/alice|bob/.test(titleAfter) && !/●/.test(titleAfter), `after Alice returns to the tab the title is the game title (got "${titleAfter}")`);
  const aliceToasts = (await toastTexts(alice.page)).filter((t) => !/Welcome/.test(t));
  if (!aliceToasts.length) s.note('no toast is shown to Alice when her real-time seek is accepted (navigation + sound + desktop notification + title only)');
  await s.shot(alice, 'alice-game-start');

  // Who is black?
  const aliceColor = await myColor(alice.page);
  const bobColor = await myColor(bob.page);
  assert(aliceColor && bobColor && aliceColor !== bobColor, `players have opposite colors (${aliceColor}/${bobColor})`);
  const black = aliceColor === 'black' ? alice : bob;
  const white = black === alice ? bob : alice;
  s.log(`${black.name} is black`);

  // Chat: white types a message, black reads it; black answers with a quick message.
  const chatOf = (page) => page.getByRole('region', { name: 'Chat' });
  await chatOf(white.page).getByPlaceholder('Please be nice in the chat!').fill('have fun!');
  await chatOf(white.page).getByPlaceholder('Please be nice in the chat!').press('Enter');
  s.check(await chatOf(black.page).getByText('have fun!').waitFor({ timeout: 5000 }).then(() => true, () => false), `${black.name} reads ${white.name}'s chat message`);
  await chatOf(black.page).getByRole('group', { name: 'Quick messages' }).getByRole('button', { name: 'Good luck' }).click();
  s.check(await chatOf(white.page).getByText('Good luck').last().waitFor({ timeout: 5000 }).then(() => true, () => false), `${white.name} reads the quick message`);

  // Black makes five in a row on row 7; white plays elsewhere on row 2.
  await playSequence([
    [black, 'F7'], [white, 'F2'],
    [black, 'G7'], [white, 'G2'],
    [black, 'H7'], [white, 'H2'],
    [black, 'J7'], [white, 'J2'],
    [black, 'K7'],
  ]);
  for (const p of [black, white]) {
    const panel = resultPanel(p.page);
    await panel.waitFor({ timeout: 10_000 });
    const text = await panel.innerText();
    s.check(/Black wins with five in a row/.test(text), `${p.name} sees "Black wins with five in a row" (got: ${text.replace(/\n/g, ' | ')})`);
    s.check(p === black ? /You won/.test(text) : /You lost/.test(text), `${p.name} sees ${p === black ? 'You won' : 'You lost'}`);
  }
  await s.shot(black, 'five-black');
  await s.shot(white, 'five-white');

  // Rematch: white offers, black accepts; colors swap.
  await resultPanel(white.page).getByRole('button', { name: 'Rematch' }).click();
  await resultPanel(white.page).getByText('Rematch offer sent').waitFor({ timeout: 5000 });
  const offer = resultPanel(black.page).getByText(`${white.name} wants a rematch`);
  await offer.waitFor({ timeout: 10_000 });
  await resultPanel(black.page).getByRole('button', { name: 'Accept' }).click();
  await Promise.all(
    [black, white].map((p) => p.page.waitForURL((u) => /\/game\//.test(u.pathname) && !u.pathname.endsWith(gameId), { timeout: 10_000 })),
  );
  await Promise.all([gameBoard(black.page).waitFor(), gameBoard(white.page).waitFor()]);
  const r1 = gameIdOf(black.page);
  const r2 = gameIdOf(white.page);
  s.check(r1 === r2 && r1 !== gameId, `both players are in the same new rematch game (${r1} / ${r2})`);
  await waitUntil(async () => (await myColor(white.page)) === 'black', { timeout: 5000, msg: 'colors swapped in the rematch' }).catch(() => undefined);
  s.check((await myColor(white.page)) === 'black' && (await myColor(black.page)) === 'white', 'colors are swapped in the rematch');
  await s.shot(white, 'rematch');
}

/* ------------------------------------------------------------------ */
/* Scenario 2: a rated game updates ratings, stats and the chart       */
/* ------------------------------------------------------------------ */

/** Read the profile header rating and the Results box of /@/<name>. */
async function readProfile(p, name) {
  const { page } = p;
  await page.goto(`/@/${name}`);
  await page.getByRole('heading', { name: 'Results' }).waitFor({ timeout: 10_000 });
  const stats = {};
  for (const k of ['Games', 'Wins', 'Draws', 'Losses']) {
    stats[k.toLowerCase()] = Number(
      (await page.locator('section[aria-labelledby="profile-results"] dl > div', { has: page.locator(`dt:text-is("${k}")`) }).locator('dd').innerText()).replace(/\D/g, ''),
    );
  }
  const header = page.locator('section[aria-labelledby="profile-name"]');
  const ratingText = await header.locator('[class*="ratingValue"]').innerText();
  const chart = page.getByRole('group', { name: /^Rating history:/ });
  const chartLabel = (await chart.count()) ? await chart.getAttribute('aria-label') : null;
  const chartSvg = (await chart.count()) ? await chart.locator('svg path').count() : 0;
  return { stats, ratingText, chartLabel, chartSvg };
}

async function ratedGame(s) {
  const carol = await s.person('carol');
  const dave = await s.person('dave');
  await Promise.all([signup(carol, 'carol'), signup(dave, 'dave')]);

  await createSeek(carol, { preset: '3+2', rated: true, allowBots: false, color: 'Black' });
  await dave.page.goto('/');
  const row = dave.page.locator('section[aria-label="Lobby"] tbody tr', { hasText: 'carol' });
  await row.first().waitFor({ timeout: 10_000 });
  s.check(/Rated/.test(await row.first().innerText()), 'the seek is listed as Rated');
  await row.first().click();
  const [id1, id2] = await Promise.all([onGamePage(carol), onGamePage(dave)]);
  s.check(id1 === id2, 'both players are in the same game');
  const info = await carol.page.getByRole('region', { name: 'Game information' }).innerText();
  s.check(/Rated/.test(info), `game info says Rated (got: ${info.replace(/\n/g, ' | ')})`);

  await playSequence([
    [carol, 'G7'], [dave, 'H8'],
    [carol, 'G6'], [dave, 'H6'],
  ]);
  // Dave offers a draw; carol declines.
  await dave.page.getByRole('button', { name: 'Draw', exact: true }).click();
  await dave.page.getByText('Draw offer sent').waitFor({ timeout: 5000 });
  const drawBanner = carol.page.getByRole('alert').filter({ hasText: 'dave offers a draw.' });
  await drawBanner.waitFor({ timeout: 5000 });
  await drawBanner.getByRole('button', { name: 'Decline' }).click();
  s.check(await drawBanner.waitFor({ state: 'detached', timeout: 5000 }).then(() => true, () => false), 'the declined draw offer disappears for carol');
  s.check(await dave.page.getByText('Draw offer sent').waitFor({ state: 'detached', timeout: 5000 }).then(() => true, () => false), 'dave no longer sees "Draw offer sent"');
  // Carol plays, then asks to take it back; dave allows.
  await playMove(carol, 'G5', { expectPly: 5 });
  await waitForMoves(dave, 5);
  await carol.page.getByRole('button', { name: 'Takeback' }).click();
  const tbBanner = dave.page.getByRole('alert').filter({ hasText: 'carol asks to take back their last move.' });
  await tbBanner.waitFor({ timeout: 5000 });
  await tbBanner.getByRole('button', { name: 'Allow' }).click();
  const tookBack = await waitUntil(async () => (await shownMoves(carol.page)) === 4 && (await shownMoves(dave.page)) === 4, { timeout: 5000, msg: 'takeback' }).then(() => true, () => false);
  s.check(tookBack, `after the takeback both boards show 4 moves (carol ${await shownMoves(carol.page)}, dave ${await shownMoves(dave.page)})`);
  s.check(/your turn/.test((await gameBoard(carol.page).getAttribute('aria-label')) ?? ''), 'it is carol\'s turn again after the takeback');
  // White resigns (with the confirm step).
  const tEnd = await carol.page.evaluate(() => Date.now());
  await dave.page.getByRole('button', { name: 'Resign' }).click();
  await dave.page.getByRole('group', { name: 'Confirm resignation' }).getByRole('button', { name: 'Resign' }).click();
  for (const [p, sound] of [[carol, 'win'], [dave, 'lose']]) {
    const ok = await waitUntil(() => heard(p.page, sound, tEnd), { timeout: 5000, msg: `${p.name} ${sound} sound` }).then(() => true, () => false);
    s.check(ok, `${p.name} hears the ${sound} sound (heard: ${(await soundsSince(p.page, tEnd)).join(', ') || 'nothing'})`);
  }
  const results = {};
  for (const p of [carol, dave]) {
    const panel = resultPanel(p.page);
    await panel.waitFor({ timeout: 10_000 });
    const text = await panel.innerText();
    s.check(/Black wins/.test(text) && /resigned/.test(text), `${p.name} sees "Black wins — opponent resigned" (got: ${text.replace(/\n/g, ' | ')})`);
    const m = /Your rating:\s*(\d+)\s*\(([+−-]\d+)\)/.exec(text);
    s.check(!!m, `${p.name} sees the new rating and the change on the result panel`);
    if (m) results[p.name] = { rating: Number(m[1]), diff: m[2] };
  }
  s.log(`after the game: ${JSON.stringify(results)}`);
  s.check(results.carol?.rating > 1500 && results.dave?.rating < 1500, 'winner gains, loser loses rating');
  await s.shot(carol, 'result');

  for (const viewer of [carol, dave]) {
    for (const name of ['carol', 'dave']) {
      const prof = await readProfile(viewer, name);
      const won = name === 'carol';
      const expected = results[name]?.rating;
      s.check(prof.ratingText === `${expected}?`, `${viewer.name} sees ${name}'s profile rating ${expected}? (got "${prof.ratingText}")`);
      s.check(
        prof.stats.games === 1 && prof.stats.wins === (won ? 1 : 0) && prof.stats.losses === (won ? 0 : 1) && prof.stats.draws === 0,
        `${name}'s profile shows 1 game, ${won ? '1 win' : '1 loss'} (got ${JSON.stringify(prof.stats)})`,
      );
      s.check(
        !!prof.chartLabel && /2 points, from 1500 to/.test(prof.chartLabel) && prof.chartSvg > 0,
        `${name}'s profile has a rating chart from 1500 to the new rating (got ${prof.chartLabel})`,
      );
      if (viewer === carol && name === 'dave') await s.shot(carol, 'profile-dave');
    }
  }
  // The game is in the history list of both profiles.
  const history = await carol.page.locator('main, body').getByText(/resign/i).count();
  s.check(history > 0, 'the finished game appears in the profile game history');

  // Both appear on the leaderboard.
  await carol.page.goto('/leaderboard');
  await carol.page.getByRole('link', { name: /carol/ }).first().waitFor({ timeout: 5000 }).catch(() => undefined);
  const board = await carol.page.locator('table').first().innerText().catch(() => '');
  s.check(/carol/.test(board) && /dave/.test(board), 'the leaderboard lists carol and dave after their rated game');
  const carolLine = (await carol.page.locator('tr', { hasText: 'carol' }).first().innerText().catch(() => '')).replace(/\s+/g, ' ');
  s.check(carolLine.includes(String(results.carol?.rating)), `the leaderboard shows carol's new rating (line: "${carolLine.trim()}")`);

  // Sign out and back in: the account keeps its rating.
  await carol.page.getByRole('button', { name: 'carol' }).click();
  await carol.page.getByRole('menuitem', { name: 'Sign out' }).click();
  await carol.page.getByRole('link', { name: 'Sign in' }).waitFor({ timeout: 5000 });
  await carol.page.getByRole('link', { name: 'Sign in' }).click();
  await carol.page.getByLabel('Username').fill('carol');
  await carol.page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await carol.page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await carol.page.getByRole('button', { name: 'carol' }).waitFor({ timeout: 10_000 });
  const again = await readProfile(carol, 'carol');
  s.check(again.ratingText === `${results.carol?.rating}?`, `after signing in again carol's rating is ${results.carol?.rating}? (got ${again.ratingText})`);
}

/* ------------------------------------------------------------------ */
/* Scenario 3: correspondence via a direct challenge                    */
/* ------------------------------------------------------------------ */

async function bellUnread(page) {
  const label = (await page.getByRole('button', { name: /^Notifications/ }).getAttribute('aria-label')) ?? '';
  return Number(/(\d+) unread/.exec(label)?.[1] ?? 0);
}

async function correspondence(s) {
  const erin = await s.person('erin');
  const frank = await s.person('frank');
  await Promise.all([signup(erin, 'erin'), signup(frank, 'frank')]);

  // Move confirmation for correspondence is the default preference.
  await erin.page.goto('/settings');
  const confirmGroup = erin.page.getByRole('group', { name: 'Confirm moves' });
  await confirmGroup.waitFor();
  s.check(
    (await confirmGroup.getByRole('button', { name: 'Correspondence' }).getAttribute('aria-pressed')) === 'true',
    'Settings: "Confirm moves" defaults to Correspondence',
  );

  // Erin challenges frank: Play with a friend, correspondence, 1 day per move.
  await erin.page.goto('/');
  await erin.page.getByRole('button', { name: 'Play with a friend' }).click();
  const dialog = erin.page.getByRole('dialog', { name: 'Play with a friend' });
  await dialog.waitFor();
  const search = dialog.getByRole('combobox', { name: 'Opponent (optional)' });
  await search.click();
  await search.pressSequentially('frank', { delay: 40 });
  const option = erin.page.getByRole('option', { name: /frank/ });
  await option.first().waitFor({ timeout: 5000 });
  await option.first().click();
  await dialog.getByRole('group', { name: 'Kind of game' }).getByRole('button', { name: 'Correspondence' }).click();
  await dialog.getByRole('group', { name: 'Days per move' }).getByRole('button', { name: /^1\s*day/ }).click();
  await dialog.getByRole('button', { name: 'Casual', exact: true }).click();
  await dialog.getByRole('button', { name: 'Play black (moves first)' }).click();
  await erin.page.waitForURL(/\/challenge\/[^/]+$/, { timeout: 10_000 });
  const challengeUrl = new URL(erin.page.url()).pathname;
  await erin.page.getByRole('heading', { name: 'Challenge to frank' }).waitFor({ timeout: 5000 });
  const facts = await erin.page.locator('dl').first().innerText();
  s.check(/Correspondence · 1 day/.test(facts), `challenge page shows "Correspondence · 1 day" (got: ${facts.replace(/\n/g, ' | ')})`);
  await s.shot(erin, 'challenge-sent');

  // Frank (in the lobby) gets a toast and a bell notification.
  const toast = frank.page.getByRole('status').filter({ hasText: 'erin challenges you' });
  await toast.first().waitFor({ timeout: 10_000 });
  await waitUntil(async () => (await bellUnread(frank.page)) >= 1, { timeout: 5000, msg: "frank's bell to show an unread notification" }).catch(() => undefined);
  s.check((await bellUnread(frank.page)) >= 1, 'frank\'s bell shows an unread notification');
  await s.shot(frank, 'challenge-received');
  await frank.page.getByRole('button', { name: /^Notifications/ }).click();
  const item = frank.page.getByRole('dialog', { name: 'Notifications' }).getByRole('link', { name: /erin/ });
  await item.first().waitFor({ timeout: 5000 });
  await item.first().click();
  await frank.page.waitForURL((u) => u.pathname === challengeUrl, { timeout: 5000 });
  const heading = frank.page.getByRole('heading', { name: 'erin challenges you' });
  await heading.waitFor({ timeout: 5000 });
  const card = frank.page.locator('.box', { has: heading });
  if ((await frank.page.getByRole('status').filter({ hasText: 'erin challenges you' }).count()) > 0) {
    s.note('the sticky "erin challenges you" toast stays on screen after opening the challenge page from the bell (duplicate Accept/Decline)');
  }
  await card.getByRole('button', { name: 'Accept', exact: true }).click();
  const [gid, gid2] = await Promise.all([onGamePage(frank), onGamePage(erin)]);
  s.check(gid === gid2, 'both players land on the same correspondence game');
  s.check((await myColor(erin.page)) === 'black', 'erin plays black as chosen');

  // Erin plays with confirmation: the first click only places a pending stone.
  const board = gameBoard(erin.page);
  await waitUntil(async () => /your turn/.test((await board.getAttribute('aria-label')) ?? ''), { timeout: 10_000, msg: "erin's turn" });
  const turnNote = await erin.page.getByText(/Your turn · Move within/).innerText().catch(() => '');
  s.check(/Move within (23 hours|1 day)/.test(turnNote), `erin sees the per-move deadline (got "${turnNote}")`);
  await clickPoint(erin.page, board, 'G7');
  await erin.page.getByRole('group', { name: 'Confirm your move' }).waitFor({ timeout: 5000 });
  s.check((await shownMoves(erin.page)) === 0, 'with confirmation on, a click does not play the move yet');
  await s.shot(erin, 'confirm-move');
  // Frank leaves the game page; he should be told when it is his turn.
  await frank.page.goto('/');
  await frank.page.getByRole('button', { name: 'Create a game' }).first().waitFor();
  const frankUnread = await bellUnread(frank.page);
  await erin.page.getByRole('group', { name: 'Confirm your move' }).getByRole('button', { name: 'Confirm' }).click();
  await waitForMoves(erin, 1);

  const yourTurn = frank.page.getByRole('status').filter({ hasText: 'Your turn against erin' });
  s.check(await yourTurn.first().waitFor({ timeout: 10_000 }).then(() => true, () => false), 'frank gets a "Your turn" toast in the lobby');
  await waitUntil(async () => (await bellUnread(frank.page)) > frankUnread, { timeout: 5000, msg: 'bell count to grow' }).catch(() => undefined);
  s.check((await bellUnread(frank.page)) > frankUnread, 'frank\'s bell count grows with the your-turn notification');
  const myGames = frank.page.locator('section[aria-labelledby="my-games-title"]');
  s.check(await myGames.waitFor({ timeout: 10_000 }).then(() => true, () => false), 'the game appears in frank\'s "Your games"');
  s.check(/1 waiting for you/.test(await myGames.innerText().catch(() => '')), '"Your games" says 1 waiting for you');
  await s.shot(frank, 'your-turn');

  // Frank opens the game from "Your games", reloads, and answers (with confirmation).
  await myGames.getByRole('link').first().click();
  await onGamePage(frank);
  await waitUntil(async () => (await bellUnread(frank.page)) === 0, { timeout: 5000, msg: 'bell cleared' }).catch(() => undefined);
  s.check((await bellUnread(frank.page)) === 0, `opening the game marks its notifications read (bell shows ${await bellUnread(frank.page)} unread)`);
  await frank.page.reload();
  await gameBoard(frank.page).waitFor();
  s.check((await shownMoves(frank.page)) === 1, 'after a reload frank sees erin\'s move');
  // Erin is elsewhere (her profile) when frank moves.
  await erin.page.goto('/@/erin');
  await playMove(frank, 'H8', { confirm: true, expectPly: 2 });
  const erinToast = erin.page.getByRole('status').filter({ hasText: 'Your turn against frank' });
  s.check(await erinToast.first().waitFor({ timeout: 10_000 }).then(() => true, () => false), 'erin gets a "Your turn" toast on her profile page');
  // A couple more moves across reloads.
  await erin.page.goto(`/game/${gid}`);
  await gameBoard(erin.page).waitFor();
  await playMove(erin, 'G6', { confirm: true, expectPly: 3 });
  await frank.page.reload();
  await gameBoard(frank.page).waitFor();
  // Erin keeps the game open in a background tab while frank answers.
  await setHidden(erin.page, true);
  const tHidden = await erin.page.evaluate(() => Date.now());
  await playMove(frank, 'H7', { confirm: true, expectPly: 4 });
  await waitForMoves(erin, 4);
  await sleep(1500);
  const desk = await notificationsSince(erin.page, tHidden);
  const erinTitles = await titlesSince(erin.page, tHidden);
  s.check(
    desk.some((n) => /turn/i.test(n.title)),
    `erin (game open in a background tab) gets a "your turn" desktop notification (got ${JSON.stringify(desk)}; titles ${JSON.stringify(erinTitles)})`,
  );
  await setHidden(erin.page, false);
  await erin.page.reload();
  await gameBoard(erin.page).waitFor();
  await waitForMoves(erin, 4);
  const moves = await erin.page.getByRole('list', { name: 'Moves' }).innerText();
  s.check(/G7[\s\S]*H8[\s\S]*G6[\s\S]*H7/.test(moves), `after reloads the move list is G7 H8 G6 H7 (got: ${moves.replace(/\n/g, ' ')})`);

  // Both players have it in their ongoing games.
  for (const p of [erin, frank]) {
    await p.page.goto('/');
    const box = p.page.locator('section[aria-labelledby="my-games-title"]');
    const ok = await box.waitFor({ timeout: 10_000 }).then(() => true, () => false);
    s.check(ok && (await box.locator(`a[href="/game/${gid}"]`).count()) > 0, `${p.name}'s "Your games" lists the correspondence game`);
  }
  await s.shot(erin, 'your-games');

  // The "N games in play" link must not lead to an empty /watch page.
  const counts = await erin.page.getByRole('link', { name: /in play$/ }).innerText();
  await erin.page.getByRole('link', { name: /in play$/ }).click();
  await erin.page.waitForURL(/\/watch$/);
  await erin.page.getByRole('heading', { name: 'Games in progress' }).waitFor();
  await sleep(800);
  const header = await erin.page.locator('p', { hasText: /in play ·/ }).first().innerText().catch(() => '');
  const listed = await erin.page.locator('a[href^="/game/"][aria-label^="Watch "]').count();
  const empty = await erin.page.getByText('No games are being played right now').count();
  s.check(
    !(empty && /^[1-9]/.test(header)),
    `/watch is consistent: lobby says "${counts}", /watch header "${header}", ${listed} games listed${empty ? ', "No games are being played right now"' : ''}`,
  );
  await s.shot(erin, 'watch-count');
}

/* ------------------------------------------------------------------ */
/* Scenario 4: friends                                                 */
/* ------------------------------------------------------------------ */

async function friendRow(page, name) {
  return page.locator('section[aria-labelledby="friends-title"] li', { has: page.locator(`a[href="/@/${name}"]`) });
}

async function friends(s) {
  const gina = await s.person('gina');
  const hank = await s.person('hank');
  await Promise.all([signup(gina, 'gina'), signup(hank, 'hank')]);

  await gina.page.goto('/@/hank');
  await gina.page.getByRole('button', { name: '+ Add friend' }).click();
  await gina.page.getByText('Friend request sent').waitFor({ timeout: 5000 });

  const toast = hank.page.getByRole('status').filter({ hasText: 'gina wants to be your friend' });
  s.check(await toast.first().waitFor({ timeout: 10_000 }).then(() => true, () => false), 'hank gets a friend-request toast');
  await hank.page.goto('/friends');
  const requests = hank.page.locator('section[aria-labelledby="friends-incoming"]');
  await requests.waitFor({ timeout: 5000 });
  await s.shot(hank, 'request');
  await requests.locator('li', { hasText: 'gina' }).getByRole('button', { name: 'Accept' }).click();
  const ginaOnHank = await friendRow(hank.page, 'gina');
  await ginaOnHank.waitFor({ timeout: 5000 });
  await waitUntil(async () => /Online/.test(await ginaOnHank.innerText()), { timeout: 5000, msg: 'gina shown online' }).catch(() => undefined);
  s.check(/Online/.test(await ginaOnHank.innerText()), `hank sees gina online (got: ${(await ginaOnHank.innerText()).replace(/\n/g, ' | ')})`);
  s.check((await ginaOnHank.locator('[aria-label="online"]').count()) === 1, 'gina has a green online dot on hank\'s list');

  // Gina gets "New friend" and sees hank online on her list.
  const accepted = gina.page.getByRole('status').filter({ hasText: 'hank accepted your friend request' });
  s.check(await accepted.first().waitFor({ timeout: 10_000 }).then(() => true, () => false), 'gina gets a friend-accepted toast');
  // Gina is still on hank's profile: it updates without a reload.
  s.check(
    await gina.page.getByText('✓ Friends').waitFor({ timeout: 5000 }).then(() => true, () => false),
    'hank\'s profile (open in gina\'s tab) switches to "✓ Friends" live',
  );
  // The lobby's "Friends online" box lists hank.
  await gina.page.goto('/');
  const box = gina.page.locator('section[aria-labelledby="friends-online-title"]');
  s.check(
    await box.locator('a[href="/@/hank"]').waitFor({ timeout: 5000 }).then(() => true, () => false),
    'the lobby "Friends online" box lists hank',
  );
  await gina.page.goto('/friends');
  const hankOnGina = await friendRow(gina.page, 'hank');
  await hankOnGina.waitFor({ timeout: 5000 });
  s.check(/Online/.test(await hankOnGina.innerText()), 'gina sees hank online');
  await s.shot(gina, 'friends');

  // Hank closes the app: gina's list shows him offline, live.
  await hank.page.goto('about:blank');
  const offline = await waitUntil(async () => (await hankOnGina.locator('[aria-label="offline"]').count()) === 1, {
    timeout: 15_000,
    msg: 'hank shown offline',
  }).then(() => true, () => false);
  s.check(offline, 'gina sees hank go offline without reloading');
  await hank.page.goto('/friends');
  await waitUntil(async () => (await hankOnGina.locator('[aria-label="online"]').count()) === 1, { timeout: 15_000, msg: 'hank shown online again' }).then(
    () => true,
    () => s.check(false, 'gina sees hank come back online without reloading'),
  );

  // Gina unfriends hank.
  await gina.page.getByRole('button', { name: 'Remove hank from friends' }).click();
  const modal = gina.page.getByRole('dialog', { name: 'Remove friend' });
  await modal.getByRole('button', { name: 'Remove' }).click();
  await modal.waitFor({ state: 'detached', timeout: 5000 });
  await gina.page.getByText('No friends yet.').waitFor({ timeout: 5000 });
  await hank.page.reload();
  await hank.page.locator('section[aria-labelledby="friends-title"]').waitFor();
  s.check((await (await friendRow(hank.page, 'gina')).count()) === 0, 'after unfriending, gina is gone from hank\'s list');
  await gina.page.goto('/@/hank');
  s.check(await gina.page.getByRole('button', { name: '+ Add friend' }).waitFor({ timeout: 5000 }).then(() => true, () => false), 'hank\'s profile offers "+ Add friend" again');
}

/* ------------------------------------------------------------------ */
/* Scenario 5: guest vs the computer, then the analysis board          */
/* ------------------------------------------------------------------ */

const CANDIDATES = ['G7', 'G6', 'G8', 'F7', 'H7', 'F6', 'H8', 'F8', 'H6', 'E5', 'J9', 'E9', 'J5', 'D4', 'K10', 'D10', 'K4'];

async function playedCoords(page) {
  const labels = await page.getByRole('list', { name: 'Moves' }).getByRole('button').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label') ?? ''));
  return labels.map((l) => /([A-HJ-N]\d{1,2})/.exec(l.split(',')[1] ?? '')?.[1]).filter(Boolean);
}

async function guestVsComputer(s) {
  const guest = await s.person('guest');
  await guest.page.goto('/');
  await guest.page.getByRole('button', { name: 'Play with the computer' }).click();
  const dialog = guest.page.getByRole('dialog', { name: 'Play with the computer' });
  await dialog.waitFor();
  const cards = dialog.locator('fieldset label');
  await cards.first().waitFor({ timeout: 10_000 });
  const levels = await cards.allInnerTexts();
  s.log(`bots: ${levels.map((t) => t.replace(/\s+/g, ' ')).join(' / ')}`);
  // The weakest bot: lowest level (the list is sorted by level).
  const weakest = cards.filter({ hasText: 'Level 1 ' });
  s.check((await weakest.count()) === 1, 'there is exactly one level-1 bot');
  const botName = (await weakest.first().locator('[class*="botName"]').innerText()).trim();
  await weakest.first().click();
  s.check(await dialog.getByText(new RegExp(`${botName} —`)).isVisible(), `${botName} is selected`);
  s.check((await dialog.getByRole('button', { name: 'Rated' }).isDisabled()) === true, 'guests cannot pick Rated');
  await dialog.getByRole('button', { name: 'Play black (moves first)' }).click();
  const gameId = await onGamePage(guest);
  s.log(`game ${gameId} vs ${botName}`);
  const top = await guest.page.locator('section[aria-label="White"]').innerText();
  s.check(new RegExp(botName).test(top) && /bot/i.test(top), `the opponent card shows ${botName} with a BOT tag (got: ${top.replace(/\n/g, ' ')})`);

  // Play 3 moves here and 1 on the phone below, waiting for the bot's reply
  // each time. The guest's scripted moves never block, so a bot that gets a
  // fifth stone can (legitimately) win with five; with 4 white stones it
  // cannot, which keeps the game going until the guest resigns.
  for (let i = 0; i < 3; i++) {
    const taken = new Set(await playedCoords(guest.page));
    const coord = CANDIDATES.find((c) => !taken.has(c));
    await playMove(guest, coord, { expectPly: 2 * i + 1 });
    await waitForMoves(guest, 2 * i + 2, 20_000);
  }
  const played0 = await playedCoords(guest.page);
  s.check(played0.length >= 6, `6 moves were played (got ${played0.join(' ')})`);
  await s.shot(guest, 'vs-bot');

  // On a phone: the page does not scroll sideways and the board can be played.
  await guest.page.setViewportSize({ width: 380, height: 800 });
  await sleep(400);
  const overflow = await guest.page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  s.check(overflow <= 0, `the game page fits a 380 px wide screen (horizontal overflow ${overflow} px)`);
  const box = await gameBoard(guest.page).boundingBox();
  s.check(box && box.x >= 0 && box.x + box.width <= 380 + 1, `the board fits the phone screen (x ${box?.x}, width ${box?.width})`);
  const taken = new Set(await playedCoords(guest.page));
  await playMove(guest, CANDIDATES.find((c) => !taken.has(c)), { expectPly: 7 });
  await waitForMoves(guest, 8, 20_000);
  await s.shot(guest, 'vs-bot-phone');
  await guest.page.setViewportSize({ width: 1400, height: 900 });
  const played = await playedCoords(guest.page);

  // Resign, then analyse.
  await guest.page.getByRole('button', { name: 'Resign' }).click();
  await guest.page.getByRole('group', { name: 'Confirm resignation' }).getByRole('button', { name: 'Resign' }).click();
  const panel = resultPanel(guest.page);
  await panel.waitFor({ timeout: 10_000 });
  s.check(/White wins/.test(await panel.innerText()), 'result: White wins (guest resigned)');
  const total = (await playedCoords(guest.page)).length;
  await panel.getByRole('link', { name: 'Analyse' }).click();
  await guest.page.waitForURL(new RegExp(`/analysis/${gameId}$`), { timeout: 5000 });
  const board = analysisBoard(guest.page);
  await board.waitFor({ timeout: 10_000 });
  const moveButtons = guest.page.getByRole('region', { name: 'Moves' }).getByRole('button');
  await waitUntil(async () => (await moveButtons.count()) === total, { timeout: 5000, msg: `${total} moves in the analysis move list` }).catch(() => undefined);
  s.check((await moveButtons.count()) === total, `analysis move list has all ${total} moves (got ${await moveButtons.count()})`);
  const firstLabel = await moveButtons.first().getAttribute('aria-label');
  s.check(firstLabel === `move 1, Black ${played[0]}`, `first move in the analysis is "${played[0]}" (got "${firstLabel}")`);

  // Turn the engine on: an evaluation appears.
  const engine = guest.page.getByRole('region', { name: 'Engine' });
  await engine.locator('label.switch').click();
  s.check(await guest.page.getByRole('checkbox', { name: 'Local engine' }).isChecked(), 'the engine switch turns on');
  const evaluated = await waitUntil(async () => /Depth \d+/.test(await engine.innerText()), { timeout: 15_000, msg: 'engine depth' }).then(() => true, () => false);
  const engineText = await engine.innerText();
  s.check(evaluated, `the engine reports a search depth (got: ${engineText.replace(/\n/g, ' | ')})`);
  s.check(/[+−-]?\d+(\.\d+)?|#|Black|White/.test(engineText.split('\n')[0] ?? ''), 'the engine shows a score');
  s.check(await guest.page.getByRole('meter', { name: 'Evaluation' }).isVisible(), 'the evaluation bar is shown');
  await s.shot(guest, 'analysis');

  // Step through moves with the buttons and the keyboard.
  const label = async () => (await board.getAttribute('aria-label')) ?? '';
  await guest.page.getByRole('button', { name: 'First position' }).click();
  s.check(/starting position/.test(await label()), `First position → starting position (got "${await label()}")`);
  await guest.page.getByRole('button', { name: 'Next move' }).click();
  s.check(new RegExp(`after move 1 \\(${played[0]}\\)`).test(await label()), `Next → after move 1 (${played[0]}) (got "${await label()}")`);
  await guest.page.getByRole('button', { name: 'Next move' }).click();
  s.check(new RegExp(`after move 2 \\(${played[1]}\\)`).test(await label()), `Next → after move 2 (got "${await label()}")`);
  await guest.page.getByRole('button', { name: 'Last move' }).click();
  s.check(new RegExp(`after move ${total} `).test(await label()), `Last → after move ${total} (got "${await label()}")`);
  await board.click({ position: { x: 2, y: 2 } }).catch(() => undefined); // focus the page, not an input
  await guest.page.keyboard.press('ArrowLeft');
  s.check(new RegExp(`after move ${total - 1} `).test(await label()), `← → after move ${total - 1} (got "${await label()}")`);
  await moveButtons.nth(2).click();
  s.check(new RegExp(`after move 3 \\(${played[2]}\\)`).test(await label()), `clicking move 3 in the list → after move 3 (got "${await label()}")`);

  // The guest signs up: the game against the computer stays with the new account.
  await signup(guest, 'newbie');
  const prof = await readProfile(guest, 'newbie');
  s.check(prof.stats.games === 1 && prof.stats.losses === 1, `newbie's profile counts the game played as a guest (got ${JSON.stringify(prof.stats)})`);
  s.check(
    (await guest.page.locator(`a[href="/game/${gameId}"], a[href="/analysis/${gameId}"]`).count()) > 0 || /Pebble|${botName}/.test(await guest.page.locator('section', { hasText: 'Games' }).last().innerText()),
    'newbie\'s game history lists the game against the computer',
  );
}

/* ------------------------------------------------------------------ */
/* Scenario 6: lobby liveliness and watching                           */
/* ------------------------------------------------------------------ */

async function lobbyAndWatch(s) {
  const guest = await s.person('guest');
  // A second guest posts a seek that lets a computer accept; a house bot should take it within ~30–60 s.
  const waiter = await s.person('waiter');
  await waiter.page.goto('/');
  await createSeek(waiter, { preset: '5+3', rated: false, allowBots: true, color: 'Random' });
  const seekPostedAt = Date.now();
  const botTakesSeek = onGamePage(waiter, 80_000).then(
    () => (Date.now() - seekPostedAt) / 1000,
    () => null,
  );
  const t0 = Date.now();
  await guest.page.goto('/');
  const lobby = guest.page.locator('section[aria-label="Lobby"]');
  const botRows = lobby.locator('tbody tr', { has: guest.page.locator('.badge-bot') });
  await botRows.first().waitFor({ timeout: 10_000 });
  s.log(`bot seeks visible after ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  const n = await botRows.count();
  s.check(n >= 2 && n <= 4, `the lobby shows 2–4 bot seeks (got ${n})`);
  const rows = await lobby.locator('tbody tr').count();
  const humanRows = await lobby.locator('tbody tr', { hasText: 'Anonymous' }).count(); // the waiting guest's seek
  s.check(rows - humanRows === n, `every other lobby row is a labelled BOT seek (rows ${rows}, bot rows ${n}, guest rows ${humanRows})`);
  const live = guest.page.locator('section[aria-labelledby="live-games-title"]');
  await live.waitFor({ timeout: 10_000 });
  const cards = live.locator('a[href^="/game/"]');
  await cards.first().waitFor({ timeout: 15_000 });
  s.check((await cards.count()) >= 1, `games in progress are listed on the home page (${await cards.count()})`);
  // Correspondence tab has bot seeks too.
  await lobby.getByRole('tab', { name: /Correspondence/ }).click();
  const corr = await lobby.locator('tbody tr').count();
  s.check(corr >= 1, `the correspondence tab has bot seeks (got ${corr})`);
  await lobby.getByRole('tab', { name: /Real time/ }).click();
  await s.shot(guest, 'lobby');

  // Watch a game and see moves arrive.
  await guest.page.goto('/watch');
  const tiles = guest.page.locator('a[href^="/game/"][aria-label^="Watch "]');
  await tiles.first().waitFor({ timeout: 15_000 });
  await s.shot(guest, 'watch');
  await tiles.first().click();
  await onGamePage(guest);
  s.check(await guest.page.getByText('Watching', { exact: true }).first().isVisible(), 'the game page says "Watching"');
  const before = await shownMoves(guest.page);
  const grew = await waitUntil(async () => (await shownMoves(guest.page)) > before + 1, { timeout: 20_000, msg: 'new moves' }).then(
    () => true,
    async () => (await resultPanel(guest.page).count()) > 0,
  );
  s.check(grew, `moves arrive live while watching (from ${before} to ${await shownMoves(guest.page)})`);
  const cardTexts = await guest.page.locator('section[aria-label="Black"], section[aria-label="White"]').allInnerTexts();
  s.check(cardTexts.every((t) => /bot/i.test(t)), `both showcase players carry the BOT tag (got ${JSON.stringify(cardTexts)})`);
  await s.shot(guest, 'watching');

  // Join a casual bot seek from the lobby: the bot plays.
  await guest.page.goto('/');
  const casualBot = guest.page.locator('section[aria-label="Lobby"] tbody tr', { has: guest.page.locator('.badge-bot'), hasText: 'Casual' });
  await casualBot.first().waitFor({ timeout: 10_000 });
  const seekText = (await casualBot.first().innerText()).replace(/\s+/g, ' ');
  await casualBot.first().click();
  await onGamePage(guest);
  const color = await myColor(guest.page);
  s.log(`guest joined "${seekText}" as ${color}`);
  if (color === 'white') await waitForMoves(guest, 1, 20_000);
  const n0 = await shownMoves(guest.page);
  await playMove(guest, n0 === 0 ? 'G7' : 'H8', { expectPly: n0 + 1 });
  const replied = await waitUntil(async () => (await shownMoves(guest.page)) >= n0 + 2, { timeout: 20_000, msg: 'the bot to reply' }).then(() => true, () => false);
  s.check(replied, `the bot replies in the game joined from the lobby (${seekText})`);
  await s.shot(guest, 'joined-bot-seek');

  const waited = await botTakesSeek;
  s.check(waited !== null, 'a house bot accepts a human seek that allows computer opponents within ~60 s');
  if (waited !== null) {
    s.log(`a bot took the waiting guest's seek after ${waited.toFixed(0)} s`);
    const opp = await waiter.page.locator('section[aria-label="Black"], section[aria-label="White"]').allInnerTexts();
    s.check(opp.some((t) => /bot/i.test(t)), `the opponent who took the seek is a labelled BOT (got ${JSON.stringify(opp)})`);
    await s.shot(waiter, 'bot-took-seek');
  }
}

/* ------------------------------------------------------------------ */
/* Scenario 7: clocks and the first-move abort                         */
/* ------------------------------------------------------------------ */

const clockOf = (page, color) => page.locator(`section[aria-label^="${color === 'black' ? 'Black' : 'White'}"] [role="timer"]`);
const clockText = async (page, color) => ((await clockOf(page, color).innerText()).split('\n').pop() ?? '').trim();
const toSeconds = (t) => {
  const m = /(\d+):(\d+)(?:\.(\d))?/.exec(t);
  return m ? Number(m[1]) * 60 + Number(m[2]) + (m[3] ? Number(m[3]) / 10 : 0) : NaN;
};

async function clocks(s) {
  // Two pairs of guests: one game to watch the clocks, one where black never moves.
  const [a, b, c, d] = await Promise.all(['ann', 'ben', 'cid', 'dot'].map((n) => s.person(n)));
  for (const p of [a, b, c, d]) await p.page.goto('/');

  // Abort game first (it needs 30 s of waiting): cid posts 3+2 as black and
  // browses the Learn pages while waiting; dot joins; cid is taken to the game.
  await createSeek(c, { preset: '3+2', color: 'Black' });
  await c.page.getByRole('link', { name: 'Learn', exact: true }).first().click();
  await c.page.waitForURL(/\/learn/);
  await acceptSeekOf(d, 'Anonymous');
  const cJoined = await onGamePage(c, 10_000).then(() => true, () => false);
  s.check(cJoined, 'the seek owner is taken to the game from another page (Learn) when the seek is accepted');
  if (!cJoined) await c.page.goto(`/game/${gameIdOf(d.page) ?? (await onGamePage(d))}`);
  await Promise.all([onGamePage(c), onGamePage(d)]);
  const abortStart = Date.now();
  const firstNoticeC = await c.page.getByText(/You have \d+ s to make your first move/).innerText().catch(() => '');
  const firstNoticeD = await d.page.getByText(/Waiting for Black's first move — \d+ s/).innerText().catch(() => '');
  s.check(!!firstNoticeC, `black sees the first-move countdown (got "${firstNoticeC}")`);
  s.check(!!firstNoticeD, `white sees "Waiting for Black's first move" (got "${firstNoticeD}")`);
  await s.shot(c, 'first-move-countdown');

  // Clock game: ann posts 3+2 as black, ben joins.
  await createSeek(a, { preset: '3+2', color: 'Black' });
  await acceptSeekOf(b, 'Anonymous');
  await Promise.all([onGamePage(a), onGamePage(b)]);
  s.check((await clockText(a.page, 'black')) === '3:00' && (await clockText(a.page, 'white')) === '3:00', 'both clocks show 3:00 before the first moves');
  await playMove(a, 'G7', { expectPly: 1 });
  await sleep(1500);
  s.check((await clockText(b.page, 'black')) === '3:00', `black's clock does not run after only black's first move (got ${await clockText(b.page, 'black')})`);
  await playMove(b, 'H8', { expectPly: 2 });
  // Now black's clock runs; white's does not.
  const b1 = toSeconds(await clockText(a.page, 'black'));
  const w1 = toSeconds(await clockText(a.page, 'white'));
  await sleep(2600);
  const b2 = toSeconds(await clockText(a.page, 'black'));
  const w2 = toSeconds(await clockText(a.page, 'white'));
  const bOnB = toSeconds(await clockText(b.page, 'black'));
  s.log(`black ${b1} → ${b2} (white's view ${bOnB}), white ${w1} → ${w2}`);
  s.check(b1 - b2 >= 2 && b1 - b2 <= 3.5, `black's clock ticks down while black is to move (${b1} → ${b2})`);
  s.check(w1 === w2 && w1 === 180, `white's clock stands still at 3:00 (${w1} → ${w2})`);
  s.check(Math.abs(bOnB - b2) <= 1.5, `white sees the same black clock (${bOnB} vs ${b2})`);
  s.check(await clockOf(a.page, 'black').evaluate((e) => /running/.test(e.className)), 'black\'s clock is highlighted as running');
  await s.shot(a, 'clocks');
  // Black moves: increment added, white's clock starts.
  await playMove(a, 'G6', { expectPly: 3 });
  await sleep(1500);
  const b3 = toSeconds(await clockText(b.page, 'black'));
  const w3 = toSeconds(await clockText(b.page, 'white'));
  s.check(b3 > b2 && b3 <= b2 + 2.1, `black gets the 2 s increment after moving (${b2} → ${b3})`);
  s.check(w3 < 180 && w3 >= 177, `white's clock runs after black's move (${w3})`);
  // A reload restores the same clocks.
  await b.page.reload();
  await gameBoard(b.page).waitFor();
  await sleep(300);
  const [rb, rw, ab, aw] = [
    toSeconds(await clockText(b.page, 'black')),
    toSeconds(await clockText(b.page, 'white')),
    toSeconds(await clockText(a.page, 'black')),
    toSeconds(await clockText(a.page, 'white')),
  ];
  s.check(Math.abs(rb - ab) <= 1 && Math.abs(rw - aw) <= 1.5, `after a reload white's clocks match black's view (black ${rb}/${ab}, white ${rw}/${aw})`);

  // Ben (white, to move) closes the game: ann may claim victory after 30 s (blitz).
  await b.page.goto('about:blank');
  const leftAt = Date.now();
  const leftNotice = a.page.getByText(/Anonymous left the game\./);
  s.check(await leftNotice.waitFor({ timeout: 5000 }).then(() => true, () => false), 'ann sees "Anonymous left the game." when ben closes the tab');
  const countdown = await a.page.getByText(/You can claim victory in \d+ s/).innerText().catch(() => '');
  s.check(/claim victory in (2\d|3[01]) s/.test(countdown), `ann sees the claim countdown (got "${countdown}")`);

  // Back to the abort game: after 30 s without black's first move it is aborted.
  const left = 30_000 - (Date.now() - abortStart);
  s.log(`waiting ${(left / 1000).toFixed(0)} s for the first-move abort`);
  for (const p of [c, d]) {
    const panel = resultPanel(p.page);
    const ok = await panel.waitFor({ timeout: Math.max(0, left) + 8000 }).then(() => true, () => false);
    const text = ok ? await panel.innerText() : '';
    s.check(/Game aborted/.test(text), `${p.name} sees "Game aborted" after the first-move window (got: ${text.replace(/\n/g, ' | ')})`);
  }
  const abortedAfter = (Date.now() - abortStart) / 1000;
  s.check(abortedAfter >= 28 && abortedAfter <= 36, `the abort comes ~30 s after the game started (${abortedAfter.toFixed(1)} s)`);
  await s.shot(d, 'aborted');

  // Claim victory once the grace period is over.
  const claim = a.page.getByRole('button', { name: 'Claim victory' });
  const claimable = await claim.waitFor({ timeout: Math.max(0, 30_000 - (Date.now() - leftAt)) + 5000 }).then(() => true, () => false);
  s.check(claimable, `"Claim victory" appears ~30 s after the opponent left (${((Date.now() - leftAt) / 1000).toFixed(0)} s)`);
  if (claimable) {
    await claim.click();
    const panel = resultPanel(a.page);
    await panel.waitFor({ timeout: 5000 });
    const text = await panel.innerText();
    s.check(/You won/.test(text) && /Black wins/.test(text) && /left/.test(text), `claiming gives "Black wins — opponent left" (got: ${text.replace(/\n/g, ' | ')})`);
    const w1 = await clockText(a.page, 'white');
    await sleep(2000);
    const w2 = await clockText(a.page, 'white');
    const running = await clockOf(a.page, 'white').evaluate((e) => /running/.test(e.className));
    s.check(w1 === w2 && !running, `the clocks stop when the game ends (white ${w1} → ${w2}, running class: ${running})`);
    await s.shot(a, 'claimed');
  }
}

/* ------------------------------------------------------------------ */
/* Scenario 10: puzzles                                                */
/* ------------------------------------------------------------------ */

async function puzzles(s) {
  const p = await s.person('pam');
  const { puzzles: list } = JSON.parse(readFileSync(path.join(ROOT, 'client/src/features/puzzles/puzzles.json'), 'utf8'));
  const board = () => p.page.locator('svg[role="img"][aria-label^="Puzzle board"]');
  const progress = () => p.page.evaluate(() => JSON.parse(localStorage.getItem('gir.puzzles.v1') ?? 'null'));
  const feedback = () => p.page.locator('[aria-live="polite"]').first().innerText();
  const ready = async () => {
    await board().waitFor({ timeout: 10_000 });
    await sleep(900); // the opponent's last move is played in first
  };

  // The home page shows the puzzle of the day and links to it.
  await p.page.goto('/');
  const daily = p.page.getByRole('link', { name: /^Puzzle of the day:/ });
  await daily.waitFor({ timeout: 10_000 });
  const dailyTask = (await daily.getAttribute('aria-label')).replace('Puzzle of the day: ', '');
  await daily.click();
  await p.page.waitForURL(/\/puzzles\/daily$/);
  await ready();
  s.check((await p.page.getByText(dailyTask.replace(/ and defend$/, '')).count()) > 0, `the daily page shows the task from home ("${dailyTask}")`);

  // A win in 2 by link: a wrong move, then the solution.
  const puzzle = list.find((q) => q.kind === 'win' && q.winIn === 2);
  const line = puzzle.line.split(' ');
  const taken = new Set([...puzzle.moves.split(' '), ...line]);
  const wrong = ['A1', 'N1', 'A13', 'N13', 'B2', 'M12'].find((c) => !taken.has(c));
  await p.page.goto(`/puzzles/${puzzle.id}`);
  await ready();
  const t0 = Date.now();
  await clickPoint(p.page, board(), wrong);
  await waitUntil(async () => /Try again/.test(await feedback()), { timeout: 3000, msg: 'the wrong-move message' });
  s.check((await feedback()).includes(wrong), `the message names the move (${(await feedback()).replace(/\n/g, ' ')})`);
  const afterWrong = await progress();
  s.check(afterWrong?.rating < 1200 && afterWrong?.played === 1, `a wrong first try costs rating at once (${afterWrong?.rating})`);
  await s.shot(p, 'wrong');
  await clickPoint(p.page, board(), line[0]);
  await sleep(900); // the reply
  await clickPoint(p.page, board(), line[2]);
  await waitUntil(async () => /Solved/.test(await feedback()), { timeout: 3000, msg: 'the solved message' });
  const sounds = await soundsSince(p.page, t0);
  s.check(sounds.includes('error') && sounds.includes('win'), `sounds for the wrong move and the win (${sounds.join(', ')})`);
  const solved = await progress();
  s.check(solved.solved === 1 && solved.streak === 0 && solved.rating === afterWrong.rating, `solved with a mistake: counted, no streak, rating unchanged (${JSON.stringify({ solved: solved.solved, streak: solved.streak, rating: solved.rating })})`);
  const analyse = p.page.getByRole('link', { name: 'Analyse' });
  s.check(/^\/analysis\?moves=.*&ply=\d+$/.test((await analyse.getAttribute('href')) ?? ''), 'the Analyse link opens the analysis board at the puzzle position');
  await s.shot(p, 'solved');

  // The stream: stats, "Show solution", next puzzle.
  await p.page.getByRole('link', { name: 'More puzzles' }).click();
  await p.page.waitForURL(/\/puzzles$/);
  await ready();
  s.check(/\b1\s*Solved/i.test(await p.page.locator('main').innerText()), 'the stream shows one solved puzzle');
  const firstPrompt = await p.page.locator('main p').first().innerText();
  await p.page.getByRole('button', { name: 'Show solution' }).click();
  await waitUntil(async () => /That’s the solution/.test(await feedback()), { timeout: 8000, msg: 'the solution to play out' });
  await p.page.getByRole('button', { name: 'Next puzzle' }).click();
  await ready();
  const after = await progress();
  s.check(after.played === 2 && after.streak === 0 && after.history.length === 2, `"Show solution" counts as played, not solved (${JSON.stringify({ played: after.played, solved: after.solved })})`);
  s.check((await p.page.getByRole('button', { name: 'Show solution' }).count()) === 1, `"Next puzzle" opens a new puzzle (was: ${firstPrompt})`);
  await s.shot(p, 'stream');

  // Unknown ids say so.
  await p.page.goto('/puzzles/zzzzzz');
  await p.page.getByRole('heading', { name: 'Puzzle not found' }).waitFor({ timeout: 10_000 });
}

/* ------------------------------------------------------------------ */
/* Scenario 11: puzzle rush                                            */
/* ------------------------------------------------------------------ */

async function puzzleRush(s) {
  const { puzzles: list } = JSON.parse(readFileSync(path.join(ROOT, 'client/src/features/puzzles/puzzles.json'), 'utf8'));
  const byId = new Map(list.map((q) => [q.id, q]));
  const board = (p) => p.page.locator('svg[role="img"][aria-label^="Puzzle rush board"]');
  const current = async (p) => byId.get(await p.page.locator('[data-puzzle]').getAttribute('data-puzzle'));
  const main = (p) => p.page.locator('main').innerText();
  const records = (p) => p.page.evaluate(() => JSON.parse(localStorage.getItem('gir.puzzleRush.v1') ?? 'null'));
  const solveCurrent = async (p) => {
    const q = await current(p);
    const line = q.line.split(' ');
    await sleep(500); // the opponent's last move is played in
    for (let i = 0; i < line.length; i += 2) {
      await clickPoint(p.page, board(p), line[i]);
      if (i + 1 < line.length) await sleep(550); // the reply
    }
    return q;
  };
  const missCurrent = async (p) => {
    const q = await current(p);
    const taken = new Set([...q.moves.split(' '), ...q.line.split(' ')]);
    const wrong = ['A1', 'N1', 'A13', 'N13', 'B2', 'M12', 'B12', 'M2'].find((c) => !taken.has(c));
    await sleep(500);
    await clickPoint(p.page, board(p), wrong);
    return { q, wrong };
  };
  const nextPuzzle = (p, prevId) => waitUntil(async () => (await current(p))?.id !== prevId, { timeout: 4000, msg: 'the next puzzle' });

  // From the puzzle stream to the start screen.
  const p = await s.person('rhea');
  await p.page.goto('/puzzles');
  await p.page.getByRole('link', { name: /^Puzzle rush/ }).first().click();
  await p.page.waitForURL(/\/puzzles\/rush$/);
  await p.page.getByRole('heading', { name: 'Puzzle rush' }).waitFor({ timeout: 10_000 });
  s.check((await p.page.title()).startsWith('Puzzle rush'), `the tab says Puzzle rush (${await p.page.title()})`);
  await s.shot(p, 'start');

  // Three minutes: solve one, miss one, end the run.
  await p.page.getByRole('button', { name: /^3 minutes/ }).click();
  await p.page.getByRole('button', { name: 'Start' }).click();
  await board(p).waitFor({ timeout: 5000 });
  const first = await solveCurrent(p);
  await waitUntil(async () => /Solved!/.test(await main(p)), { timeout: 3000, msg: '"Solved!"' });
  await nextPuzzle(p, first.id);
  const { q: second, wrong } = await missCurrent(p);
  await waitUntil(async () => (await main(p)).includes(`${wrong} misses it`), { timeout: 3000, msg: 'the miss, with the right answer' });
  s.check((await p.page.getByRole('img', { name: 'Mistakes: 1 of 3' }).count()) === 1, 'a miss is a strike');
  const clock = await p.page.getByRole('timer').innerText();
  s.check(/^2:5\d$/.test(clock), `the clock runs down from 3:00 (${clock})`);
  await s.shot(p, 'run');
  await nextPuzzle(p, second.id);
  await p.page.getByRole('button', { name: 'End run' }).click();
  await p.page.getByText('You ended the run.').waitFor({ timeout: 3000 });
  const summary = await main(p);
  s.check(/\b1\s*puzzle solved/.test(summary), 'the summary shows the score');
  s.check(/New best!/.test(summary), 'the first score is a new best');
  s.check((await p.page.getByRole('link', { name: /^Puzzle \d: (solved|missed)/ }).count()) === 2, 'the summary lists the two finished puzzles');
  const href = await p.page.getByRole('link', { name: /^Puzzle 1: solved/ }).getAttribute('href');
  s.check(href === `/puzzles/${first.id}`, `each links to its own page (${href})`);
  const rec = await records(p);
  s.check(rec?.modes?.['3min']?.best === 1 && rec.modes['3min'].runs === 1, `the best score is kept (${JSON.stringify(rec?.modes?.['3min'])})`);
  await s.shot(p, 'summary');

  // Survival: no clock, three mistakes and out.
  await p.page.getByRole('button', { name: 'Change mode' }).click();
  await p.page.getByRole('button', { name: /^Survival/ }).click();
  await p.page.getByRole('button', { name: 'Start' }).click();
  await board(p).waitFor({ timeout: 5000 });
  s.check((await p.page.getByText('Time left').count()) === 0, 'Survival has no countdown');
  for (let i = 0; i < 3; i++) {
    const { q } = await missCurrent(p);
    if (i < 2) await nextPuzzle(p, q.id);
  }
  await p.page.getByText('Three mistakes.').waitFor({ timeout: 5000 });
  const rec2 = await records(p);
  s.check(rec2?.modes?.survival?.runs === 1 && rec2.mode === 'survival', `the Survival run is counted (${JSON.stringify(rec2)})`);
  await p.page.getByRole('button', { name: 'Change mode' }).click();
  s.check((await p.page.getByRole('button', { name: /^Survival/ }).getAttribute('aria-pressed')) === 'true', 'the start screen offers the mode played last');
  s.check(/Best 1/.test(await p.page.getByRole('button', { name: /^3 minutes/ }).innerText()), 'the start screen shows the best score per mode');

  // The clock runs out (a fake clock jumps ahead).
  const t = await s.person('tim');
  await t.page.clock.install();
  await t.page.goto('/puzzles/rush');
  await t.page.getByRole('button', { name: 'Start' }).click();
  await board(t).waitFor({ timeout: 10_000 });
  await t.page.clock.fastForward('03:01');
  await t.page.getByText('Time’s up!').first().waitFor({ timeout: 5000 });
  await t.page.getByRole('button', { name: 'Play again' }).waitFor({ timeout: 5000 });
  s.check(/\b0\s*puzzles solved/.test(await main(t)), 'a run that timed out shows its score');
}

/* ------------------------------------------------------------------ */
/* Scenario 8: premoves                                                */
/* ------------------------------------------------------------------ */

async function premoves(s) {
  const [black, white] = await Promise.all(['pia', 'per'].map((n) => s.person(n)));
  await Promise.all([black.page.goto('/'), white.page.goto('/')]);
  await createSeek(black, { preset: '3+2', color: 'Black' });
  await acceptSeekOf(white, 'Anonymous');
  await Promise.all([onGamePage(black), onGamePage(white)]);

  const label = (p) => gameBoard(p.page).getAttribute('aria-label').then((l) => l ?? '');
  const premoveOf = async (p) => /premove ([A-N]\d+)/.exec(await label(p))?.[1] ?? null;
  const ghost = (p) => gameBoard(p.page).locator('g[data-premove]');
  const moveCell = (p, n, color, coord) => p.page.getByRole('button', { name: `Move ${n}, ${color} ${coord}`, exact: true });

  await playMove(black, 'G7', { expectPly: 1 });
  await waitForMoves(white, 1);

  // White to move: black's clicks and typing set a premove instead of being refused.
  const board = gameBoard(black.page);
  await clickPoint(black.page, board, 'K10');
  s.check((await premoveOf(black)) === 'K10', `a click during the opponent's turn sets a premove (label: ${await label(black)})`);
  s.check((await ghost(black).count()) === 1, 'the premove is drawn as a ghost stone');
  s.check(await black.page.getByRole('status').filter({ hasText: 'Premove K10' }).isVisible(), '"Premove K10" shows under the board');
  await s.shot(black, 'premove-set');
  await clickPoint(black.page, board, 'K10');
  s.check((await premoveOf(black)) === null && (await ghost(black).count()) === 0, 'clicking the premove again cancels it');
  await clickPoint(black.page, board, 'J9');
  await clickPoint(black.page, board, 'C3');
  s.check((await premoveOf(black)) === 'C3', 'clicking another point moves the premove there');
  await black.page.keyboard.press('Escape');
  s.check((await premoveOf(black)) === null, 'Escape cancels the premove');
  const input = black.page.getByLabel('Type a move');
  await input.fill('j9');
  await input.press('Enter');
  s.check((await premoveOf(black)) === 'J9', 'typing a move during the opponent\'s turn sets the premove');
  const box = await board.boundingBox();
  await black.page.mouse.click(box.x + box.width / 2, box.y + box.height / 2, { button: 'right' });
  s.check((await premoveOf(black)) === null, 'right-clicking the board cancels the premove');

  // The premove is played the moment white's move arrives.
  await clickPoint(black.page, board, 'H6');
  await waitUntil(async () => /your turn/.test(await label(white)), { msg: 'white to move' });
  const t0 = Date.now();
  await clickPoint(white.page, gameBoard(white.page), 'H8');
  const landed = await waitUntil(async () => (await shownMoves(white.page)) === 3, { timeout: 5000, interval: 20, msg: 'the premove to reach white' }).then(() => true, () => false);
  s.check(landed && (await moveCell(white, 2, 'Black', 'H6').count()) === 1, 'white sees black\'s premove H6 as move 3');
  s.note(`black's premove H6 was on white's board ${Date.now() - t0} ms after white clicked H8`);
  s.check((await premoveOf(black)) === null && (await ghost(black).count()) === 0, 'the premove is gone once played');
  s.check(!(await toastTexts(black.page)).some((t) => /not played/.test(t)), 'the premove was not refused (sent on the new ply)');

  // A premove on the point white then takes is cancelled with a calm toast.
  await waitUntil(async () => /your turn/.test(await label(white)), { msg: 'white to move' });
  await clickPoint(black.page, board, 'J9');
  await playMove(white, 'J9', { expectPly: 4 });
  const toast = await waitUntil(async () => (await toastTexts(black.page)).find((t) => /Premove J9 cancelled/.test(t)), { timeout: 5000, msg: 'the cancel toast' }).catch(() => '');
  s.check(/Your opponent played there/.test(toast), `black is told the premove was cancelled (got "${toast.replace(/\n/g, ' | ')}")`);
  s.check(/your turn/.test(await label(black)) && (await shownMoves(black.page)) === 4, 'black is to move again, nothing was sent');
  await s.shot(black, 'premove-cancelled');

  // A takeback drops the premove instead of playing it on the restored position.
  await playMove(black, 'D4', { expectPly: 5 });
  await waitForMoves(white, 5);
  await clickPoint(black.page, board, 'E5');
  s.check((await premoveOf(black)) === 'E5', 'black premoves E5');
  await black.page.getByRole('button', { name: 'Takeback' }).click();
  const tb = white.page.getByRole('alert').filter({ hasText: 'asks to take back their last move.' });
  await tb.waitFor({ timeout: 5000 });
  await tb.getByRole('button', { name: 'Allow' }).click();
  await waitUntil(async () => (await shownMoves(black.page)) === 4, { timeout: 5000, msg: 'the takeback' });
  await sleep(800);
  s.check((await shownMoves(black.page)) === 4 && (await shownMoves(white.page)) === 4, 'after the takeback the premove is not played');
  s.check((await premoveOf(black)) === null && /your turn/.test(await label(black)), 'the takeback cleared the premove; black is to move');

  // With premoves switched off in Settings, clicks during the opponent's turn do nothing.
  const gameUrl = white.page.url();
  await white.page.goto('/settings');
  const toggle = white.page.getByRole('switch', { name: 'Premoves' });
  s.check(await toggle.isChecked(), 'premoves are on by default');
  await toggle.locator('xpath=..').click(); // the visible switch is the input's label
  s.check(await white.page.getByText('✓ Saved').waitFor({ timeout: 5000 }).then(() => true, () => false), 'switching premoves off is saved');
  s.check(!(await toggle.isChecked()), 'the premoves switch turns off');
  await white.page.goto(gameUrl);
  await gameBoard(white.page).waitFor();
  await waitForMoves(white, 4);
  await clickPoint(white.page, gameBoard(white.page), 'C3');
  s.check((await premoveOf(white)) === null && (await ghost(white).count()) === 0, 'with premoves off, no premove is set');
  s.check((await white.page.getByLabel('Type a move').getAttribute('placeholder')) === 'Waiting for your turn', 'with premoves off, the move box waits for the turn');
}

/* ------------------------------------------------------------------ */
/* Runner                                                              */
/* ------------------------------------------------------------------ */

const SCENARIOS = [
  { id: 1, title: 'Seek accepted -> notification, five in a row, rematch', env: { HOUSE_BOTS: 'false' }, run: seekAccepted, timeout: 90_000 },
  { id: 2, title: 'Rated game updates ratings, stats and chart', env: { HOUSE_BOTS: 'false' }, run: ratedGame, timeout: 90_000 },
  { id: 3, title: 'Correspondence via challenge, confirmation, your-turn notices', env: { HOUSE_BOTS: 'false' }, run: correspondence, timeout: 120_000 },
  { id: 4, title: 'Friends: request, accept, presence, unfriend', env: { HOUSE_BOTS: 'false' }, run: friends, timeout: 90_000 },
  { id: 5, title: 'Guest vs computer, then analysis board', env: { HOUSE_BOTS: 'false' }, run: guestVsComputer, timeout: 120_000 },
  { id: 6, title: 'Lobby liveliness (house bots) and watching', env: { HOUSE_BOTS: 'true' }, run: lobbyAndWatch, timeout: 120_000 },
  { id: 7, title: 'Clocks tick, first-move abort', env: { HOUSE_BOTS: 'false' }, run: clocks, timeout: 120_000 },
  { id: 8, title: 'Premoves: set, cancel, played on the reply, dropped when illegal or taken back', env: { HOUSE_BOTS: 'false' }, run: premoves, timeout: 90_000 },
  { id: 10, title: 'Puzzles: daily on home, wrong move, solve, rating, stream', env: { HOUSE_BOTS: 'false' }, run: puzzles, timeout: 90_000 },
  { id: 11, title: 'Puzzle rush: modes, strikes, the clock, the summary and best scores', env: { HOUSE_BOTS: 'false' }, run: puzzleRush, timeout: 90_000 },
];

function withTimeout(promise, ms, what) {
  let timer;
  return Promise.race([
    promise.finally(() => clearTimeout(timer)),
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`${what} timed out after ${ms / 1000} s`)), ms);
    }),
  ]);
}

const wanted = process.argv.slice(2).map(Number).filter(Boolean);
const selected = SCENARIOS.filter((sc) => !wanted.length || wanted.includes(sc.id));
const browser = await launch();
const results = [];
const started = Date.now();

for (const sc of selected) {
  const t0 = Date.now();
  console.log(`\n▶ Scenario ${sc.id}: ${sc.title}`);
  const server = await startServer({ BOT_PACE_SCALE: '0.1', BOT_WORKERS: '1', ...sc.env });
  const s = new Scenario(sc.id, sc.title, server, browser);
  let error = null;
  try {
    await withTimeout(sc.run(s), sc.timeout, `scenario ${sc.id}`);
  } catch (e) {
    error = e;
    s.log(`  ✗ ${e.message.split('\n')[0]}`);
    for (const p of s.people) await s.shot(p, `FAIL-${p.name}`);
  }
  const consoleErrors = s.people.flatMap((p) => p.errors).filter((e) => !s.allowedConsole.some((re) => re.test(e)));
  const serverErrors = server.errorLines();
  for (const p of s.people) await p.context.close().catch(() => undefined);
  await server.stop();
  const ok = !error && s.failures.length === 0 && consoleErrors.length === 0 && serverErrors.length === 0;
  results.push({ sc, ok, error, failures: s.failures, notes: s.notes, consoleErrors, serverErrors, secs: (Date.now() - t0) / 1000 });
  const r = results.at(-1);
  console.log(`${ok ? 'PASS' : 'FAIL'} ${sc.id}. ${sc.title} (${r.secs.toFixed(1)} s)`);
  if (error) console.log(`     error: ${error.message.split('\n')[0]}`);
  for (const f of s.failures) console.log(`     failed: ${f}`);
  for (const e of consoleErrors.slice(0, 10)) console.log(`     console: ${e}`);
  for (const e of serverErrors.slice(0, 10)) console.log(`     server: ${e}`);
  for (const n of s.notes) console.log(`     note: ${n}`);
}
await browser.close();

console.log(`\n${'='.repeat(70)}\nSummary (${((Date.now() - started) / 1000).toFixed(0)} s)`);
for (const r of results) console.log(`${r.ok ? 'PASS' : 'FAIL'} ${r.sc.id}. ${r.sc.title}`);
const failed = results.filter((r) => !r.ok).length;
console.log(`${results.length - failed}/${results.length} scenarios passed`);
process.exit(failed ? 1 : 0);
