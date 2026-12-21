/**
 * Schema migrations, applied in order at startup. Never edit an applied
 * migration — append a new one.
 *
 * Conventions: TEXT ids (see lib/ids.ts), TIMESTAMPTZ times, JSONB for
 * structured columns (always pass JSON.stringify(value) as the parameter),
 * INT counters. Cast COUNT(*) to ::int.
 */
export const migrations: { id: string; sql: string }[] = [
  {
    id: '001_init',
    sql: `
CREATE TABLE users (
  id              TEXT PRIMARY KEY,
  username        TEXT NOT NULL,
  username_lower  TEXT NOT NULL UNIQUE,
  password_hash   TEXT,
  is_guest        BOOLEAN NOT NULL DEFAULT FALSE,
  is_bot          BOOLEAN NOT NULL DEFAULT FALSE,
  rating          DOUBLE PRECISION NOT NULL DEFAULT 1500,
  rating_rd       DOUBLE PRECISION NOT NULL DEFAULT 350,
  rating_vol      DOUBLE PRECISION NOT NULL DEFAULT 0.06,
  games_played    INT NOT NULL DEFAULT 0,
  wins            INT NOT NULL DEFAULT 0,
  losses          INT NOT NULL DEFAULT 0,
  draws           INT NOT NULL DEFAULT 0,
  bio             TEXT NOT NULL DEFAULT '',
  preferences     JSONB NOT NULL DEFAULT '{}'::jsonb,
  bot_level       INT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX users_rating_idx ON users (rating DESC) WHERE NOT is_guest;

CREATE TABLE sessions (
  id            TEXT PRIMARY KEY,           -- sha256(token), hex
  user_id       TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_used_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at    TIMESTAMPTZ NOT NULL
);
CREATE INDEX sessions_user_idx ON sessions (user_id);

CREATE TABLE games (
  id                 TEXT PRIMARY KEY,
  status             TEXT NOT NULL,            -- active | finished | aborted
  rated              BOOLEAN NOT NULL,
  source             TEXT NOT NULL,            -- lobby | challenge | computer | rematch | house
  tc_kind            TEXT NOT NULL,            -- realtime | correspondence | unlimited
  tc_initial         INT,                      -- seconds (realtime)
  tc_increment       INT,                      -- seconds (realtime)
  tc_days            INT,                      -- days per move (correspondence)
  black_id           TEXT NOT NULL REFERENCES users(id),
  white_id           TEXT NOT NULL REFERENCES users(id),
  black_rating       INT NOT NULL,
  white_rating       INT NOT NULL,
  black_rating_diff  INT,
  white_rating_diff  INT,
  moves              JSONB NOT NULL DEFAULT '[]'::jsonb,   -- ["G7","H8",...]
  move_times         JSONB NOT NULL DEFAULT '[]'::jsonb,   -- ms per move
  clock_black_ms     INT,
  clock_white_ms     INT,
  move_deadline      TIMESTAMPTZ,              -- correspondence
  winner             TEXT,                     -- black | white | NULL
  end_reason         TEXT,
  draw_offer         TEXT,
  takeback_offer     TEXT,
  rematch_offer      TEXT,
  rematch_of         TEXT,
  rematch_id         TEXT,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_move_at       TIMESTAMPTZ,
  ended_at           TIMESTAMPTZ
);
CREATE INDEX games_black_idx ON games (black_id, created_at DESC);
CREATE INDEX games_white_idx ON games (white_id, created_at DESC);
CREATE INDEX games_active_idx ON games (status) WHERE status = 'active';

CREATE TABLE game_chat (
  id          TEXT PRIMARY KEY,
  game_id     TEXT NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  user_id     TEXT REFERENCES users(id) ON DELETE SET NULL,
  body        TEXT NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX game_chat_game_idx ON game_chat (game_id, created_at);

CREATE TABLE rating_history (
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  game_id     TEXT REFERENCES games(id) ON DELETE SET NULL,
  rating      INT NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX rating_history_user_idx ON rating_history (user_id, created_at);

CREATE TABLE friendships (
  requester_id  TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  addressee_id  TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status        TEXT NOT NULL,              -- pending | accepted
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  accepted_at   TIMESTAMPTZ,
  PRIMARY KEY (requester_id, addressee_id)
);
CREATE INDEX friendships_addressee_idx ON friendships (addressee_id);

CREATE TABLE challenges (
  id            TEXT PRIMARY KEY,
  from_id       TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  to_id         TEXT REFERENCES users(id) ON DELETE CASCADE,   -- NULL = open link
  tc_kind       TEXT NOT NULL,
  tc_initial    INT,
  tc_increment  INT,
  tc_days       INT,
  rated         BOOLEAN NOT NULL,
  color         TEXT NOT NULL,              -- random | black | white
  status        TEXT NOT NULL,              -- pending | accepted | declined | canceled | expired
  game_id       TEXT REFERENCES games(id) ON DELETE SET NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at    TIMESTAMPTZ NOT NULL
);
CREATE INDEX challenges_to_idx ON challenges (to_id, status);
CREATE INDEX challenges_from_idx ON challenges (from_id, status);

CREATE TABLE correspondence_seeks (
  id          TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  tc_days     INT NOT NULL,
  rated       BOOLEAN NOT NULL,
  color       TEXT NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE notifications (
  id            TEXT PRIMARY KEY,
  user_id       TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind          TEXT NOT NULL,
  actor_id      TEXT REFERENCES users(id) ON DELETE SET NULL,
  game_id       TEXT,
  challenge_id  TEXT,
  body          TEXT NOT NULL,
  read          BOOLEAN NOT NULL DEFAULT FALSE,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX notifications_user_idx ON notifications (user_id, created_at DESC);
`,
  },
  {
    id: '002_seek_allow_bots',
    sql: `ALTER TABLE correspondence_seeks ADD COLUMN allow_bots BOOLEAN NOT NULL DEFAULT FALSE;`,
  },
  {
    // Sign in with Google / Apple (auth/oauth). Only the provider's stable
    // user id is kept: no e-mail address, no name.
    id: '003_oauth',
    sql: `
CREATE TABLE user_identities (
  provider      TEXT NOT NULL,              -- google | apple
  subject       TEXT NOT NULL,              -- the provider's user id ("sub" in its ID token)
  user_id       TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_used_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (provider, subject)
);
CREATE UNIQUE INDEX user_identities_user_idx ON user_identities (user_id, provider);

-- A sign-in in progress, tied to one browser by the gir_oauth cookie.
CREATE TABLE oauth_flows (
  id            TEXT PRIMARY KEY,           -- sha256(cookie token), hex
  provider      TEXT NOT NULL,
  intent        TEXT NOT NULL,              -- login | link | signup (answered; username still to choose)
  user_id       TEXT REFERENCES users(id) ON DELETE CASCADE,   -- link: the account that asked
  state         TEXT NOT NULL DEFAULT '',
  nonce         TEXT NOT NULL DEFAULT '',
  verifier      TEXT NOT NULL DEFAULT '',   -- PKCE code verifier
  redirect_uri  TEXT NOT NULL DEFAULT '',
  next_path     TEXT NOT NULL DEFAULT '/',
  subject       TEXT,                       -- signup: the provider's verified user id
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at    TIMESTAMPTZ NOT NULL
);
CREATE INDEX oauth_flows_expires_idx ON oauth_flows (expires_at);
`,
  },
  {
    // Profile pictures. users.avatar_id names the current picture; a new
    // upload gets a new id, so its URL can be cached forever.
    id: '004_avatars',
    sql: `
ALTER TABLE users ADD COLUMN avatar_id TEXT;
CREATE TABLE avatars (
  id          TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  mime        TEXT NOT NULL,              -- image/png | image/jpeg | image/webp
  data        BYTEA NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX avatars_user_idx ON avatars (user_id);
`,
  },
  {
    // Founder badge ("OG" after the name) for the first two human players,
    // superlemma and Kiiree, picked by id so a rename keeps it.
    id: '005_founders',
    sql: `
ALTER TABLE users ADD COLUMN is_founder BOOLEAN NOT NULL DEFAULT FALSE;
UPDATE users SET is_founder = TRUE WHERE id IN ('zFjNX7m0bq', 'ewWXcytqyA') AND NOT is_guest AND NOT is_bot;
`,
  },
  {
    // "Confirm it's you" (auth/session.ts: rotateSession confirmedWith): when and how a session
    // last proved it's the account's owner; changing sign-in methods needs that
    // to be recent. A provider connected to an existing account can confirm only
    // after a day; the one an account was made with at once (from_signup).
    // A first sign-in waiting for its username belongs to the session that ran it.
    id: '006_session_verified',
    sql: `
ALTER TABLE sessions ADD COLUMN verified_at TIMESTAMPTZ;
-- password | google | apple
ALTER TABLE sessions ADD COLUMN verified_by TEXT;
ALTER TABLE user_identities ADD COLUMN from_signup BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE oauth_flows ADD COLUMN session_id TEXT;
CREATE INDEX oauth_flows_session_idx ON oauth_flows (session_id);
-- Accounts made with Google/Apple before this have no password: their oldest identity is the one they were made with.
UPDATE user_identities i SET from_signup = TRUE
WHERE (SELECT u.password_hash FROM users u WHERE u.id = i.user_id) IS NULL
  AND NOT EXISTS (
    SELECT 1 FROM user_identities j
    WHERE j.user_id = i.user_id AND (j.created_at, j.provider) < (i.created_at, i.provider));
`,
  },
  {
    // Optional recovery e-mail (auth/email): the address counts once the link
    // sent to it was clicked; until then it lives only in its email_tokens row.
    // Not unique: someone may give one address to several accounts, and
    // nobody can find out whether an address is in use. Like a provider, an
    // address added to an existing account can reset the password only after
    // a day; one given at sign-up at once (email_from_signup).
    id: '007_recovery_email',
    sql: `
-- As typed, and lower-cased for lookups.
ALTER TABLE users ADD COLUMN email TEXT;
ALTER TABLE users ADD COLUMN email_lower TEXT;
ALTER TABLE users ADD COLUMN email_confirmed_at TIMESTAMPTZ;
ALTER TABLE users ADD COLUMN email_from_signup BOOLEAN NOT NULL DEFAULT FALSE;
CREATE INDEX users_email_lower_idx ON users (email_lower) WHERE email_lower IS NOT NULL;

-- The links in e-mails: confirm an address, or reset the password. Single use.
CREATE TABLE email_tokens (
  id           TEXT PRIMARY KEY,                      -- sha256(token), hex
  user_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind         TEXT NOT NULL,                         -- verify | reset
  email        TEXT NOT NULL,                         -- verify: the address to confirm; reset: where it was sent
  from_signup  BOOLEAN NOT NULL DEFAULT FALSE,        -- verify: given when the account was made
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at   TIMESTAMPTZ NOT NULL
);
CREATE INDEX email_tokens_user_idx ON email_tokens (user_id, kind);
CREATE INDEX email_tokens_expires_idx ON email_tokens (expires_at);
`,
  },
];
