# Go in Row v2 — Architecture

Go in Row is a small online board game: Go captures meet five in a row. v2 is a
full rewrite with accounts and ratings, a live lobby (kept lively by house
bots), real-time and correspondence games, friends, notifications, an analysis
board and learning pages. The look follows Lichess: dark warm neutrals, one
green call-to-action, blue links.

```
shared/   @gir/shared — rules engine, notation, time controls, wire contract, AI
server/   Node 22 + Express + Socket.IO + Postgres (PGlite when no DATABASE_URL)
client/   React 18 + Vite + React Router, CSS modules
e2e/      Playwright end-to-end scenarios
docs/     this file, BOTS.md, HOSTING.md (domain, security headers, Railway)
```

## Running

```bash
npm install          # installs all workspaces
npm run dev          # server on :8080 (tsx watch) + client on :5173 (Vite, proxies /api and /socket.io)
npm test             # vitest: shared + server (integration tests use in-memory PGlite)
npm run typecheck    # tsc for all three workspaces
npm run build        # bundles server/dist (esbuild) and client/dist (Vite)
npm start            # production: node server/dist/index.js serves API + socket + client
npm run seed:demo    # local database only: 100 fictional players with a few games each (--remove deletes them); stop the server first
```

Environment (all optional): `DATABASE_URL` (Postgres; otherwise PGlite stored
in `./data/pglite`, or `DATA_DIR=memory`; an `sslmode` in the URL is honoured
the libpq way: `require` = TLS without certificate check, `verify-full` =
checked, `disable` = none), `PORT` (8080), `NODE_ENV`,
`PUBLIC_URL` (the site's address; in production other host names are
redirected to it), `TRUST_PROXY` (proxies in front of the server: default 1
for Railway, 2 behind Cloudflare's proxy), `HOUSE_BOTS=false` to disable house bots, `BOT_WORKERS`
(search worker threads, default 1), `BOT_PACE_SCALE` (multiplies bot
thinking pauses, e.g. `0.1` for fast end-to-end tests). Sign in with Google:
`GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`; with Apple: `APPLE_CLIENT_ID`,
`APPLE_TEAM_ID`, `APPLE_KEY_ID`, `APPLE_PRIVATE_KEY` (docs/HOSTING.md); each
button appears only when its provider is set up.

## Game rules (shared/src/engine.ts)

- 13×13 board, Black first, alternate single stones.
- Captures as in Go (opponent groups without liberties are removed).
- Suicide is illegal **unless** the move completes five in a row.
- Simple ko: a lone stone that just captured exactly one stone and has that
  point as its only liberty may not be recaptured immediately (`position.ko`).
- Five or more in a row in any direction wins. If the side to move has no
  legal move the game is drawn.
- Coordinates: columns A–N skipping I, rows 1–13 from the bottom (`K10`).

The engine is immutable: `play(pos, idx)` → `{ ok, position, captured }`.
Moves travel as coordinate strings; positions are rebuilt with `replay()`.

## Identity, ratings, permissions

- Every visitor gets a user row and a session cookie on `GET /api/session`. Until
  they register they are a **guest** (`guest-1234`, shown as "Anonymous").
  Registering upgrades the guest in place (its games are kept).
- **Sign in with Google or Apple** (`src/auth/oauth/`): OpenID Connect,
  authorization code flow run by the server (state, nonce, PKCE for Google;
  the ID token's signature, issuer, audience, expiry and nonce are checked
  with node:crypto against the provider's published keys). Only the
  provider's user id (`sub`) is kept, in `user_identities`; the provider
  isn't asked for an e-mail address or a name. The first sign-in with a provider account asks for a username
  (`/signup/finish`) and upgrades the guest in place, like a password
  sign-up; later ones sign straight in. Signed-in players connect or
  disconnect providers in Settings; the last way to sign in can't be
  removed. Accounts made this way have no password until they add one. A
  flow in progress lives in
  `oauth_flows`, tied to the browser by the `gir_oauth` cookie
  (HttpOnly, SameSite=Lax, path `/api/auth/oauth`). Tests use a fake
  provider (`src/testing/fakeOAuthProvider.ts`, `configureOAuth`).
- **Confirm it's you** (`sessions.verified_at/verified_by`, `auth/session.ts`):
  only an explicit confirmation marks the session, for
  `RECENT_SIGN_IN_MINUTES` (10): `POST /api/auth/confirm` (password), a
  `confirm` flow with a connected provider, or a `recover` flow ("Forgot
  password?" on the login page, which signs in with a connected provider and
  confirms in one go). Signing in, registering and finishing a sign-up don't,
  so a stolen session cookie alone can't change how the account signs in.
  Connecting or disconnecting a provider needs a confirmation (any kind);
  setting a password without the current one needs one made with a provider
  (one way to reset a forgotten password; the other is the recovery
  e-mail below). A provider
  connected to an existing account can confirm only after `NEW_PROVIDER_HOURS`
  (24), counted at the moment it confirms; the one the account was made with
  (`user_identities.from_signup`) can at once. Password checks on
  `/api/auth/confirm` and `/api/me/password` share `ACCOUNT_PASSWORD_LIMITS`
  (`auth/limits.ts`): 5 wrong per session per 10 min (per session, so a copied
  cookie guessing can't lock the owner out elsewhere) and 30 wrong per address
  and account per 10 min (so a neighbour on the same network can't block
  others); both counted before the slow hash, so a burst can't get more.
- **Sessions** (`rotateSession`): the browser gets a new token, and the old
  one stops working, when a guest becomes an account, on every confirmation,
  and on a password change, disconnecting a provider and
  `POST /api/auth/sign-out-others` (these three also end every other session
  of the user; signing out others needs a confirmation, or a copied cookie
  could keep signing the owner out). A cookie copied before a confirmation
  is the same session, so it never shares that confirmation, and the usual
  "secure my account" steps end it. Rotations run with the account row
  locked and only while the session still exists (a request that started
  before its session ended can't bring it back), with the password change or
  provider removal in the same transaction, and only if the password or
  provider just checked is still the account's. Sockets of ended sessions
  close after the response; the tab reloads its session with the new cookie
  and reconnects (`GET /api/session` with a token replaced in the last 20
  seconds answers 409 instead of making a guest, so another tab's crossing
  request can't sign the browser out; a second rotation from such a tab gets
  409 "try again"). Signing in to another account in a browser also closes
  the old session's sockets. Sign-ins in progress (`oauth_flows`) belong to
  the session that started them, move with its new token, and are dropped on
  sign-in and logout. A login racing a password change, or a Google/Apple
  sign-in racing that provider's disconnection, fails rather than outliving
  it.
- **Recovery e-mail** (`src/auth/email/`, `src/mail/`, migration 007):
  optional, given at sign-up (`RegisterRequest.email`) or in Settings
  (`PUT/DELETE /api/auth/email`, which need "Confirm it's you"). It counts
  once the link mailed to it is clicked (`/verify-email#<token>`); until then
  it is only an `email_tokens` row (`SignInMethods.email.pending`) and the old
  address stays. "Forgot password?" by e-mail
  (`POST /api/auth/password-reset/request`) answers the same whether or not
  an account has the address, and mails each account with it (at most 5) a
  link to `/reset-password#<token>`; the new password ends every session of
  the account and signs that browser in (not a confirmation). Like a
  provider, an address added to an existing account can reset only after
  `NEW_PROVIDER_HOURS` (`users.email_from_signup` exempts one given at
  sign-up), and asking sooner mails a note saying when. Tokens: random, only
  the SHA-256 stored, single use, 24 hours (confirm) or 1 hour (reset); a new
  confirmation link ends the earlier one, and confirming a new address ends
  reset links sent to the old one and mails the old one a notice. Not unique
  per account, so nobody can find out whether an address is in use. Mail
  goes through Resend (`mail/mailer.ts`, docs/HOSTING.md section 8); without
  `RESEND_API_KEY` the feature is off (`AuthProvidersResponse.email`). Tests
  use `testing/fakeMailer.ts`.
- **Known limit:** whoever can use a browser that is signed in to the
  owner's Google or Apple account can confirm with it in one click (the
  providers offer no reliable way to force signing in again), and so reset
  the password, as with any site that signs in with Google or Apple. The
  24-hour rule only delays a provider someone else connected; the owner can
  see it under Sign-in methods and disconnect it.
- Guests may play casual real-time/unlimited games (lobby, open challenge
  links, the computer). Rated games, correspondence, friends, direct challenges
  and notifications history require an account.
- One Glicko-2 rating per player (start 1500, RD 350, vol 0.06). Shown with a
  "?" while RD > 110. Rated games require two registered players (house bots
  count as registered). Bot-vs-bot showcase games are always casual.
- House bots are users with `is_bot = true`; the UI always shows a **BOT** tag.
- **Founders** (`users.is_founder`, `PublicUser.isFounder`): the first two human
  players, superlemma and Kiiree, set by migration `005_founders`. The UI shows
  a gold **OG** tag after their name (`components/ui/FounderBadge.tsx`). There is
  no way to grant it in the app; add ids in a new migration.
- **Avatars.** Every player shows a picture next to their name. Without an
  upload it is generated on the client from the username (`lib/avatar.ts`:
  a mirrored 5×5 pattern of stones on a coloured tile; all guests share a
  grey one), so nothing is stored. Accounts may upload a picture
  (`social/avatars.ts`): the browser crops it to a 256 px square WebP/JPEG;
  the server checks the bytes themselves (PNG, JPEG or WebP by their header,
  ≤ 256 KB, ≤ 1024 px a side), stores them in `avatars` and points
  `users.avatar_id` at them. `PublicUser.avatarUrl` is that picture's URL
  or null. A new upload gets a new id, so picture URLs are cached forever.
- **Board themes** (`BOARD_THEMES` in protocol.ts, styles in
  `components/board/Board.module.css`): Wood, Kaya, Walnut, Sakura, Paper
  (a squared notebook page: crosses and circles in ballpoint ink, a won
  row struck through, never coordinates; the colour icons become ✕/○), Diagram (a printed Go diagram) and
  Midnight. A stored theme that no longer exists reads as the default.
- **Word filter** (`src/lib/wordFilter.ts`, the `obscenity` package's
  English list plus a short Swedish one): chat messages are censored before
  they are stored (each word with a match becomes asterisks), new usernames
  and bios with such a word are refused with a 400. Existing usernames are
  left alone. A few English entries are dropped because they are everyday
  Swedish words ("sex", "slut", "prick"); Swedish patterns are written in the
  folded form the matcher compares (`fita` for "fitta", `rovhal` for
  "rövhål"). Tests make usernames with `testUsername()` (harness), which
  skips names the filter refuses.
- **Chat off** (`preferences.chat`, on by default): a switch in the chat
  box's header and in Settings → Gameplay. Off hides the messages (they are
  kept and come back when it's switched on) and the input; the opponent isn't
  told. Client only: the server still delivers and stores messages.

## Gameplay timing (server/src/games)

- **Real-time** (`{kind:'realtime', initial, increment}` in seconds, Fischer):
  clocks do not run until both players have made their first move. Each side
  has `FIRST_MOVE_SECONDS` (30 s) for its first move (`firstMoveDeadline`;
  correspondence games also set it, equal to `deadline`, until both have moved),
  else the game is **aborted** (unrated, no result). After White's first move
  Black's clock runs. On each move the mover's elapsed time is deducted, then
  the increment added. Server timers flag the side to move at zero → loss on
  time.
- **Correspondence** (`{kind:'correspondence', daysPerMove}`): the side to move
  must play before `deadline` (last move time + days). Missed before both
  players moved → aborted; afterwards → loss on time. Checked by a sweeper
  every minute; survives restarts (state is in the DB).
- **Unlimited**: no clock. Idle for 3 days → side to move loses on time (or
  aborted if fewer than 2 moves).
- **Abort** is allowed until both players have moved. Resign is allowed after.
- **Draw offers** stand until the opponent moves or declines; mutual → draw.
  Each player may make a given offer (draw, takeback) at most twice per
  position and offer a rematch at most three times per game, so
  offer/withdraw loops can't flood the chat with system lines.
- **Takebacks** (opponent must accept) undo the proposer's last move (two plies
  if the opponent already replied). Clocks are not restored.
- **Premoves** (real-time games, `preferences.premoves`, on by default) live
  only in the client (`client/src/features/game/premove.ts`): a point picked
  during the opponent's turn is sent as an ordinary `game:move` the moment
  their move arrives, if it is legal there. The server knows nothing of them;
  its `ply` check refuses one sent on a stale position.
- **Leaving**: in real-time and unlimited games, if a player has no socket
  watching the game for 30 s (blitz) / 60 s (slower) / 2 min (unlimited), the
  opponent may claim victory (`claimVictory`, end reason `abandoned`; aborted
  if < 2 moves). House bots claim on their own, so a computer game the human
  walked away from ends within minutes. An unlimited game that every human
  player left is no longer listed as "in progress" (it still ends by the
  3-day idle rule unless someone comes back and claims it).
- **One live game at a time**: a person plays at most one real-time/unlimited
  game. Seeks, challenges, computer games and rematches all reserve both
  humans (`reserveForLiveGame` in games/seating.ts) between their checks and
  `createGame`, so simultaneous accepts can't seat someone twice. House bots
  may play several games.
- **Rematch**: either player offers after the game; accept creates a new game
  with colors swapped, same time control and rated flag.
- Finished (not aborted) games update `games_played/wins/losses/draws`; rated
  games also update ratings and `rating_history` (house bots' ratings move too,
  like Lichess BOT accounts).
- `createGame` throws `HttpError` (400 for self-play, bad time control,
  correspondence with a guest; 404 for an unknown player) and silently makes
  games casual for guests, bot-vs-bot and house games.
- Test seam: `server/src/games/settings.ts` (`gameSettings` /
  `resetGameSettings`) shortens grace periods and timers in tests.

## Boot and deploys (server/src/server.ts)

Active games live in memory, so exactly one process may run them. Boot order:
migrate → mount routes and sockets → `listen()` (the `/health` check passes)
→ `db.lockInstance()` → restore active games and start the sweeper
(`startGames`) → start the bot runner and lobby keeper (`startBots`).
`lockInstance` takes a Postgres session advisory lock on a dedicated
connection, held until shutdown. On Railway the previous deployment runs
until the new one is healthy, then gets SIGTERM; the new instance waits for
its lock (taking over after 20 s if the old connection lingers) and only then
loads the games, so no move is lost or overwritten. Until then a move in an
old game answers "The server is restarting. Try again in a moment."; new
games can start. PGlite needs no lock.

When nobody is online the server goes quiet: challenge expiry uses one timer
for the earliest pending expiry (not a periodic sweep), the keeper rests, and
the remaining timers only touch memory, so Railway's app sleeping works.

## Server structure and ownership

| Path | Owner | What |
| --- | --- | --- |
| `src/server.ts`, `index.ts`, `config.ts` | foundation | assembly, boot |
| `src/http/*` | foundation | Express app, static client, security headers, canonical host, same-origin checks (docs/HOSTING.md) |
| `src/db/*` | foundation | `db.query/one/tx`, migrations (append-only) |
| `src/lib/*` | foundation | `bus` (typed events), `route()`/`HttpError`/`UserError`, ids, `wordFilter` (rude words in chat, usernames, bios) |
| `src/auth/*` | foundation | sessions, password hashing, `/api/session`, `/api/auth/*`, sign in with Google/Apple (`auth/oauth/`), recovery e-mail (`auth/email/`) |
| `src/mail/*` | foundation | sending e-mail (Resend; off without `RESEND_API_KEY`) |
| `src/users/repo.ts` | foundation | `UserRow`, `toPublicUser`, `toMe`, lookups |
| `src/realtime/io.ts` | foundation | Socket.IO, cookie auth, presence, rooms, `emitToUser`, `safeHandler` |
| `src/testing/harness.ts`, `fakeOAuthProvider.ts`, `fakeMailer.ts` | foundation | `startTestServer()`, `TestClient`, `nextEvent`; a fake OpenID provider; a fake mailer |
| `src/social/**`, `src/notifications/**` | accounts & social | profiles, search, leaderboard, `/api/me/*`, friends, notifications, friend presence |
| `src/games/**` | games | game lifecycle, clocks, ratings, chat, game routes + socket handlers |
| `src/lobby/**`, `src/challenges/**` | lobby & challenges | seeks, lobby snapshots, counts, challenges |
| `src/bots/**`, `shared/src/ai/**` | **bot agent** (in charge of the bot architecture, see docs/BOTS.md) | house bots, brains and where engines run, play-the-computer, search engine, strength levels |
| `src/og/**` | link previews | each page's title, description and Open Graph tags in index.html; board pictures at `/og/*.png` (see "Link previews") |

**Bots are the bot agent's call.** The agent implementing the bot engine owns
the bot architecture, including the bot interfaces in `src/bots/brain.ts` and
the bot types in `shared/src/protocol.ts`, and may change them. The rest of
the app, the frontend included, adjusts to its design. Pending UI work is
listed under "Frontend follow-ups" in docs/BOTS.md. The game rules
(`shared/src/engine.ts`) are not part of this: the project owner decides them.

Modules talk through **exported service functions** (signatures fixed in the
stub files, e.g. `games/service.ts`, `notifications/service.ts`,
`bots/brain.ts`) and the **bus** (`lib/bus.ts`: `game:started`,
`game:updated`, `game:ended`, `presence:changed`, `challenge:changed`).

Conventions:
- REST handlers: `r.get('/x', route(async (req) => value))`. Throw
  `badRequest()/forbidden()/notFound()/conflict()`; errors become
  `{ error }` with the right status. Use `requireUser(req)` /
  `requireAccount(req)` from `auth/session.ts`.
- Socket handlers: `onConnection((socket) => socket.on('x', safeHandler('x', async (p, ack) => …)))`.
  Throw `UserError` for expected failures; always answer acks.
- DB: SQL with `$1` params; JSONB params as `JSON.stringify(v)`; cast counts
  `::int`; inside `db.tx(async (q) => …)` use `q`, never the global `db`.
- Time: store `TIMESTAMPTZ`, send ISO strings; clocks use epoch ms.
- Never trust client input: validate with `normalizeTimeControl`, `fromCoord`, etc.

## REST API

All bodies JSON. Errors: `{ error: string }` with 4xx/5xx.

| Method & path | Body → Response | Owner |
| --- | --- | --- |
| `GET /api/session` | → `SessionResponse` (creates guest + cookie if needed; 409 for a token replaced in the last 20 seconds: retry; 429 after 300 new guests per IP per hour) | foundation |
| `POST /api/auth/register` | `RegisterRequest` → `SessionResponse` (409 name taken, also when two register it at once; 429 after 30 sign-ups per IP per hour; with `email`, a confirmation link goes there in the background) | foundation |
| `POST /api/auth/login` | `LoginRequest` → `SessionResponse` (401 wrong; 429 after 10 wrong per IP per 10 min; doesn't count as confirming it's you) | foundation |
| `POST /api/auth/logout` | → `{ok}` (also closes the session's sockets and drops its sign-ins in progress, a sign-up waiting for its username included) | foundation |
| `POST /api/auth/sign-out-others` | → `SignOutOthersResponse` (account; 403 without a recent confirmation; 429 after 10 per account per 10 min; ends every other session of the user and closes their sockets; a new token here) | foundation |
| `GET /api/auth/providers` | → `AuthProvidersResponse` (the providers set up on this server, and whether it can send e-mail) | foundation |
| `POST /api/auth/oauth/:provider/start` | `OAuthStartRequest` → `OAuthStartResponse` (`{url}` of the provider's sign-in page; `link` and `confirm` need an account; `link`: 409 already linked, 403 without a recent confirmation; `confirm`: 409 provider not connected or connected less than 24 hours ago; `recover` lands on `/login?oauth=not-connected` when the provider account belongs to no account; 429 after 60 starts per IP per 10 min) | foundation |
| `GET /api/auth/oauth/:provider/callback` | the provider's redirect → `303` to `next`, `/signup/finish?next=…`, or `/login?oauth=<OAuthOutcome>&provider=…` (`/settings?…` for `link` and `confirm`; a wrong `state` changes nothing) | foundation |
| `GET /api/auth/oauth/pending` | → `OAuthPendingResponse` (a first sign-in waiting for its username, for the session that started it; 404 none) | foundation |
| `POST /api/auth/oauth/complete` | `OAuthCompleteRequest` → `SessionResponse` (creates the account, upgrading the guest and rotating its session; 409 name taken or provider account already has one; 410 expired; counts as a sign-up for the IP limit) | foundation |
| `GET /api/auth/identities` | → `SignInMethods` (account) | foundation |
| `DELETE /api/auth/identities/:provider` | → `SignInMethods` (account; 403 without a recent confirmation; 409 when it is the last way to sign in; a new session token here, every other session signed out and disconnected) | foundation |
| `PUT /api/auth/email` | `SetEmailRequest` → `SignInMethods` (account; 403 without a recent confirmation; mails a link to confirm the address; 404 when the server can't send e-mail; 429 after 5 an hour; 503 the mail couldn't be sent) | foundation |
| `DELETE /api/auth/email` | → `SignInMethods` (account; 403 without a recent confirmation; the old address is told) | foundation |
| `POST /api/auth/email/verify` | `VerifyEmailRequest` → `VerifyEmailResponse` (signed in or not; 410 expired, used or not the newest link) | foundation |
| `POST /api/auth/password-reset/request` | `PasswordResetRequest` → `{ok}` (always, whether or not an account has the address; 429 after 10 per IP per hour) | foundation |
| `POST /api/auth/password-reset/check` | `{token}` → `PasswordResetCheckResponse` (410 expired or used) | foundation |
| `POST /api/auth/password-reset` | `ResetPasswordRequest` → `SessionResponse` (every session of the account ends; this browser is signed in; 410 expired, used, or the address changed since) | foundation |
| `POST /api/auth/confirm` | `ConfirmPasswordRequest` → `SignInMethods` (account; confirms it's you and gives the browser a new session token; 400 wrong or no password; 409 the password changed meanwhile; 429 past `ACCOUNT_PASSWORD_LIMITS`, shared with `/api/me/password`) | foundation |
| `PATCH /api/me/preferences` | `PreferencesPatch` → `SessionResponse` (guests too) | social |
| `PATCH /api/me/profile` | `ProfilePatch` → `UserProfile` (account) | social |
| `PUT /api/me/avatar` | the picture's bytes (`Content-Type` image/png, image/jpeg or image/webp) → `SessionResponse` (account; 400 not such an image or over 1024 px, 413 over 256 KB, 429 after 20 changes an hour) | social |
| `DELETE /api/me/avatar` | → `SessionResponse` (account; back to the generated avatar) | social |
| `GET /api/avatars/:id` | → the picture (immutable; 404 once replaced or removed) | social |
| `POST /api/me/password` | `ChangePasswordRequest` → `{ok}` (account; without `currentPassword` only after a recent confirmation with a connected provider, else 403; 429 shares the wrong-password limit with `/api/auth/confirm`; a new session token here, every other session signed out and disconnected) | social |
| `GET /api/users?search=al` | → `PublicUser[]` (≤10, registered users + bots, prefix match) | social |
| `GET /api/users/:username` | → `UserProfile` | social |
| `GET /api/leaderboard` | → `LeaderboardEntry[]` (members with ≥2 finished games, plus house bots; casual-only members come last with `rank: null`) | social |
| `GET /api/friends` | → `FriendsResponse` (account) | social |
| `POST /api/friends/requests` | `{username}` → `{ok}` (auto-accepts if they already asked you) | social |
| `POST /api/friends/requests/:userId/accept` · `/decline` | → `{ok}` | social |
| `DELETE /api/friends/requests/:userId` | cancel my request → `{ok}` | social |
| `DELETE /api/friends/:userId` | unfriend → `{ok}` | social |
| `GET /api/notifications` | → `NotificationsResponse` (latest 30) | social |
| `POST /api/notifications/read` | `{ids?: string[]}` (omit = all) → `{ok}` | social |
| `GET /api/games/:id` | → `GameView` | games |
| `GET /api/games/:id/record` | → `text/plain` game record (`formatRecord`) as a download | games |
| `GET /api/me/games` | → `MyGamesResponse` (my active games) | games |
| `GET /api/users/:username/games?page=0&filter=all\|rated\|wins\|losses\|draws` | → `Paged<GameSummary>` (finished/aborted, newest first, 20/page) | games |
| `GET /api/lobby` | → `LobbySnapshot` | lobby |
| `POST /api/challenges` | `CreateChallengeRequest` → `Challenge` | lobby |
| `GET /api/challenges` | → `ChallengesResponse` (pending, mine) | lobby |
| `GET /api/challenges/:id` | → `Challenge` | lobby |
| `POST /api/challenges/:id/accept` | → `{gameId}` | lobby |
| `POST /api/challenges/:id/decline` · `/cancel` | → `{ok}` | lobby |
| `GET /api/bots` | → `BotInfo[]` | lobby & bots |
| `POST /api/bots/:username/play` | `PlayComputerRequest` → `{gameId}` | lobby & bots |

## Link previews (server/src/og)

When a link to the site is shared, chat apps and social sites read the page's
`<head>`. The server puts each page's own tags into index.html, between the
`<!-- page-meta -->` comments (client/index.html holds the site defaults,
also what the Vite dev server shows): the tab title the app would set, a
description, Open Graph tags (`og:title`, `og:image` 1200 × 630, …) and an X
large card. Pages: `/game/:id` and `/analysis/:gameId` (players, time
control, "Live now · move 23" or the result; the current or final position),
`/analysis?moves=…` (the shared position, read strictly: anything but a valid
link gets the defaults), `/challenge/:id` (open links only: a direct challenge
is private, as in the API), `/@/:username` (rating, games played); everything
else, unknown ids and lookups slower than 1.5 s get the defaults. Everything
injected is escaped. Addresses are absolute: `PUBLIC_URL`, or the request's
host when it is unset.

The pictures are drawn by the server itself, no native dependencies: a small
anti-aliased rasterizer (`raster.ts`) paints the Wood board as Board.tsx does
(`board.ts`) and `png.ts` encodes it with node:zlib. The empty board and one
sprite per stone colour are drawn once; a picture is then a copy plus a stamp
per stone (about 10–25 ms with encoding). `GET /og/game/:id/:ply.png` (the
page links the current ply, so a preview shared later shows a later
position; 60 s cache while the game is on, 30 days once over),
`/og/analysis.png?moves=…` (30 days), `/og/board.png` and `/og/default.png`
(a day). Rendered pictures are kept in an LRU (300 pictures, 24 MB) keyed by
the position; fresh renders are limited to 60 per address and 300 in total
per minute (429). Responses carry `Server-Timing: render;dur=…` when drawn.

## Socket.IO

Typed in `shared/src/protocol.ts` (`ClientToServerEvents`, `ServerToClientEvents`).
Rooms: `user:<id>` (all sockets of a user), `session:<id>` (all sockets of one
session; closed with `disconnectSessions` on sign-out and password change,
since a socket authenticates only once, at connect), `game:<id>`, `lobby`.
A socket closed that way gets the disconnect reason `io server disconnect`
and does not reconnect by itself: the client refreshes its session and
reconnects.

| Event | Direction | Owner |
| --- | --- | --- |
| `lobby:subscribe` / `lobby:unsubscribe` → `lobby:snapshot` | C→S / S→C | lobby |
| `seek:create` / `seek:cancel` / `seek:accept` | C→S (ack) | lobby |
| `counts` | S→C broadcast (`online` = humans with a socket + the house bots while they fill the lobby, otherwise only bots in a game; `games` = the real-time/unlimited games the "in progress" lists show) | lobby |
| `game:watch` (ack `{game, chat}`) / `game:unwatch` | C→S | games |
| `game:move` (`ply` = moves already played) / `game:action` / `game:chat` | C→S (ack) | games |
| `game:state` | S→C to `game:<id>` | games |
| `game:chat` | S→C to both players' `user:<id>` rooms (spectators don't see player chat; system lines have `user: null`; rude words already censored) | games |
| `user:gameStart` | S→C to both players when any game is created | games |
| `user:notification` | S→C | social (via `notify()`) |
| `user:challenge` | S→C to recipient and sender | lobby |
| `friends:presence` | S→C to friends | social |

## Lobby & house bots

- Real-time/unlimited seeks live in memory and disappear when their owner goes
  offline or starts a live game; correspondence seeks are stored in the DB.
- Accepting a seek creates the game; both players get `user:gameStart` and the
  client jumps to the game with a sound, a desktop notification and a blinking
  tab title (people wait in the lobby in another tab).
- House bots (8 personalities, levels 1–8) keep the lobby alive: 2–4 bot seeks
  with varied time controls that churn every few minutes, 1–2 correspondence
  seeks, and 2 bot-vs-bot showcase games to watch. If a human's seek allows
  bots and nobody takes it within ~30–60 s, a bot of similar rating accepts it.
  Bots play with human-like pacing, answer offers and say "Good game".
- `BotInfo.busy` means the bot is in a live (real-time/unlimited) game;
  correspondence games don't count. Guests can challenge house bots (casual
  only). At most 10 correspondence games against house bots per person.
  Challenges carry `expiresAt`.
- "N players online" counts humans with a socket plus the 8 house bots when
  they fill the lobby (`HOUSE_BOTS` on); with house bots off a bot counts only
  while it plays. "N games in play" counts the games the lobby and /watch can
  list (real-time/unlimited, not abandoned); correspondence games don't count.
- The keeper rests once no human has been online for 15 minutes (no seek
  churn, no new showcase games) and wakes on the next connection.
- Tests that need bots call `configureBots({ runner, keeper })` from
  `server/src/bots` before `startTestServer()`.
- See docs/BOTS.md for plugging in a different engine.

## Client structure and ownership

```
client/src/
  main.tsx, App.tsx                 routes (foundation)
  styles/tokens.css, global.css     design tokens + shared classes (foundation)
  lib/api.ts                        api.get/post/patch/del, ApiError, errorMessage
  lib/socket.ts                     socket, emitAck, useSocketEvent, useOnConnect, serverNow
  lib/sound.ts                      playSound('move'|'capture'|'start'|'end'|'win'|'lose'|'notify'|'lowTime'|'error'|'challenge')
  lib/soundSynth.ts                 the other sounds, synthesised sample by sample (and stones until the recording loads)
  assets/stones.wav                 8 recorded takes of a stone being placed, played by lib/sound.ts
  lib/notify.ts                     desktop notifications, flashTitle (follows title changes made by the page)
  lib/format.ts                     time-control labels, timeAgo, resultSentence
  lib/title.ts                      usePageTitle()/pageTitle(): tab titles "Rules · Go in Row"
  state/session.tsx                 useSession(), usePreferences()
  components/board/Board.tsx        the SVG goban (+ MiniBoard)
  components/ui/                    Modal, Toast (useToast), UserLink
  components/layout/                Layout, TopBar
  pages/ + features/<area>/         feature code, see below
```

| Area | Owner | Files |
| --- | --- | --- |
| Home/lobby, watch, challenges, notifications UI | home & lobby UI | `pages/Home.tsx`, `pages/Watch.tsx`, `pages/Challenge.tsx`, `features/lobby/**`, `features/notifications/**` |
| Game page | game UI | `pages/Game.tsx`, `features/game/**` |
| Analysis board & learning pages | analysis & learn UI | `pages/Analysis.tsx`, `pages/learn/**`, `features/analysis/**`, `features/learn/**` |
| Sign in/up (also with Google/Apple), recovery e-mail and password reset, profile, friends, leaderboard, settings | accounts UI | `pages/{Login,Signup,SignupFinish,VerifyEmail,ResetPassword,Profile,Friends,Leaderboard,Settings}.tsx`, `features/account/**` |

Bot-related UI (the play-with-the-computer dialog, bot rows in the lobby, bot
profiles, the analysis board's engine) follows the bot contract that the bot
agent defines in docs/BOTS.md, and adapts when it changes.

**Game review** (`features/analysis/review*.ts`, `useReview.ts`,
`ReviewPanel.tsx`): the Review button after a game, or
`/analysis/<gameId>?review=1`, runs the engine's public `analyze()` over every
position in a second worker (`review.worker.ts`), so it never competes with
the live engine panel. Each position gets two searches, depth 7 and depth 6
(`multiPv: 1`, capped at 1.5 s and 0.7 s). Scores swing with the side to move
at the leaves, so a move is judged by comparing the deep score before it with
the shallow score after it (the same horizon). The rules for marks (missed
win, allowed five, ??, ?, ?!) are in `review.ts`. Finished reviews are kept in
localStorage (last 20 games).

**Puzzles** (`pages/Puzzles.tsx`, `features/puzzles/**`; the set is made by
`tools/puzzles`, `npm run puzzles:generate`): `/puzzles` serves puzzles around
the player's puzzle rating, `/puzzles/daily` the same puzzle for everyone each
UTC day, `/puzzles/:id` one puzzle. `/puzzles/rush` is **puzzle rush**, after
chess.com's (`rush.ts`, `Rush.tsx`): 3 minutes, 5 minutes or Survival (no
clock); a run draws a few puzzles from each of ten difficulty bands in turn,
so it starts easy and gets harder; a wrong move is a strike and moves on to
the next puzzle, and the third strike ends the run. Everything is kept in the
browser (localStorage: `progress.ts` for the rating and history,
`rushRecords.ts` for each rush mode's best score, today's best and number of
runs); nothing goes to the server, and a rush doesn't change the puzzle
rating.

Cross-area entry points are URLs, not imports:
`/?create=1` (create-game dialog), `/?computer=1` or `/?computer=<botname>`,
`/?challenge=<username>` (challenge a player), `/?friend=1` (play with a friend
via link), `/analysis/<gameId>` (`?review=1` starts the game review), `/analysis?moves=G7,H8,…`, `/game/<id>`,
`/@/<username>`, `/challenge/<id>`, `/puzzles`, `/puzzles/daily`, `/puzzles/rush`, `/puzzles/<id>`.

Styling: component CSS modules + the global classes in `global.css`
(`.page`, `.box`, `.box-pad`, `.btn btn-primary|btn-ghost|btn-danger|btn-sm`,
`.form-control`, `.segmented`, `.switch`, `.table`, `.tabs`, `.badge`,
`.stone-icon black|white|random`, `.dot dot-online`, `.spinner`, `.alert`).
Colors only via CSS variables from `tokens.css`.
