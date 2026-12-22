/** /about — what Go in Row is, where it comes from, and the code behind it. */
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import type { BoardTheme } from '@gir/shared';
import { Crumbs } from '../../features/learn/Crumbs';
import { MiniDiagram } from '../../features/learn/MiniDiagram';
import type { SetupSpec } from '../../features/learn/setup';
import { usePageTitle } from '../../features/learn/usePageTitle';
import styles from '../../features/learn/Learn.module.css';

const REPO_URL = 'https://github.com/hjulaxel/go-in-row';
const ART: SetupSpec = { size: 5, black: 'B2 C3 D4 B4', white: 'C2 D3 C4 E5' };

/** The same small position in each version's look, so the boards can be compared down the timeline. */
const ERA_POSITION: SetupSpec = { size: 9, black: 'C3 D4 E5 E3 F6', white: 'D5 E4 F4 D3 G7' };

interface TimelineEvent {
  /** v1, v2, … */
  version: string;
  when: string;
  title: string;
  /** Who made this version. */
  by: string;
  text: ReactNode;
  /** Steps within this version, oldest first. */
  milestones?: { when: string; text: ReactNode }[];
  /** The board design that copies this version's look, if there is one. */
  theme?: BoardTheme;
}

const TIMELINE: TimelineEvent[] = [
  {
    version: 'v1',
    when: 'October 2020',
    title: 'Gå i rad',
    by: 'Axel Hagerud',
    text: (
      <>
        The first version, written in Python with pygame: two players taking turns at one computer on a 13×13 board. The rules were
        already the ones you play today: five in a row wins, surrounded stones are captured, ko and suicide are not allowed, and a move
        that makes five wins even if it would otherwise be suicide.
      </>
    ),
    theme: 'legacy2020',
  },
  {
    version: 'v2',
    when: '2021–2022',
    title: 'Gå i rad 2.0',
    by: 'Axel Hagerud',
    text: (
      <>
        A rewrite with tkinter, and a computer to play against. It chose a random legal move but never missed a win or a capture. A clock
        timed every game, the fastest wins went on a best-times list, and the board could be any size from 5×5 to 19×19.
      </>
    ),
    theme: 'legacy2021',
  },
  {
    version: 'v3',
    when: 'January 2023',
    title: 'Go In Row, in Java',
    by: 'Axel Hagerud and Erik Edblom',
    text: (
      <>
        A desktop program and a game server for it to connect to, and the first version with the English name. You logged in, posted a
        challenge or accepted someone else’s, and played on a 13×13 board. You could resign, offer a draw or ask to undo a move, and
        wins and losses counted towards an Elo rating.
      </>
    ),
    theme: 'legacy2023',
  },
  {
    version: 'v4',
    when: 'January 2026',
    title: 'Go in Row',
    by: 'Axel Hagerud and Erik Edblom',
    text: <>The first version in the browser, and the first to be vibe-coded: written mostly with AI coding assistants.</>,
    milestones: [
      {
        when: 'January',
        text: <>It goes live on 24 January, and Erik writes its first bots: a minimax search and a reinforcement-learning experiment.</>,
      },
      {
        when: 'March–April',
        text: <>Stronger bots: a second one from Erik, and a setup for playing a neural network against an alpha-beta search.</>,
      },
      {
        when: 'July',
        text: <>A flat redesign inspired by Lichess and OGS, with resign, draw offers and takebacks. The source is published under the MIT license.</>,
      },
    ],
    theme: 'legacy2026',
  },
  {
    version: 'v5',
    when: 'December 2026',
    title: 'Go in Row, rewritten',
    by: 'Axel Hagerud and Erik Edblom',
    text: (
      <>
        A complete rewrite, and the version you are using now: accounts and ratings, a live lobby, real-time and correspondence games,
        friends and notifications, an analysis board with a local engine, these learning pages, and Goirator.
      </>
    ),
    theme: 'wood',
  },
];

export default function About() {
  usePageTitle('About');
  return (
    <div className="page-narrow">
      <Crumbs items={[{ label: 'Learn', to: '/learn' }, { label: 'About' }]} />
      <article className="box box-pad prose">
        <div className={styles.aboutHead}>
          <MiniDiagram setup={ART} className={styles.aboutArt} />
          <div>
            <h1>
              About Go in Row <span className={`badge badge-casual ${styles.version}`}>v5</span>
            </h1>
            <p className="muted">A small board game with a twist, played online.</p>
          </div>
        </div>

        <h2>The game</h2>
        <p>
          Go in Row is an original game created by Axel Hagerud and Erik Edblom. It takes the goal of <strong>five in a row</strong> and adds
          the capturing rule of <strong>Go</strong>: surround a stone or group and it leaves the board.
        </p>

        <h2>Inspirations</h2>
        <ul>
          <li>
            <strong>Go</strong> — the ancient game of surrounding territory, for liberties, captures and ko.
          </li>
          <li>
            <strong>Gomoku</strong> (five in a row) — for the race to five and the art of threats and blocks.
          </li>
        </ul>

        <h2>Timeline</h2>
        <p>
          The boards show each version as it looked. You can play on the old ones too: they are the Legacy boards under{' '}
          <Link to="/settings">Settings</Link>.
        </p>
        <ol className={styles.timeline}>
          {TIMELINE.map((e) => (
            <li key={e.version} className={styles.event}>
              <div className={styles.eventBody}>
                <p className={styles.when}>{e.when}</p>
                <h3 className={styles.eventTitle}>
                  {e.version}: {e.title}
                </h3>
                <p className={styles.eventBy}>By {e.by}</p>
                <p>{e.text}</p>
                {e.milestones && (
                  <ul className={styles.milestones}>
                    {e.milestones.map((m) => (
                      <li key={m.when}>
                        <strong>{m.when}:</strong> {m.text}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              {e.theme && <MiniDiagram setup={ERA_POSITION} theme={e.theme} className={styles.eventArt} />}
            </li>
          ))}
        </ol>

        <h2>Goirator</h2>
        <p>
          Goirator is Go in Row’s own neural network. It learned the game by playing 4.66 million games against itself, and before each move
          it combines what the network suggests with a search through the most promising replies. The name is as old as the game: the first
          two versions were kept in folders called Gåirator 1.0 and 2.0.
        </p>
        <p>
          It comes in four strengths, each taken from a later point in its training: <strong>Goirator-nano</strong>,{' '}
          <strong>Goirator-micro</strong>, <strong>Goirator-mini</strong> and the full <strong>Goirator</strong>, one of the two strongest
          bots on the site. <Link to="/?computer=Goirator">Play against it</Link>, or see{' '}
          <Link to="/@/Goirator">its rating and games</Link>.
        </p>

        <h2>Open source</h2>
        <p>
          Go in Row is free software under the MIT license. The source code is on{' '}
          <a href={REPO_URL} target="_blank" rel="noreferrer">
            GitHub
          </a>
          . Bug reports, ideas and contributions are very welcome — please{' '}
          <a href={`${REPO_URL}/issues`} target="_blank" rel="noreferrer">
            open an issue
          </a>
          .
        </p>
      </article>
    </div>
  );
}
