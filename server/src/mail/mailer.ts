/**
 * Sending e-mail (recovery e-mail links, auth/email). Through Resend's HTTP
 * API (https://resend.com/docs/api-reference/emails/send-email), set up from
 * the environment (docs/HOSTING.md, "E-mail"); without it the site sends
 * nothing and the recovery e-mail isn't offered.
 *
 *   RESEND_API_KEY   a sending-only key for the domain
 *   MAIL_FROM        the sender, default "Go in Row <no-reply@goinrow.com>"
 *   MAIL_DAILY_LIMIT mails per UTC day before the rest are dropped (default 90:
 *                    Resend's free plan allows 100 a day)
 *   MAIL_LOG=1       development only, without RESEND_API_KEY: print mails
 *                    (links included) to the server log instead of sending them
 *
 * Tests replace the mailer with configureMailer() (testing/fakeMailer.ts).
 */

export interface Mail {
  to: string;
  subject: string;
  text: string;
  html: string;
}

export interface Mailer {
  /** Send one mail; throws when the service refused it. */
  send(mail: Mail): Promise<void>;
}

type Env = Record<string, string | undefined>;

export const DEFAULT_FROM = 'Go in Row <no-reply@goinrow.com>';

export function resendMailer(env: Env): Mailer | null {
  const key = env.RESEND_API_KEY?.trim();
  if (!key) return null;
  const from = env.MAIL_FROM?.trim() || DEFAULT_FROM;
  return {
    async send(mail) {
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
        body: JSON.stringify({ from, to: [mail.to], subject: mail.subject, text: mail.text, html: mail.html }),
        // Never re-send the key somewhere else.
        redirect: 'error',
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => null)) as { name?: unknown; message?: unknown } | null;
        throw new Error(`Resend answered ${res.status}${data?.name ? ` (${String(data.name)}: ${String(data.message ?? '')})` : ''}`);
      }
    },
  };
}

/** Development: mails go to the log (MAIL_LOG=1). */
function logMailer(env: Env): Mailer | null {
  if (env.NODE_ENV === 'production' || !/^(1|true)$/.test(env.MAIL_LOG ?? '')) return null;
  return {
    async send(mail) {
      console.log(`[mail] to ${mail.to}: ${mail.subject}\n${mail.text}\n`);
    },
  };
}

let override: Mailer | null | undefined;
let fromEnv: Mailer | null | undefined;

/** The mailer in use, or null when the server can't send e-mail. */
export function mailer(): Mailer | null {
  if (override !== undefined) return override;
  if (fromEnv === undefined) fromEnv = resendMailer(process.env) ?? logMailer(process.env);
  return fromEnv;
}

/** Tests: send with this mailer instead of the environment's (undefined = back to the environment). */
export function configureMailer(m: Mailer | null | undefined): void {
  override = m;
  sentToday = 0;
}

const dailyLimit = (() => {
  const n = Number(process.env.MAIL_DAILY_LIMIT);
  return Number.isInteger(n) && n > 0 ? n : 90;
})();
let day = '';
let sentToday = 0;

/**
 * Send `mail`, within MAIL_DAILY_LIMIT. Returns false (and logs) when there is
 * no mailer, the day's allowance is used up, or the service refused it. The
 * address is never logged.
 */
export async function sendMail(mail: Mail): Promise<boolean> {
  const m = mailer();
  if (!m) return false;
  const today = new Date().toISOString().slice(0, 10);
  if (today !== day) {
    day = today;
    sentToday = 0;
  }
  if (sentToday >= dailyLimit) {
    console.warn(`[mail] daily limit of ${dailyLimit} reached; "${mail.subject}" not sent`);
    return false;
  }
  sentToday++;
  try {
    await m.send(mail);
    return true;
  } catch (err) {
    console.error(`[mail] "${mail.subject}" not sent:`, err instanceof Error ? err.message : err);
    return false;
  }
}
