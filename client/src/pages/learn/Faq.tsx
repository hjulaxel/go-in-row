/** /learn/faq — short answers to common questions. */
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { CORRESPONDENCE_DAYS_CHOICES, PROVISIONAL_RD } from '@gir/shared';
import { Crumbs } from '../../features/learn/Crumbs';
import { usePageTitle } from '../../features/learn/usePageTitle';
import styles from '../../features/learn/Learn.module.css';

const ISSUES_URL = 'https://github.com/hjulaxel/go-in-row/issues';

interface Qa {
  q: string;
  a: ReactNode;
}

const GROUPS: { title: string; items: Qa[] }[] = [
  {
    title: 'Playing',
    items: [
      {
        q: 'How do I start a game?',
        a: (
          <p>
            Open the <Link to="/">lobby</Link> and accept one of the open games in the list, or create your own and wait for an opponent. You
            can also <Link to="/?computer=1">play the computer</Link> or <Link to="/?friend=1">invite a friend with a link</Link>. When
            someone accepts your game you hear a sound, the tab title blinks and — if you allow it — you get a desktop notification, so you
            can keep browsing while you wait.
          </p>
        ),
      },
      {
        q: 'What are correspondence games?',
        a: (
          <>
            <p>
              Slow games played over days instead of minutes. You get a fixed number of days for each move ({CORRESPONDENCE_DAYS_CHOICES.join(', ')}{' '}
              days), so you can play a move whenever it suits you. You can have several correspondence games going at once; they are listed in the
              lobby and you get a notification when it’s your turn.
            </p>
            <p>Correspondence games need an account, because we have to know it’s you when you come back.</p>
          </>
        ),
      },
      {
        q: 'What happens if I leave a game or lose my connection?',
        a: (
          <>
            <p>
              Nothing, as long as you come back: the game keeps going and your clock keeps running in real-time games. If you stay away for 30
              seconds in a blitz game (60 seconds in slower games, 2 minutes in unlimited games), your opponent may claim the win.
              Correspondence games simply wait for your move until the deadline.
            </p>
            <p>If a game ends before both players have made a move, it is aborted and doesn’t count.</p>
          </>
        ),
      },
      {
        q: 'Can I take back a move?',
        a: <p>You can ask your opponent for a takeback during the game. If they accept, your last move is undone. Clocks are not restored.</p>,
      },
    ],
  },
  {
    title: 'Ratings and players',
    items: [
      {
        q: 'How do ratings work?',
        a: (
          <>
            <p>
              Every player has a single rating calculated with the Glicko-2 system, starting at 1500. Win against a stronger player and you gain
              more; lose against a weaker one and you drop more. Only rated games count — casual and aborted games never change your rating.
            </p>
            <p>
              See the best players on the <Link to="/leaderboard">leaderboard</Link>.
            </p>
          </>
        ),
      },
      {
        q: 'Why does my rating have a question mark?',
        a: (
          <p>
            A rating like <strong>1500?</strong> is provisional: the system hasn’t seen enough of your games to be confident (its rating
            deviation is above {PROVISIONAL_RD}). Provisional ratings move quickly. The question mark usually disappears after 10 to 20 rated games; casual games don’t count.
          </p>
        ),
      },
      {
        q: 'Why do some players have a BOT tag?',
        a: (
          <p>
            They are computer players. Go in Row is a small community, so a few friendly bots of different strengths keep the lobby lively: they
            post games you can accept, sometimes accept yours if nobody else does, and play each other in games you can watch. They are always
            marked with the BOT tag, so you know who you are playing. Their ratings are real — beat them to climb!
          </p>
        ),
      },
      {
        q: 'Do I need an account?',
        a: (
          <p>
            No. As a guest you can play casual real-time games, play the computer, use the analysis board and take the tutorial. With a free{' '}
            <Link to="/signup">account</Link> you also get a rating, rated and correspondence games, friends, direct challenges and a profile
            with your game history. Signing up keeps the games you played as a guest.
          </p>
        ),
      },
      {
        q: 'How do I add friends?',
        a: (
          <p>
            Open a player’s profile and send a friend request, or search for them on the <Link to="/friends">friends page</Link>. Friends can
            see when you are online and challenge you directly.
          </p>
        ),
      },
    ],
  },
  {
    title: 'Tools',
    items: [
      {
        q: 'How do coordinates and game records work?',
        a: (
          <p>
            Columns are lettered A–N from the left (skipping I) and rows numbered 1–13 from the bottom, so G7 is the centre point. A game record
            lists the moves in pairs, Black first: <code>1. G7 H8 2. J9 …</code>. You can download the record of any game, or paste one into the{' '}
            <Link to="/analysis">analysis board</Link>. See <Link to="/learn/rules#notation">notation</Link> in the rules.
          </p>
        ),
      },
      {
        q: 'What does the analysis board do?',
        a: (
          <p>
            It lets you replay finished games move by move, try out variations, set up any position, and see which points would make five or
            capture a group. A local computer engine can suggest moves. It runs in your browser, and games that are still in progress can’t be
            opened on the analysis board.
          </p>
        ),
      },
      {
        q: 'I found a bug. How do I report it?',
        a: (
          <p>
            Thank you! Please open an issue on{' '}
            <a href={ISSUES_URL} target="_blank" rel="noreferrer">
              GitHub
            </a>{' '}
            and describe what you did, what you expected and what happened. A link to the game helps a lot.
          </p>
        ),
      },
    ],
  },
];

export default function Faq() {
  usePageTitle('FAQ');
  return (
    <div className="page-narrow">
      <Crumbs items={[{ label: 'Learn', to: '/learn' }, { label: 'FAQ' }]} />
      <div className="box box-pad">
        <h1>Frequently asked questions</h1>
        <p className="muted">
          New to the game? Start with the <Link to="/learn/rules">rules</Link> or the <Link to="/learn/tutorial">tutorial</Link>.
        </p>
        {GROUPS.map((g) => (
          <section key={g.title} className={styles.faqGroup} aria-label={g.title}>
            <h2>{g.title}</h2>
            {g.items.map((item) => (
              <details key={item.q} className={styles.faqItem}>
                <summary>{item.q}</summary>
                <div className={styles.faqAnswer}>{item.a}</div>
              </details>
            ))}
          </section>
        ))}
      </div>
    </div>
  );
}
