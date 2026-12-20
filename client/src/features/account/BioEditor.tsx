/**
 * Edit "About me" (PATCH /api/me/profile). Used inline on your own profile
 * and in Settings → Account. Ctrl/⌘+Enter saves, Escape cancels.
 */
import { useId, useState, type FormEvent, type KeyboardEvent } from 'react';
import { BIO_MAX_LENGTH, type ProfilePatch, type UserProfile } from '@gir/shared';
import { api, errorMessage } from '../../lib/api';
import styles from './Account.module.css';

export function BioEditor(props: {
  initial: string;
  onSaved: (profile: UserProfile) => void;
  /** Shows a Cancel button (inline editing). */
  onCancel?: () => void;
  autoFocus?: boolean;
}) {
  const { initial, onSaved, onCancel, autoFocus } = props;
  const id = useId();
  const [bio, setBio] = useState(initial);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedOnce, setSavedOnce] = useState(false);
  // Same unit as the server's limit (UTF-16 code units of the trimmed text).
  const length = bio.trim().length;
  const tooLong = length > BIO_MAX_LENGTH;
  const unchanged = bio.trim() === initial.trim();

  const submit = async (e?: FormEvent) => {
    e?.preventDefault();
    if (saving || tooLong || unchanged) return;
    setSaving(true);
    setError(null);
    try {
      const body: ProfilePatch = { bio: bio.trim() };
      const profile = await api.patch<UserProfile>('/api/me/profile', body);
      setBio(profile.bio);
      setSavedOnce(true);
      onSaved(profile);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      void submit();
    } else if (e.key === 'Escape' && onCancel) {
      e.preventDefault();
      onCancel();
    }
  };

  return (
    <form onSubmit={submit} className={styles.bioForm} noValidate>
      <label htmlFor={`${id}-bio`} className="form-label">
        About me
      </label>
      <textarea
        id={`${id}-bio`}
        className="form-control"
        value={bio}
        rows={4}
        autoFocus={autoFocus}
        placeholder="A few words about yourself — where you play from, favourite openings, how you found the game…"
        aria-invalid={tooLong || undefined}
        aria-describedby={`${id}-count`}
        onChange={(e) => {
          setBio(e.target.value);
          setSavedOnce(false);
        }}
        onKeyDown={onKeyDown}
      />
      <div className={styles.bioFooter}>
        <span id={`${id}-count`} className={tooLong ? styles.countOver : styles.count}>
          {length}/{BIO_MAX_LENGTH}
        </span>
        <span className="spacer" />
        {savedOnce && unchanged && !onCancel && (
          <span className={styles.savedNote} role="status">
            Saved
          </span>
        )}
        {onCancel && (
          <button type="button" className="btn btn-sm btn-ghost" onClick={onCancel} disabled={saving}>
            Cancel
          </button>
        )}
        <button type="submit" className="btn btn-sm btn-primary" disabled={saving || tooLong || unchanged}>
          {saving ? 'Saving…' : 'Save'}
        </button>
      </div>
      {error && (
        <div className="form-error" role="alert">
          {error}
        </div>
      )}
    </form>
  );
}
