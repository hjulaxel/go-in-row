/**
 * Getting the user's attention while they wait (e.g. sitting in the lobby in
 * another tab): desktop notifications and a blinking tab title.
 */
let permissionAsked = false;

export function canNotify(): boolean {
  return typeof window !== 'undefined' && 'Notification' in window;
}

/** Ask for desktop-notification permission (call from a user gesture). */
export async function requestNotificationPermission(): Promise<NotificationPermission | 'unsupported'> {
  if (!canNotify()) return 'unsupported';
  if (Notification.permission !== 'default') return Notification.permission;
  permissionAsked = true;
  return Notification.requestPermission();
}

export function notificationPermissionAsked(): boolean {
  return permissionAsked;
}

/**
 * Show a desktop notification if allowed and the page is hidden (or `always`).
 * Clicking it focuses the tab and runs `onClick`.
 */
export function showDesktopNotification(title: string, body: string, opts: { onClick?: () => void; always?: boolean; tag?: string } = {}): void {
  if (!canNotify() || Notification.permission !== 'granted') return;
  if (!opts.always && !document.hidden) return;
  try {
    const n = new Notification(title, { body, icon: '/favicon.svg', tag: opts.tag });
    n.onclick = () => {
      window.focus();
      opts.onClick?.();
      n.close();
    };
  } catch {
    /* some browsers (Android Chrome) need a service worker — ignore */
  }
}

let titleTimer: number | null = null;
let baseTitle = typeof document !== 'undefined' ? document.title : '';

/** Blink the tab title until the page is visible/focused again. */
export function flashTitle(message: string): void {
  if (typeof document === 'undefined') return;
  stopFlashTitle();
  baseTitle = document.title;
  let on = false;
  titleTimer = window.setInterval(() => {
    document.title = on ? baseTitle : `● ${message}`;
    on = !on;
  }, 1000);
  const stop = () => {
    if (!document.hidden) {
      stopFlashTitle();
      document.removeEventListener('visibilitychange', stop);
      window.removeEventListener('focus', stop);
    }
  };
  document.addEventListener('visibilitychange', stop);
  window.addEventListener('focus', stop);
}

export function stopFlashTitle(): void {
  if (titleTimer !== null) {
    clearInterval(titleTimer);
    titleTimer = null;
    document.title = baseTitle;
  }
}
