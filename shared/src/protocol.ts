/**
 * The client ⇄ server contract: REST payloads and Socket.IO events.
 *
 * Everything that crosses the wire is typed here. Server and client both
 * import these types, so a mismatch is a compile error. See
 * docs/ARCHITECTURE.md for the list of REST endpoints and which type each
 * one takes and returns.
 */
import type { Color } from './engine';
import type { TimeControl } from './timeControl';

/* ------------------------------------------------------------------ */
/* Users & session                                                     */
/* ------------------------------------------------------------------ */

export interface PublicUser {
  id: string;
  username: string;
  /** Rounded Glicko-2 rating. */
  rating: number;
  /** Rating deviation is still high: show as "1500?". */
  provisional: boolean;
  /** House bot / computer player. Always shown with a BOT tag. */
  isBot: boolean;
  /** Anonymous visitor (auto-created). Can play casual games only. */
  isGuest: boolean;
  /** One of the first players. Shown with a gold OG badge after the name. */
  isFounder: boolean;
  /**
   * The player's uploaded profile picture (a same-origin URL), or null: then
   * the client draws the avatar generated from the username (avatar.ts).
   */
  avatarUrl: string | null;
}

/** Profile pictures: PUT /api/me/avatar takes a PNG, JPEG or WebP of at most this many bytes… */
export const AVATAR_MAX_BYTES = 256 * 1024;
/** …at most this many pixels wide and high (the client uploads AVATAR_UPLOAD_SIZE square). */
export const AVATAR_MAX_DIMENSION = 1024;
export const AVATAR_UPLOAD_SIZE = 256;

/** Board looks, in the order the Settings page shows them. The legacy ones copy the earlier versions of the game. */
export const BOARD_THEMES = [
  'wood', 'kaya', 'walnut', 'sakura', 'paper', 'diagram', 'midnight', 'legacy2020', 'legacy2021', 'legacy2023',
  'legacy2026',
] as const;
export type BoardTheme = (typeof BOARD_THEMES)[number];
export const isBoardTheme = (v: unknown): v is BoardTheme => typeof v === 'string' && (BOARD_THEMES as readonly string[]).includes(v);
export type ConfirmMoves = 'never' | 'correspondence' | 'always';

export interface Preferences {
  sound: boolean;
  boardTheme: BoardTheme;
  coordinates: boolean;
  /** Ask for a second click to confirm a move (avoids misclicks). */
  confirmMoves: ConfirmMoves;
  /** Desktop notifications when a game starts / it's your turn while the tab is hidden. */
  browserNotifications: boolean;
  /** Highlight the last-played stone with a ring. */
  highlightLastMove: boolean;
  /** Real-time games: pick your next move while the opponent is to move; it is played as soon as they move. */
  premoves: boolean;
  /** Show the players' chat in your games. Off hides every message (they're kept) and the input. */
  chat: boolean;
}

export const DEFAULT_PREFERENCES: Preferences = {
  sound: true,
  boardTheme: 'wood',
  coordinates: true,
  confirmMoves: 'correspondence',
  browserNotifications: true,
  highlightLastMove: true,
  premoves: true,
  chat: true,
};

/** The signed-in (or guest) user, as seen by themselves. */
export interface Me extends PublicUser {
  preferences: Preferences;
  createdAt: string;
}

/** GET /api/session, POST /api/auth/login, POST /api/auth/register */
export interface SessionResponse {
  user: Me;
}

/** POST /api/auth/register — upgrades the current guest in place (keeps its games). */
export interface RegisterRequest {
  username: string;
  password: string;
  /**
   * Optional recovery e-mail (only when AuthProvidersResponse.email): a link
   * to confirm it is sent there, and it can reset the password once clicked.
   */
  email?: string;
}

/** POST /api/auth/login */
export interface LoginRequest {
  username: string;
  password: string;
}

export const USERNAME_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{2,19}$/;
export const PASSWORD_MIN_LENGTH = 6;

/* Sign in with Google / Apple (OpenID Connect, see docs/HOSTING.md) */

export type OAuthProvider = 'google' | 'apple';
export const OAUTH_PROVIDERS: readonly OAuthProvider[] = ['google', 'apple'];

/** GET /api/auth/providers: the providers this server is set up for. */
export interface AuthProvidersResponse {
  providers: OAuthProvider[];
  /** The server can send e-mail: a recovery e-mail can be added, and forgotten passwords reset with it. */
  email: boolean;
}

