/**
 * /privacy — what the site stores about players, and why. Keep it in step with
 * the database (server/src/db/migrations.ts), the cookies (auth/session.ts,
 * auth/oauth/routes.ts) and docs/HOSTING.md when any of them change.
 */
import { Link } from 'react-router-dom';
import { usePageTitle } from '../features/learn/usePageTitle';

export const PRIVACY_CONTACT = 'axel.hagerud@gmail.com';
const UPDATED = '21 December 2026';

export default function Privacy() {
  usePageTitle('Privacy');
  return (
    <div className="page-narrow">
      <article className="box box-pad prose">
        <h1>Privacy</h1>
        <p className="muted">Last updated {UPDATED}</p>

        <p>
          Go in Row is a free hobby project with no ads and no tracking. It keeps only what it needs to run the game, and it never sells or
          shares it. This page says what that is.
        </p>

        <h2>What the site stores</h2>
        <ul>
          <li>
            <strong>Your account:</strong> your username, and your password as a salted hash (never the password itself). If you play without
            an account, the site makes a guest account for your browser.
          </li>
          <li>
            <strong>Your profile, if you add to it:</strong> a short bio and a profile picture. Without a picture you get one generated from
            your username.
          </li>
          <li>
            <strong>Your games:</strong> moves, clocks, results and ratings, chat messages written in games, and your friends, challenges and
            notifications.
          </li>
          <li>
            <strong>Your settings:</strong> things like sound and board theme.
          </li>
        </ul>
        <p>
          Your username, profile, ratings and games are public, as on other game servers. The site doesn’t ask for or keep your e-mail
          address, real name, phone number or location.
        </p>

        <h2>Signing in with Google or Apple</h2>
        <p>
          If you sign in with Google or Apple, the site asks them only to confirm who you are. It keeps the account id they send, so it can
          recognize you next time. It does not receive or keep your e-mail address, name or picture from them, and it
          doesn’t use your Google or Apple account for anything else. You can disconnect either one under{' '}
          <Link to="/settings">Settings</Link>.
        </p>

        <h2>Cookies and your browser</h2>
        <p>The site sets two cookies, both needed for it to work:</p>
        <ul>
          <li>
            <code>gir_sid</code> keeps you signed in, for up to a year or until you sign out.
          </li>
          <li>
            <code>gir_oauth</code> exists only during a Google or Apple sign-in, for at most 10 minutes.
          </li>
        </ul>
        <p>
          Your browser also remembers a few choices on your own device, such as light or dark mode, your tutorial progress and the
          settings you last used for a new game. There are no analytics, advertising or third-party cookies, and the site loads nothing from other websites.
        </p>

        <h2>Network addresses</h2>
        <p>
          To stop abuse (for example, someone guessing passwords or making thousands of accounts), the server counts requests per network
          address for a few minutes. These counts are kept in memory only and are never saved.
        </p>

        <h2>Where it is kept</h2>
        <p>
          The site and its database run on <a href="https://railway.com" target="_blank" rel="noreferrer">Railway</a>, in the United
          States (US East). Railway handles the network traffic and may keep standard technical logs. Sign-in sessions are stored only as
          hashes, and all traffic is encrypted (HTTPS).
        </p>

        <h2>Deleting your data</h2>
        <p>
          To delete your account, e-mail <a href={`mailto:${PRIVACY_CONTACT}`}>{PRIVACY_CONTACT}</a> with your username. Your account, profile,
          picture, friends, notifications and Google or Apple connection will be deleted. Finished games are also part of your opponents’
          history, so they may be kept without your name. You can ask the same address what is stored about you, or ask any other question
          about this page.
        </p>

        <h2>Changes</h2>
        <p>If this page changes, the date at the top changes too.</p>
      </article>
    </div>
  );
}
