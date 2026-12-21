/**
 * When to tell the user the connection is down.
 *
 * Most drops heal by themselves within a second or two: a network blip, a
 * phone tab waking up, signing in or out (which reconnects as the new
 * identity), a quick redeploy. Saying "Reconnecting…" for those is noise, so
 * the notice waits until the connection has been down for `delayMs` while
 * the page is in view. Hiding the page restarts the wait: a tab coming back
 * from the background gets the same grace to reconnect.
 */
export const NOTICE_DELAY_MS = 5000;

export interface ConnectionNotice {
  setConnected(connected: boolean): void;
  setVisible(visible: boolean): void;
  dispose(): void;
}

export function createConnectionNotice(
  initial: { connected: boolean; visible: boolean },
  onChange: (show: boolean) => void,
  delayMs = NOTICE_DELAY_MS,
): ConnectionNotice {
  let { connected, visible } = initial;
  let shown = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const show = (value: boolean) => {
    if (value === shown) return;
    shown = value;
    onChange(value);
  };
  const rearm = () => {
    clearTimeout(timer);
    timer = undefined;
    show(false);
    if (!connected && visible) timer = setTimeout(() => show(true), delayMs);
  };
  rearm();

  return {
    setConnected(value) {
      if (value === connected) return;
      connected = value;
      rearm();
    },
    setVisible(value) {
      if (value === visible) return;
      visible = value;
      rearm();
    },
    dispose() {
      clearTimeout(timer);
    },
  };
}
