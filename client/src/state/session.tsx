/**
 * Session state: the current user (guest or registered) and preferences.
 *
 *   const { me, login, logout, register, completeOAuthSignup, updatePreferences } = useSession();
 *   const prefs = usePreferences();
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  DEFAULT_PREFERENCES,
  type Me,
  type OAuthCompleteRequest,
  type Preferences,
  type PreferencesPatch,
  type RegisterRequest,
  type ResetPasswordRequest,
  type SessionResponse,
} from '@gir/shared';
import { api } from '../lib/api';
import { reconnectSocket, socket } from '../lib/socket';
import { setSoundEnabled } from '../lib/sound';

interface SessionContextValue {
  /** null only while the very first /api/session call is in flight. */
  me: Me | null;
  isGuest: boolean;
  refresh(): Promise<void>;
  login(username: string, password: string): Promise<void>;
  /** `email`: an optional recovery e-mail (a link to confirm it is sent there). */
  register(username: string, password: string, email?: string): Promise<void>;
  /** "Forgot password?" by e-mail: the new password, with the token from the link. Signs this browser in. */
  resetPassword(token: string, newPassword: string): Promise<void>;
  /** After a first Google/Apple sign-in: create the account with this username. */
  completeOAuthSignup(username: string): Promise<void>;
  logout(): Promise<void>;
  updatePreferences(patch: PreferencesPatch): Promise<void>;
}

const SessionContext = createContext<SessionContextValue | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<Me | null>(null);
  const currentId = useRef<string | null>(null);
  /** > 0 while login/register/logout switch the identity themselves. */
  const switching = useRef(0);

  const apply = useCallback((user: Me, identityChanged: boolean) => {
    const changed = identityChanged || (currentId.current !== null && currentId.current !== user.id);
    currentId.current = user.id;
    setMe(user);
    setSoundEnabled(user.preferences.sound);
    if (changed || !socket.connected) reconnectSocket();
  }, []);

  const refresh = useCallback(async () => {
    const r = await api.get<SessionResponse>('/api/session');
    apply(r.user, false);
  }, [apply]);

  const switchIdentity = useCallback(
    async (run: () => Promise<Me>) => {
      switching.current++;
      try {
        apply(await run(), true);
      } finally {
        switching.current--;
      }
    },
    [apply],
  );

  // The server closes this tab's socket when the session ends elsewhere
  // (logout or password change in another tab or device). Socket.IO does not
  // reconnect after that, so load the session again: apply() reconnects as the
  // new identity (usually a fresh guest). The short first wait lets a logout in
  // another tab of this browser finish, so this tab picks up the same guest.
  // The server also closes every socket when it shuts down for a deploy, so
  // keep trying (every 10 s at most) until it is back: giving up would leave
  // the tab saying "Reconnecting…" for good.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const attempt = (n: number) => {
      timer = setTimeout(
        () => {
          if (switching.current > 0 || socket.connected) return;
          refresh().catch(() => attempt(Math.min(n + 1, 5)));
        },
        n === 0 ? 600 : 2000 * n,
      );
    };
    const onDisc = (reason: string) => {
      if (reason !== 'io server disconnect' || switching.current > 0) return;
      clearTimeout(timer);
      attempt(0);
    };
    socket.on('disconnect', onDisc);
    return () => {
      clearTimeout(timer);
      socket.off('disconnect', onDisc);
    };
  }, [refresh]);

  useEffect(() => {
    let cancelled = false;
    const load = async (attempt = 0): Promise<void> => {
      try {
        const r = await api.get<SessionResponse>('/api/session');
        if (!cancelled) apply(r.user, true);
      } catch {
        if (!cancelled) setTimeout(() => void load(attempt + 1), Math.min(8000, 500 * 2 ** attempt));
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [apply]);

  const value = useMemo<SessionContextValue>(
    () => ({
      me,
      isGuest: !me || me.isGuest,
      refresh,
      login: (username, password) =>
        switchIdentity(async () => (await api.post<SessionResponse>('/api/auth/login', { username, password })).user),
      register: (username, password, email) =>
        switchIdentity(async () => {
          const body: RegisterRequest = { username, password, ...(email ? { email } : {}) };
          return (await api.post<SessionResponse>('/api/auth/register', body)).user;
        }),
      resetPassword: (token, newPassword) =>
        switchIdentity(async () => {
          const body: ResetPasswordRequest = { token, newPassword };
          return (await api.post<SessionResponse>('/api/auth/password-reset', body)).user;
        }),
      completeOAuthSignup: (username) =>
        switchIdentity(async () => {
          const body: OAuthCompleteRequest = { username };
          return (await api.post<SessionResponse>('/api/auth/oauth/complete', body)).user;
        }),
      logout: () =>
        switchIdentity(async () => {
          await api.post('/api/auth/logout');
          return (await api.get<SessionResponse>('/api/session')).user;
        }),
      async updatePreferences(patch) {
        // Optimistic; on failure reload the real state from the server.
        setMe((cur) => (cur ? { ...cur, preferences: { ...cur.preferences, ...patch } } : cur));
        if (patch.sound !== undefined) setSoundEnabled(patch.sound);
        try {
          const r = await api.patch<SessionResponse>('/api/me/preferences', patch);
          setMe(r.user);
          setSoundEnabled(r.user.preferences.sound);
        } catch (err) {
          await refresh().catch(() => undefined);
          throw err;
        }
      },
    }),
    [me, refresh, apply, switchIdentity],
  );

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionContextValue {
  const ctx = useContext(SessionContext);
  if (!ctx) throw new Error('useSession outside SessionProvider');
  return ctx;
}

export function usePreferences(): Preferences {
  const { me } = useSession();
  return me?.preferences ?? DEFAULT_PREFERENCES;
}
