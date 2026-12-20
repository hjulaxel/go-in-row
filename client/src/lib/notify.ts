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
/** The title to show between blinks: the page's own title. */
let baseTitle = '';
let flashText = '';
let stopListener: (() => void) | null = null;

/**
 * Blink the tab title until the page is visible/focused again.
 *
 * The app may change the title while it blinks (e.g. the game page opens
 * right after "Your game started"): the blink adopts any title it did not
 * set itself, and stopping leaves the page's latest title in place.
 */
export function flashTitle(message: string): void {
  if (typeof document === 'undefined') return;
  stopFlashTitle();
  baseTitle = document.title;
  flashText = `● ${message}`;
  titleTimer = window.setInterval(() => {
    if (document.title === flashText) {
      document.title = baseTitle;
    } else {
      baseTitle = document.title;
      document.title = flashText;
    }
  }, 1000);
  const stop = () => {
    if (!document.hidden) stopFlashTitle();
  };
  stopListener = stop;
  document.addEventListener('visibilitychange', stop);
  window.addEventListener('focus', stop);
}

export function stopFlashTitle(): void {
  if (stopListener) {
    document.removeEventListener('visibilitychange', stopListener);
    window.removeEventListener('focus', stopListener);
    stopListener = null;
  }
  if (titleTimer !== null) {
    clearInterval(titleTimer);
    titleTimer = null;
    if (document.title === flashText) document.title = baseTitle;
  }
}
