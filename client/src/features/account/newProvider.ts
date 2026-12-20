/** Providers connected less than NEW_PROVIDER_HOURS ago can't confirm it's you yet. */
import { NEW_PROVIDER_HOURS, type SignInMethods } from '@gir/shared';
import { PROVIDER_LABEL } from './oauth';

/** "Apple was connected less than a day ago: it can confirm it's you from 21 December, 14:05." or null. */
export function notYetConfirmingNote(methods: SignInMethods): string | null {
  const waiting = methods.identities.filter((i) => !i.canConfirm);
  if (!waiting.length) return null;
  const names = waiting.map((i) => PROVIDER_LABEL[i.provider]).join(' and ');
  const from = Math.max(...waiting.map((i) => Date.parse(i.linkedAt))) + NEW_PROVIDER_HOURS * 3600_000;
  const when = new Date(from).toLocaleString(undefined, { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
  return `${names} ${waiting.length > 1 ? 'were' : 'was'} connected less than a day ago, so for your security ${waiting.length > 1 ? 'they' : 'it'} can confirm it’s you from ${when}.`;
}
