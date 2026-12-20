/**
 * Settings → Profile picture: upload one (cropped to a square in the
 * browser) or go back to the generated stone-pattern avatar.
 */
import { useRef, useState } from 'react';
import type { Me, SessionResponse } from '@gir/shared';
import { Avatar } from '../../components/ui/Avatar';
import { api, errorMessage } from '../../lib/api';
import { useSession } from '../../state/session';
import { prepareAvatar } from './avatarImage';
import styles from './Settings.module.css';

export function AvatarEditor({ me }: { me: Me }) {
  const { refresh } = useSession();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<'upload' | 'remove' | null>(null);
  const [error, setError] = useState<string | null>(null);

  const run = async (kind: 'upload' | 'remove', work: () => Promise<unknown>) => {
    setBusy(kind);
    setError(null);
    try {
      await work();
      await refresh();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  const onPick = (file: File | undefined) => {
    if (!file) return;
    void run('upload', async () => api.upload<SessionResponse>('PUT', '/api/me/avatar', await prepareAvatar(file)));
  };

  return (
    <div className={styles.avatarEditor} id="profile-picture">
      <Avatar user={me} size={88} className={styles.avatarPreview} />
      <div className={styles.avatarSide}>
        <div className="row-wrap">
          <button type="button" className="btn btn-sm" disabled={!!busy} onClick={() => input.current?.click()}>
            {busy === 'upload' ? 'Uploading…' : me.avatarUrl ? 'Change picture' : 'Upload a picture'}
          </button>
          {me.avatarUrl && (
            <button type="button" className="btn btn-sm btn-ghost" disabled={!!busy} onClick={() => void run('remove', () => api.del('/api/me/avatar'))}>
              {busy === 'remove' ? 'Removing…' : 'Use generated avatar'}
            </button>
          )}
          <input
            ref={input}
            type="file"
            accept="image/*"
            hidden
            aria-label="Profile picture file"
            onChange={(e) => {
              onPick(e.target.files?.[0]);
              e.target.value = '';
            }}
          />
        </div>
        <p className={styles.avatarHelp}>
          {me.avatarUrl
            ? 'Shown next to your name around the site. Other players see it too.'
            : 'Optional. Until you upload one, you get this stone pattern made from your username.'}{' '}
          Pictures are cropped to a square.
        </p>
        {error && (
          <div className="form-error" role="alert">
            {error}
          </div>
        )}
      </div>
    </div>
  );
}