/**
 * POST /api/auth/oauth/:provider/start → OAuthStartResponse. The browser then
 * goes to `url` (the provider's sign-in page), which sends it back to the
 * server's callback; the callback redirects to the page it lands on:
 *  - `login`: signed in → `next`; first time with this provider →
 *    `/signup/finish?next=…` to choose a username; failure → `/login?oauth=<OAuthOutcome>`.
 *  - `recover` ("Forgot password?"): like `login`, and the sign-in counts as
 *    "Confirm it's you" (SignInMethods.verifiedWith); never makes an account
 *    (`/login?oauth=not-connected` instead).
 *  - `link`, `confirm` (account only): `/settings?oauth=<OAuthOutcome>&provider=<provider>`.
 */
export interface OAuthStartRequest {
  /**
   * `link`: connect the provider (needs a recent "Confirm it's you").
   * `confirm`: "Confirm it's you" with a provider already connected (SignInMethods.verifiedWith).
   */
  intent: 'login' | 'recover' | 'link' | 'confirm';
  /** In-app path to return to after signing in. */
  next?: string;
}
export interface OAuthStartResponse {
  url: string;
}

/** The `?oauth=` value the callback puts on the page it redirects to. */
export type OAuthOutcome =
  | 'connected' // link: the provider account is now a way to sign in
  | 'confirmed' // confirm: this browser may change sign-in methods and set a new password for a while
  | 'wrong-account' // confirm: that provider account is not the one connected to this account
  | 'not-connected' // recover: that provider account signs in to no account
  | 'cancelled' // the person cancelled at the provider
  | 'expired' // too slow, started in another tab, or the session changed
  | 'failed' // the provider's answer could not be checked
  | 'in-use'; // link: that provider account already signs in to another account

/** GET /api/auth/oauth/pending: a first sign-in waiting for its username (404 when none). */
export interface OAuthPendingResponse {
  provider: OAuthProvider;
}

/** POST /api/auth/oauth/complete → SessionResponse. Creates the account (upgrading the guest in place). */
export interface OAuthCompleteRequest {
  username: string;
}

/**
 * Changing how an account signs in (connecting or disconnecting a provider,
 * setting a password without the current one) needs "Confirm it's you" in
 * this browser in the last RECENT_SIGN_IN_MINUTES: the password
 * (POST /api/auth/confirm), or a provider connected to the account
 * (OAuthStartRequest intent `confirm` or `recover`). Signing in alone doesn't count.
 */
export const RECENT_SIGN_IN_MINUTES = 10;

/**
 * A provider connected to an existing account can confirm it's you only
 * after this long (the one an account was made with can at once), so a
 * thief who manages to connect their own can't use it straight away.
 */
export const NEW_PROVIDER_HOURS = 24;

/** GET /api/auth/identities, DELETE /api/auth/identities/:provider, POST /api/auth/confirm (account only). */
export interface SignInMethods {
  hasPassword: boolean;
  /** `canConfirm`: it can "Confirm it's you" (and reset the password); false for NEW_PROVIDER_HOURS after connecting it. */
  identities: { provider: OAuthProvider; linkedAt: string; canConfirm: boolean }[];
  /** How this browser last confirmed it's the account's owner, while that is recent; else null. */
  verifiedWith: 'password' | OAuthProvider | null;
  /** For how many more seconds `verifiedWith` counts (by the server's clock, when it answered). */
  verifiedSecondsLeft: number | null;
  /** The recovery e-mail (optional; see RecoveryEmail). */
  email: RecoveryEmail;
}

/* Recovery e-mail (server/src/auth/email) */

/**
 * An optional address that can reset a forgotten password. It counts only
 * once the link sent to it was clicked. Only the account's owner sees it.
 */
export interface RecoveryEmail {
  /** The confirmed address, or null. */
  address: string | null;
  /** When it was confirmed. */
  confirmedAt: string | null;
  /**
   * It can reset the password now. An address added to an existing account
   * can only after NEW_PROVIDER_HOURS (like a provider); one given at sign-up
   * at once.
   */
  canReset: boolean;
  /** An address waiting for its link to be clicked (it replaces `address` then). */
  pending: string | null;
}

