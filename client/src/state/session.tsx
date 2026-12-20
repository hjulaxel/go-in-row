/**
 * Session state: the current user (guest or registered) and preferences.
 *
 *   const { me, login, logout, register, updatePreferences } = useSession();
 *   const prefs = usePreferences();
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { DEFAULT_PREFERENCES, type Me, type Preferences, type PreferencesPatch, type SessionResponse } from '@gir/shared';
import { api } from '../lib/api';
import { reconnectSocket, socket } from '../lib/socket';
import { setSoundEnabled } from '../lib/sound';

interface SessionContextValue {
  /** null only while the very first /api/session call is in flight. */
  me: Me | null;
  isGuest: boolean;
  refresh(): Promise<void>;
  login(username: string, password: string): Promise<void>;
  register(username: string, password: string): Promise<void>;
  logout(): Promise<void>;
  updatePreferences(patch: PreferencesPatch): Promise<void>;
}

const SessionContext = createContext<SessionContextValue | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<Me | null>(null);

  const apply = useCallback((user: Me, identityChanged: boolean) => {
    setMe(user);
    setSoundEnabled(user.preferences.sound);
    if (identityChanged || !socket.connected) reconnectSocket();
  }, []);

  const refresh = useCallback(async () => {
    const r = await api.get<SessionResponse>('/api/session');
    apply(r.user, false);
  }, [apply]);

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
      async login(username, password) {
        const r = await api.post<SessionResponse>('/api/auth/login', { username, password });
        apply(r.user, true);
      },
      async register(username, password) {
        const r = await api.post<SessionResponse>('/api/auth/register', { username, password });
        apply(r.user, true);
      },
      async logout() {
        await api.post('/api/auth/logout');
        const r = await api.get<SessionResponse>('/api/session');
        apply(r.user, true);
      },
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
    [me, refresh, apply],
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
