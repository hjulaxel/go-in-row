/**
 * Small hooks shared by the account & social pages: page titles, REST
 * resources with stale-response protection, socket reconnect resync,
 * debouncing, element width and desktop-notification permission.
 */
import { useCallback, useEffect, useRef, useState, type Dispatch, type RefObject, type SetStateAction } from 'react';
import { api } from '../../lib/api';
import { canNotify, requestNotificationPermission } from '../../lib/notify';
import { socket } from '../../lib/socket';

const BASE_TITLE = 'Go in Row';

/** "Settings • Go in Row" while mounted; back to the plain title afterwards. */
export function useDocumentTitle(title: string | null | undefined): void {
  useEffect(() => {
    if (!title) return;
    document.title = `${title} • ${BASE_TITLE}`;
    return () => {
      document.title = BASE_TITLE;
    };
  }, [title]);
}

export interface Resource<T> {
  data: T | null;
  /** Error of the last load (kept alongside stale data after a failed silent reload). */
  error: unknown;
  /** True while the first load for the current path runs. */
  loading: boolean;
  /** Re-fetch. `silent` keeps the current data on screen while loading. */
  reload(opts?: { silent?: boolean }): Promise<void>;
  /** Local edits (live presence, optimistic updates). */
  setData: Dispatch<SetStateAction<T | null>>;
}

/**
 * GET `path` (null = don't fetch) and keep the result. Responses that arrive
 * after the path changed, a newer reload started or the component unmounted
 * are dropped.
 */
export function useApiResource<T>(path: string | null): Resource<T> {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [loading, setLoading] = useState(path !== null);
  const seq = useRef(0);

  const load = useCallback(
    async (silent: boolean) => {
      if (path === null) return;
      const id = ++seq.current;
      if (!silent) {
        setLoading(true);
        setError(null);
      }
      try {
        const result = await api.get<T>(path);
        if (id !== seq.current) return;
        setData(result);
        setError(null);
      } catch (err) {
        if (id !== seq.current) return;
        setError(err);
      } finally {
        if (id === seq.current) setLoading(false);
      }
    },
    [path],
  );

  useEffect(() => {
    setData(null);
    setError(null);
    setLoading(path !== null);
    void load(false);
    return () => {
      seq.current++;
    };
  }, [path, load]);

  const reload = useCallback((opts?: { silent?: boolean }) => load(!!opts?.silent), [load]);
  return { data, error, loading, reload, setData };
}

/**
 * Run `fn` whenever the socket connects after having been disconnected
 * while this component was mounted (or not yet connected when it mounted),
 * so live views can resync anything they missed.
 */
export function useResyncOnReconnect(fn: () => void): void {
  const ref = useRef(fn);
  ref.current = fn;
  useEffect(() => {
    let missed = !socket.connected;
    const onDisconnect = () => {
      missed = true;
    };
    const onConnect = () => {
      if (!missed) return;
      missed = false;
      ref.current();
    };
    socket.on('disconnect', onDisconnect);
    socket.on('connect', onConnect);
    return () => {
      socket.off('disconnect', onDisconnect);
      socket.off('connect', onConnect);
    };
  }, []);
}

/** `value`, updated only after it stopped changing for `ms`. */
export function useDebouncedValue<T>(value: T, ms: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const t = window.setTimeout(() => setDebounced(value), ms);
    return () => window.clearTimeout(t);
  }, [value, ms]);
  return debounced;
}

/** Content width of an element, tracked with ResizeObserver. */
export function useElementWidth(ref: RefObject<HTMLElement>, fallback: number): number {
  const [width, setWidth] = useState(fallback);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => {
      const w = el.clientWidth;
      if (w > 0) setWidth(w);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', measure);
      return () => window.removeEventListener('resize', measure);
    }
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return width;
}

export type NotificationPermissionState = NotificationPermission | 'unsupported';

function readPermission(): NotificationPermissionState {
  return canNotify() ? Notification.permission : 'unsupported';
}

/**
 * The browser's desktop-notification permission, kept current when the
 * user changes it in site settings, plus a `request()` to call from a click.
 */
export function useNotificationPermission(): [NotificationPermissionState, () => Promise<NotificationPermissionState>] {
  const [permission, setPermission] = useState<NotificationPermissionState>(readPermission);

  useEffect(() => {
    const update = () => setPermission(readPermission());
    window.addEventListener('focus', update);
    document.addEventListener('visibilitychange', update);
    let status: PermissionStatus | null = null;
    let cancelled = false;
    navigator.permissions
      ?.query({ name: 'notifications' as PermissionName })
      .then((s) => {
        if (cancelled) return;
        status = s;
        s.onchange = update;
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
      window.removeEventListener('focus', update);
      document.removeEventListener('visibilitychange', update);
      if (status) status.onchange = null;
    };
  }, []);

  const request = useCallback(async () => {
    let result: NotificationPermissionState;
    try {
      result = await requestNotificationPermission();
    } catch {
      result = readPermission();
    }
    setPermission(result);
    return result;
  }, []);

  return [permission, request];
}
