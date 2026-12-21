# Go in Row

**Go captures meet five in a row.** A free online board game on a 13×13
board: place stones, capture your opponent's groups the way you would in Go,
and be the first to line up **five in a row**.

Version 2 is a complete rewrite: accounts and ratings, a live lobby,
real-time and multi-day correspondence games, friends and challenges,
notifications, an analysis board with a built-in engine, and interactive
lessons — with a Lichess-style look.

## Features

- **Lobby** — a small list of open games (seeks) to join, a quick way to
  create your own, and games in progress to watch. House bots keep it lively
  when few people are online; they are always marked **BOT**.
- **Real-time games** with Fischer clocks (3+2 up to 30+20, custom),
  **correspondence** games with 1–14 days per move, and **unlimited** games.
- **Notifications** — sound, desktop notification and a blinking tab title
  the moment someone accepts your game; a notification bell for challenges,
  friend requests and "your turn" in correspondence games.
- **Accounts & ratings** — sign up in seconds (your guest games are kept),
  Glicko-2 rating with history chart, profile with game history.
- **Friends & challenges** — add friends, see who's online, challenge them
  directly or share an open challenge link.
- **Play the computer** — eight bots from beginner to strong; the engine is
  pluggable (see [docs/BOTS.md](docs/BOTS.md)). The bot agent is in charge of
  the bot architecture; the rest of the app, frontend included, adjusts to it.
- **In-game** — move list with history browsing, draw offers, takebacks,
  abort, resign, rematch, claim victory if the opponent leaves, chat, move
  confirmation for correspondence, premoves in real-time games, keyboard move
  entry, game record export.
- **Analysis board** — variations, threat overlay (winning points, stones in
  atari), local engine evaluation in a Web Worker, import/export, shareable
  links.
- **Game review** — after a game the engine checks every move, marks missed
  wins, allowed fives and blunders, and shows a graph of the game.
- **Learn** — complete illustrated rules, an interactive tutorial, FAQ.

## Rules in short

- Black moves first; players alternate placing one stone.
- A group with no liberties is captured and removed.
- Suicide is illegal — **unless** that move completes five in a row.
- Ko: you can't immediately recapture a single stone that just captured one.
- Five or more stones in a row (horizontal, vertical or diagonal) wins.
- If the player to move has no legal move, the game is a draw.

Full rules with diagrams are on the site under **Learn → Rules**.

## Tech stack

| Part | Technology |
| --- | --- |
| Shared | TypeScript rules engine, wire contract, AI (`shared/`) |
| Server | Node 22, Express, Socket.IO, Postgres (or embedded PGlite) |
| Client | React 18, Vite, React Router, CSS modules |
| Tests | Vitest (unit + integration with in-memory Postgres), Playwright E2E |
| Hosting | Railway (Railpack) |

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the design, API and
socket contract.

## Development

Requires Node 22.

```bash
npm install
npm run dev        # API + sockets on :8080, client on http://localhost:5173
```

No database setup is needed for development: without `DATABASE_URL` the
server uses PGlite (Postgres compiled to WebAssembly) stored in `./data`.

```bash
npm test           # unit + integration tests
npm run typecheck  # TypeScript, all workspaces
npm run build      # production bundles (server/dist, client/dist)
npm start          # serve everything from one Node process on $PORT
npm run e2e        # build first; Playwright end-to-end scenarios
```

## Deploying on Railway

The repo deploys as a single service (`railway.json`, built by Railpack on
Node 22 from `engines` in package.json): `npm run build`, then `npm start`,
health check on `/health`. During a deploy the new instance answers the
health check at once but loads the active games only after the previous
instance has stopped (a Postgres advisory lock), so the two never play the
same games.

1. Add a **PostgreSQL** database to the project.
2. On the game service set `DATABASE_URL` to `${{Postgres.DATABASE_URL}}`.
3. Optional: `PUBLIC_URL` (the site's one address: used in exported game
   records, and in production other host names redirect to it),
   `TRUST_PROXY` (proxies in front of the server, default 1; 2 behind
   Cloudflare's proxy), `HOUSE_BOTS=false` to switch off lobby bots,
   `BOT_WORKERS` (engine threads, default 1).
4. Optional: sign in with Google (`GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`)
   and with Apple (`APPLE_CLIENT_ID`, `APPLE_TEAM_ID`, `APPLE_KEY_ID`,
   `APPLE_PRIVATE_KEY`). Each button appears once its variables are set.

For a custom domain, security headers, setting up Google and Apple
sign-in and the recommended Railway settings (backups, region), see
[docs/HOSTING.md](docs/HOSTING.md).

Migrations run automatically at startup. Without `DATABASE_URL` the server
still starts, using an embedded database on the container disk, which is lost
on every redeploy — fine for a preview, not for production.

## Project layout

```
shared/   rules engine, notation, time controls, protocol types, AI
server/   API, sockets, games, lobby, bots, accounts, social
client/   React app (pages/, features/, components/, lib/)
e2e/      Playwright scenarios
docs/     architecture, bot and hosting docs
```

## License

[MIT](LICENSE) © hjulaxel