export const EMAIL_MAX_LENGTH = 254;
/** Plausible e-mail address: one "@", a dot in the domain, nothing that needs quoting. */
export const EMAIL_RE = /^[^\s@<>()[\]\\,;:"]+@[^\s@<>()[\]\\,;:"]+\.[^\s@<>()[\]\\,;:".]{2,}$/;

/**
 * PUT /api/auth/email → SignInMethods (account; needs a recent "Confirm it's
 * you"): sends a link to the address; it becomes the recovery e-mail once
 * clicked. DELETE /api/auth/email → SignInMethods removes it (same rule).
 */
export interface SetEmailRequest {
  email: string;
}

/** POST /api/auth/email/verify → VerifyEmailResponse: the link in that e-mail. */
export interface VerifyEmailRequest {
  token: string;
}
export interface VerifyEmailResponse {
  username: string;
  email: string;
}

/**
 * POST /api/auth/password-reset/request → { ok: true }, whether or not an
 * account has the address (nobody can find out which addresses are in use):
 * each account whose recovery e-mail it is gets a link.
 */
export interface PasswordResetRequest {
  email: string;
}
/** POST /api/auth/password-reset/check { token } → the account the link resets (410 when expired or used). */
export interface PasswordResetCheckResponse {
  username: string;
}
/**
 * POST /api/auth/password-reset → SessionResponse: sets the new password,
 * signs out every device of the account and signs this browser in.
 */
export interface ResetPasswordRequest {
  token: string;
  newPassword: string;
}

/** POST /api/auth/confirm → SignInMethods: confirm with the password (verifiedWith = 'password'). */
export interface ConfirmPasswordRequest {
  password: string;
}

/** POST /api/auth/sign-out-others (account only): every other browser of the account is signed out. */
export interface SignOutOthersResponse {
  signedOut: number;
}

/* ------------------------------------------------------------------ */
/* Profiles, leaderboard                                               */
/* ------------------------------------------------------------------ */

export interface UserStats {
  games: number;
  wins: number;
  losses: number;
  draws: number;
}

export interface RatingPoint {
  /** ISO time */
  at: string;
  rating: number;
}

export type FriendshipState = 'self' | 'none' | 'friends' | 'requestSent' | 'requestReceived';

/** GET /api/users/:username */
export interface UserProfile {
  user: PublicUser;
  bio: string;
  createdAt: string;
  lastSeenAt: string;
  online: boolean;
  /** A live game they are playing right now, if any. */
  playingGameId: string | null;
  stats: UserStats;
  ratingHistory: RatingPoint[];
  /** Relation to the viewer. */
  friendship: FriendshipState;
}

export interface Paged<T> {
  items: T[];
  page: number;
  hasMore: boolean;
}

/** GET /api/leaderboard */
export interface LeaderboardEntry {
  /** Position in the list, from 1. Members without a rated game come after everyone rated. */
  rank: number;
  user: PublicUser;
  /** False = has played casual games only, so the rating is just the starting value. Bots are always rated. */
  rated: boolean;
  /** Finished games, rated and casual. */
  games: number;
  /** Finished rated games: the only ones that count towards the rating. */
  ratedGames: number;
  online: boolean;
}

/** PATCH /api/me/preferences (partial) → SessionResponse */
export type PreferencesPatch = Partial<Preferences>;

/** PATCH /api/me/profile → UserProfile */
export interface ProfilePatch {
  bio?: string;
}

/**
 * POST /api/me/password. Without `currentPassword` it sets a new password
 * (a forgotten one, or a first one for an account made with Google/Apple):
 * allowed only within RECENT_SIGN_IN_MINUTES of confirming it's you in this
 * browser with a provider connected to the account (SignInMethods.verifiedWith).
 * Either way every other session of the account is signed out.
 */
export interface ChangePasswordRequest {
  currentPassword?: string;
  newPassword: string;
}

/* ------------------------------------------------------------------ */
/* Games                                                               */
/* ------------------------------------------------------------------ */

export type GameStatus = 'active' | 'finished' | 'aborted';

export type EndReason =
  | 'five' // five in a row
  | 'resign'
  | 'timeout' // flag fell / correspondence deadline passed
  | 'agreement' // draw agreed
  | 'noMoves' // side to move had no legal move → draw
  | 'abandoned' // opponent left, victory claimed
  | 'aborted'; // no moves / aborted before both players moved

/** How the game came to be. 'house' = bot-vs-bot showcase game. */
export type GameSource = 'lobby' | 'challenge' | 'computer' | 'rematch' | 'house';

export interface GamePlayer {
  user: PublicUser;
  /** Rating when the game started. */
  rating: number;
  /** Rating change, set when a rated game ends. */
  ratingDiff: number | null;
}

export interface ClockState {
  /** Milliseconds remaining, measured at `at`. */
  black: number;
  white: number;
  /** Whose clock is running (null before both players moved, or when over). */
  running: Color | null;
  /** Server epoch ms when the values above were measured. */
  at: number;
}

/** Full live view of one game — sent on watch and after every change. */
export interface GameView {
  id: string;
  status: GameStatus;
  rated: boolean;
  timeControl: TimeControl;
  source: GameSource;
  black: GamePlayer;
  white: GamePlayer;
  /** Coordinates, e.g. ["G7", "H8", ...] */
  moves: string[];
  /** Milliseconds spent on each move (same length as moves). */
  moveTimes: number[];
  toMove: Color;
  /** Realtime games only. */
  clock: ClockState | null;
  /** Correspondence: ISO time by which the side to move must play. */
  deadline: string | null;
  /** Realtime: epoch ms by which the side to move must make its FIRST move, else the game is aborted. */
  firstMoveDeadline: number | null;
  winner: Color | null;
  endReason: EndReason | null;
  /** Pending offers: which color made them. */
  drawOffer: Color | null;
  takebackOffer: Color | null;
  rematchOffer: Color | null;
  /** Set once a rematch was accepted. */
  rematchGameId: string | null;
  /** Whether each player currently has the game open. */
  connected: { black: boolean; white: boolean };
  /** Real-time and unlimited games: the player who may claim victory because the opponent left, and from when (epoch ms). */
  claimVictory: { color: Color; at: number } | null;
  createdAt: string;
  lastMoveAt: string | null;
  endedAt: string | null;
  /** Server epoch ms when this view was produced (for clock sync). */
  serverNow: number;
}

/** Compact game for lists (lobby "games in progress", profiles, my games). */
export interface GameSummary {
  id: string;
  status: GameStatus;
  rated: boolean;
  timeControl: TimeControl;
  source: GameSource;
  black: GamePlayer;
  white: GamePlayer;
  /** Included so lists can draw a miniature board. */
  moves: string[];
  toMove: Color;
  winner: Color | null;
  endReason: EndReason | null;
  /** Correspondence deadline for the side to move. */
  deadline: string | null;
  createdAt: string;
  lastMoveAt: string | null;
  endedAt: string | null;
}

export interface ChatMessage {
  id: string;
  gameId: string;
  /** null = system message ("White offers a draw") */
  user: PublicUser | null;
  text: string;
  at: string;
}

export type GameAction =
  | 'resign'
  | 'abort'
  | 'drawOffer'
  | 'drawAccept'
  | 'drawDecline'
  | 'takebackOffer'
  | 'takebackAccept'
  | 'takebackDecline'
  | 'rematchOffer'
  | 'rematchAccept'
  | 'rematchDecline'
  | 'claimVictory';

/** GET /api/me/games — my ongoing games (realtime + correspondence). */
export interface MyGamesResponse {
  games: GameSummary[];
}

/* ------------------------------------------------------------------ */
/* Lobby                                                               */
/* ------------------------------------------------------------------ */

export type ColorChoice = 'random' | 'black' | 'white';

export interface Seek {
  id: string;
  user: PublicUser;
  timeControl: TimeControl;
  rated: boolean;
  color: ColorChoice;
  createdAt: string;
}

export interface CreateSeekRequest {
  timeControl: TimeControl;
  rated: boolean;
  color: ColorChoice;
  /** If nobody accepts for a while, a house bot of similar strength may accept. */
  allowBots: boolean;
}

export interface LobbyCounts {
  /** Players online: humans with a socket, plus the house bots while they fill the lobby (otherwise only bots in a game). */
  online: number;
  /** Real-time/unlimited games in progress: the games LobbySnapshot.liveGames and /watch can list (not correspondence). */
  games: number;
}

export interface LobbySnapshot {
  /** Open realtime / unlimited seeks. */
  seeks: Seek[];
  /** Open correspondence seeks. */
  correspondence: Seek[];
  /** A few games in progress, for spectating. */
  liveGames: GameSummary[];
  counts: LobbyCounts;
}

/* ------------------------------------------------------------------ */
/* Challenges (direct or open link)                                    */
/* ------------------------------------------------------------------ */

export type ChallengeStatus = 'pending' | 'accepted' | 'declined' | 'canceled' | 'expired';

export interface Challenge {
  id: string;
  from: PublicUser;
  /** null = open challenge: anyone with the link can accept. */
  to: PublicUser | null;
  timeControl: TimeControl;
  rated: boolean;
  color: ColorChoice;
  status: ChallengeStatus;
  gameId: string | null;
  createdAt: string;
  /** ISO time a pending challenge expires (15 min live, 24 h open live links, 7 days correspondence). */
  expiresAt?: string;
}

/** POST /api/challenges → Challenge */
export interface CreateChallengeRequest {
  /** Username to challenge; omit for an open challenge link. */
  to?: string;
  timeControl: TimeControl;
  rated: boolean;
  color: ColorChoice;
}

/** GET /api/challenges */
export interface ChallengesResponse {
  incoming: Challenge[];
  outgoing: Challenge[];
}

/* ------------------------------------------------------------------ */
/* Computer opponents                                                  */
/* ------------------------------------------------------------------ */

/** GET /api/bots → BotInfo[] */
export interface BotInfo {
  user: PublicUser;
  /** 1 (beginner) … 8 (strongest) */
  level: number;
  description: string;
  /** Currently in a live (real-time/unlimited) game with someone. */
  busy: boolean;
}

/** POST /api/bots/:username/play → { gameId } */
export interface PlayComputerRequest {
  timeControl: TimeControl;
  color: ColorChoice;
  rated: boolean;
}

/* ------------------------------------------------------------------ */
/* Friends                                                             */
/* ------------------------------------------------------------------ */

export interface FriendEntry {
  user: PublicUser;
  online: boolean;
  playingGameId: string | null;
  /** ISO time the friendship started. */
  since: string;
}

export interface FriendRequestEntry {
  user: PublicUser;
  at: string;
}

/** GET /api/friends */
export interface FriendsResponse {
  friends: FriendEntry[];
  incoming: FriendRequestEntry[];
  outgoing: FriendRequestEntry[];
}

/* ------------------------------------------------------------------ */
/* Notifications                                                       */
/* ------------------------------------------------------------------ */

export type NotificationKind =
  | 'friendRequest'
  | 'friendAccepted'
  | 'challenge'
  | 'challengeDeclined'
  | 'gameStarted'
  | 'yourTurn'
  | 'gameOver';

export interface AppNotification {
  id: string;
  kind: NotificationKind;
  read: boolean;
  createdAt: string;
  actor: PublicUser | null;
  gameId: string | null;
  challengeId: string | null;
  /** Ready-to-display sentence, e.g. "alice accepted your friend request". */
  text: string;
}

/** GET /api/notifications */
export interface NotificationsResponse {
  items: AppNotification[];
  unread: number;
}

/* ------------------------------------------------------------------ */
/* Errors                                                              */
/* ------------------------------------------------------------------ */

/** Every non-2xx REST response has this body. */
export interface ApiErrorBody {
  error: string;
}

/* ------------------------------------------------------------------ */
/* Socket.IO                                                           */
/* ------------------------------------------------------------------ */

export type Ack<T extends object = object> = ({ ok: true } & T) | { ok: false; error: string };

export interface GameStartPayload {
  gameId: string;
  opponent: PublicUser;
  timeControl: TimeControl;
  source: GameSource;
}

export interface PresencePayload {
  userId: string;
  online: boolean;
  playingGameId: string | null;
}

export interface ServerToClientEvents {
  /** Full lobby state; sent on subscribe and whenever it changes (throttled). */
  'lobby:snapshot': (s: LobbySnapshot) => void;
  /** Online/games counters for the top bar; broadcast to everyone (throttled). */
  counts: (c: LobbyCounts) => void;
  /** Full game view; sent to everyone watching after every change. */
  'game:state': (g: GameView) => void;
  'game:chat': (m: ChatMessage) => void;
  /** A game you are playing has started (seek / challenge / rematch accepted). */
  'user:gameStart': (p: GameStartPayload) => void;
  'user:notification': (n: AppNotification) => void;
  /** A challenge to you was created, or one of yours changed status. */
  'user:challenge': (c: Challenge) => void;
  /** A friend came online / went offline / started playing. */
  'friends:presence': (p: PresencePayload) => void;
}

export interface ClientToServerEvents {
  'lobby:subscribe': () => void;
  'lobby:unsubscribe': () => void;
  'seek:create': (req: CreateSeekRequest, ack: (r: Ack<{ seekId: string }>) => void) => void;
  'seek:cancel': (p: { seekId: string }, ack?: (r: Ack) => void) => void;
  'seek:accept': (p: { seekId: string }, ack: (r: Ack<{ gameId: string }>) => void) => void;
  /** Join a game's room as player or spectator. Chat is empty for spectators. */
  'game:watch': (p: { gameId: string }, ack: (r: Ack<{ game: GameView; chat: ChatMessage[] }>) => void) => void;
  'game:unwatch': (p: { gameId: string }) => void;
  /** `ply` = number of moves already played; guards against duplicate submits. */
  'game:move': (p: { gameId: string; move: string; ply: number }, ack: (r: Ack) => void) => void;
  /** rematchAccept returns the new game's id. */
  'game:action': (p: { gameId: string; action: GameAction }, ack?: (r: Ack<{ gameId?: string }>) => void) => void;
  'game:chat': (p: { gameId: string; text: string }, ack?: (r: Ack) => void) => void;
}

export const CHAT_MAX_LENGTH = 280;
export const BIO_MAX_LENGTH = 400;
