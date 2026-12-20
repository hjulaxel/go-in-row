/**
 * Friend-request actions (send, cancel, accept, decline, unfriend) with
 * per-player busy state, double-click protection and error toasts. Used by
 * the profile header and the Friends page.
 */
import { useCallback, useRef, useState } from 'react';
import type { PublicUser } from '@gir/shared';
import { useToast } from '../../components/ui/Toast';
import { api, errorMessage } from '../../lib/api';

export type FriendAction = 'request' | 'cancel' | 'accept' | 'decline' | 'remove';

/** Who the action is about. `request` only needs the username; the others need the id. */
export type FriendTarget = Pick<PublicUser, 'id' | 'username'> | { id?: undefined; username: string };

const FAILED: Record<FriendAction, string> = {
  request: 'Couldn’t send the friend request',
  cancel: 'Couldn’t cancel the request',
  accept: 'Couldn’t accept the request',
  decline: 'Couldn’t decline the request',
  remove: 'Couldn’t remove the friend',
};

async function perform(action: FriendAction, target: FriendTarget): Promise<void> {
  if (action === 'request') {
    await api.post('/api/friends/requests', { username: target.username });
    return;
  }
  if (!target.id) throw new Error('Unknown player.');
  const id = encodeURIComponent(target.id);
  switch (action) {
    case 'cancel':
      await api.del(`/api/friends/requests/${id}`);
      return;
    case 'accept':
      await api.post(`/api/friends/requests/${id}/accept`);
      return;
    case 'decline':
      await api.post(`/api/friends/requests/${id}/decline`);
      return;
    case 'remove':
      await api.del(`/api/friends/${id}`);
      return;
  }
}

export function useFriendActions() {
  const toast = useToast();
  /** Keyed by lower-cased username: one action per player at a time. */
  const [busy, setBusy] = useState<Record<string, FriendAction>>({});
  const busyRef = useRef(new Set<string>());

  /** Runs the action; resolves true on success. Failures are toasted (or returned with `quiet`). */
  const run = useCallback(
    async (action: FriendAction, target: FriendTarget, opts: { quiet?: boolean } = {}): Promise<{ ok: true } | { ok: false; error: string }> => {
      const key = target.username.toLowerCase();
      if (busyRef.current.has(key)) return { ok: false, error: 'Already working on it…' };
      busyRef.current.add(key);
      setBusy((b) => ({ ...b, [key]: action }));
      try {
        await perform(action, target);
        if (action === 'accept') toast({ title: `You and ${target.username} are now friends`, kind: 'success' });
        if (action === 'remove') toast({ title: `${target.username} was removed from your friends` });
        return { ok: true };
      } catch (err) {
        const error = errorMessage(err);
        if (!opts.quiet) toast({ title: FAILED[action], body: error, kind: 'error' });
        return { ok: false, error };
      } finally {
        busyRef.current.delete(key);
        setBusy((b) => {
          const { [key]: _done, ...rest } = b;
          return rest;
        });
      }
    },
    [toast],
  );

  const busyWith = useCallback((username: string): FriendAction | undefined => busy[username.toLowerCase()], [busy]);

  return { run, busyWith };
}
