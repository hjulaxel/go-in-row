/**
 * Desktop-notification preference plus the browser permission it depends
 * on: asks for permission when switched on (in the same click, as browsers
 * require), explains how to unblock a denied permission, and can send a
 * test notification.
 */
import { showDesktopNotification } from '../../lib/notify';
import { useNotificationPermission, type NotificationPermissionState } from './hooks';
import { SettingRow, Switch } from './SettingsControls';
import styles from './Settings.module.css';

export function NotificationSettings(props: { enabled: boolean; onChange: (on: boolean) => void }) {
  const { enabled, onChange } = props;
  const [permission, request] = useNotificationPermission();

  const toggle = (on: boolean) => {
    // Request first, synchronously inside the click handler.
    const asking = on && permission === 'default' ? request() : null;
    onChange(on);
    void asking;
  };

  return (
    <>
      <SettingRow
        id="pref-notifications"
        label="Desktop notifications"
        help="When a game starts, someone accepts your seek or challenges you, or it’s your turn — while Go in Row is in a background tab."
      >
        <Switch
          id="pref-notifications"
          checked={enabled && permission !== 'unsupported'}
          disabled={permission === 'unsupported'}
          describedBy="pref-notifications-help"
          onChange={toggle}
        />
      </SettingRow>
      {(enabled || permission === 'unsupported') && <PermissionNote permission={permission} onRequest={() => void request()} />}
    </>
  );
}

function PermissionNote({ permission, onRequest }: { permission: NotificationPermissionState; onRequest: () => void }) {
  switch (permission) {
    case 'unsupported':
      return (
        <div className={`alert alert-info ${styles.note}`}>
          This browser can’t show desktop notifications. You’ll still hear a sound (if sounds are on) and see the tab title blink.
        </div>
      );
    case 'denied':
      return (
        <div className={`alert alert-error ${styles.note}`} role="alert">
          Your browser is blocking notifications from this site. To allow them, click the icon to the left of the address bar, open the site
          settings, set <strong>Notifications</strong> to <strong>Allow</strong>, then come back to this tab.
        </div>
      );
    case 'default':
      return (
        <div className={`alert alert-info ${styles.note} ${styles.noteRow}`}>
          <span>Your browser hasn’t allowed notifications from Go in Row yet.</span>
          <button type="button" className="btn btn-sm btn-accent" onClick={onRequest}>
            Allow notifications
          </button>
        </div>
      );
    case 'granted':
      return (
        <div className={`${styles.note} ${styles.noteRow} ${styles.granted}`}>
          <span>✓ Allowed in this browser.</span>
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            onClick={() =>
              showDesktopNotification('Go in Row', 'Notifications are working. We’ll let you know when a game starts.', {
                always: true,
                tag: 'gir-test',
              })
            }
          >
            Send a test
          </button>
        </div>
      );
  }
}
