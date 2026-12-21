/**
 * A mailer for tests: keeps what it was asked to send. Mails go out in the
 * background after some requests answer, so tests wait for them with next().
 *
 *   const mail = startFakeMailer();      // configureMailer(mail) is done for you
 *   await alice.post('/api/auth/password-reset/request', { email });
 *   const m = await mail.next((m) => m.to === email);
 *   mail.stop();
 */
import { configureMailer, type Mail, type Mailer } from '../mail/mailer';

export interface FakeMailer extends Mailer {
  sent: Mail[];
  /** Fail every send (the service is down). */
  failing: boolean;
  /** The first mail matching `match` not handed out yet, waiting up to `ms` for it. */
  next(match?: (m: Mail) => boolean, ms?: number): Promise<Mail>;
  /** Wait a moment and return the mails sent meanwhile that match. */
  settle(match?: (m: Mail) => boolean, ms?: number): Promise<Mail[]>;
  /** The token at the end of the first link (…#token) in a mail. */
  token(m: Mail): string;
  stop(): void;
}

export function startFakeMailer(): FakeMailer {
  const taken = new Set<Mail>();
  const waiters: (() => void)[] = [];
  const fake: FakeMailer = {
    sent: [],
    failing: false,
    async send(mail) {
      if (fake.failing) throw new Error('fake mailer is failing');
      fake.sent.push(mail);
      for (const w of waiters.splice(0)) w();
    },
    async next(match = () => true, ms = 2000) {
      const deadline = Date.now() + ms;
      for (;;) {
        const found = fake.sent.find((m) => !taken.has(m) && match(m));
        if (found) {
          taken.add(found);
          return found;
        }
        const left = deadline - Date.now();
        if (left <= 0) throw new Error('no such mail was sent');
        await new Promise<void>((resolve) => {
          const t = setTimeout(resolve, left);
          waiters.push(() => {
            clearTimeout(t);
            resolve();
          });
        });
      }
    },
    async settle(match = () => true, ms = 150) {
      await new Promise((r) => setTimeout(r, ms));
      const found = fake.sent.filter((m) => !taken.has(m) && match(m));
      for (const m of found) taken.add(m);
      return found;
    },
    token(m) {
      const link = /https?:\/\/\S+#([A-Za-z0-9_-]+)/.exec(m.text);
      if (!link) throw new Error('no link in the mail');
      return link[1];
    },
    stop() {
      configureMailer(undefined);
    },
  };
  configureMailer(fake);
  return fake;
}
