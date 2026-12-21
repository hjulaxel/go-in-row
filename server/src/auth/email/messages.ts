/**
 * The e-mails the site sends (auth/email/routes.ts): plain text plus a
 * simple HTML version with the same words. No images, no tracking.
 */
import { NEW_PROVIDER_HOURS } from '@gir/shared';
import type { Mail } from '../../mail/mailer';

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** "a••••@gmail.com": enough for the owner to recognise, not to read off. */
export function maskEmail(email: string): string {
  const at = email.lastIndexOf('@');
  if (at < 1) return '••••';
  return `${email[0]}••••${email.slice(at)}`;
}

type Part = string | { link: string; label: string };

/** Paragraphs → a Mail; a { link } paragraph is a button in HTML and the bare address in text. */
function compose(to: string, subject: string, origin: string, parts: Part[]): Mail {
  const text = [...parts.map((p) => (typeof p === 'string' ? p : p.link)), `Go in Row · ${origin}`].join('\n\n');
  const body = parts
    .map((p) =>
      typeof p === 'string'
        ? `<p style="margin:0 0 16px">${escapeHtml(p)}</p>`
        : `<p style="margin:0 0 16px"><a href="${escapeHtml(p.link)}" style="display:inline-block;padding:10px 18px;border-radius:8px;background:#0f5e66;color:#ffffff;text-decoration:none;font-weight:600">${escapeHtml(p.label)}</a></p>` +
          `<p style="margin:0 0 16px;font-size:13px;color:#5b6b6e">Or open this address: <br><a href="${escapeHtml(p.link)}" style="color:#0f5e66;word-break:break-all">${escapeHtml(p.link)}</a></p>`,
    )
    .join('');
  const html =
    `<!doctype html><html><body style="margin:0;padding:24px;background:#f4f6f6;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;font-size:15px;line-height:1.5;color:#1c2a2c">` +
    `<div style="max-width:520px;margin:0 auto;background:#ffffff;border-radius:12px;padding:28px">` +
    `<p style="margin:0 0 20px;font-weight:700;font-size:17px">Go in Row</p>${body}` +
    `<p style="margin:24px 0 0;font-size:12px;color:#5b6b6e"><a href="${escapeHtml(origin)}" style="color:#5b6b6e">${escapeHtml(origin.replace(/^https?:\/\//, ''))}</a></p>` +
    `</div></body></html>`;
  return { to, subject, text, html };
}

export function verifyMessage(o: { to: string; username: string; link: string; origin: string }): Mail {
  return compose(o.to, 'Confirm your recovery e-mail', o.origin, [
    `Hi ${o.username},`,
    `Confirm that ${o.to} is the recovery e-mail of your Go in Row account. If you ever forget your password, a link to reset it can then be sent here.`,
    { link: o.link, label: 'Confirm this address' },
    'The link works for 24 hours. If you didn’t ask for this, ignore this e-mail: nothing changes.',
  ]);
}

export function resetMessage(o: { to: string; username: string; link: string; origin: string }): Mail {
  return compose(o.to, 'Reset your Go in Row password', o.origin, [
    `Hi ${o.username},`,
    `Someone, hopefully you, asked to reset the password of the Go in Row account ${o.username}. Choose a new one here:`,
    { link: o.link, label: 'Choose a new password' },
    'The link works once, for one hour. If you didn’t ask, ignore this e-mail: your password stays as it is.',
  ]);
}

/** Someone asked for a reset, but the address was added less than NEW_PROVIDER_HOURS ago. */
export function resetNotYetMessage(o: { to: string; username: string; from: Date; origin: string }): Mail {
  const when = `${o.from.toISOString().slice(0, 16).replace('T', ' ')} UTC`;
  return compose(o.to, 'Your Go in Row password can’t be reset yet', o.origin, [
    `Hi ${o.username},`,
    `Someone asked to reset the password of the Go in Row account ${o.username}. This address was added to the account less than ${NEW_PROVIDER_HOURS} hours ago, so for your security it can reset the password from ${when}. Ask again after that.`,
    'If you didn’t ask, ignore this e-mail.',
  ]);
}

/** To the address that was the recovery e-mail until now. */
export function changedNotice(o: { to: string; username: string; newAddress: string | null; origin: string }): Mail {
  return compose(o.to, o.newAddress ? 'Your recovery e-mail was changed' : 'Your recovery e-mail was removed', o.origin, [
    `Hi ${o.username},`,
    o.newAddress
      ? `The recovery e-mail of your Go in Row account ${o.username} was changed to ${maskEmail(o.newAddress)}. Password reset links won’t come to this address any more.`
      : `This address was removed as the recovery e-mail of your Go in Row account ${o.username}. Password reset links won’t come here any more.`,
    'If that wasn’t you, sign in, change your password and check Settings → Account.',
  ]);
}
