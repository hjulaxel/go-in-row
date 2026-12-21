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
    when: '2026',
    title: 'Go in Row',
    by: 'Axel Hagerud and Erik Edblom',
    text: <>The fourth version is vibe-coded: written mostly with AI coding assistants, and played in the browser.</>,
    milestones: [
      {
        when: 'January',
        text: <>The first web version goes live on 24 January, and Erik writes its first bots: a minimax search and a reinforcement-learning experiment.</>,
      },
      {
        when: 'March–April',
        text: <>Stronger bots: a second one from Erik, an engine based on KataGomo, and a setup for playing a neural network against an alpha-beta search.</>,
      },
      {
        when: 'July',
        text: <>A flat redesign inspired by Lichess and OGS, with resign, draw offers and takebacks. The source is published under the MIT license.</>,
      },
      {
        when: 'December',
        text: (
          <>
            Version 2, a complete rewrite: accounts and ratings, a live lobby, real-time and correspondence games, friends and notifications,
            an analysis board with a local engine, and these learning pages. Because the community is small, a few computer players (always
            marked <span className="badge badge-bot">Bot</span>) keep the lobby busy so there is always someone to play.
          </>
        ),
      },
    ],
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
              About Go in Row <span className={`badge badge-casual ${styles.version}`}>Version 2</span>
            </h1>
            <p className="muted">A small board game with a twist, played online.</p>
          </div>
        </div>

        <h2>The game</h2>
        <p>
          Go in Row is an original game created by Axel Hagerud and Erik Edblom. Axel made the first two versions, and from the third on they
          have made it together. It takes the goal of <strong>five in a row</strong> and adds the capturing rule of <strong>Go</strong>:
          surround a stone or group and it leaves the board. Lines can be broken, holes can’t always be refilled, and an “unstoppable” four
          can suddenly collapse. The rules fit on a single page — read them <Link to="/learn/rules">here</Link>, or learn by playing in the{' '}
          <Link to="/learn/tutorial">tutorial</Link>.
        </p>

        <h2>Inspirations</h2>
        <ul>
          <li>
            <strong>Go</strong> — the ancient game of surrounding territory, for liberties, captures and ko.
          </li>
          <li>
            <strong>Gomoku</strong> (five in a row) — for the race to five and the art of threats and blocks.
          </li>
          <li>
            <strong>Lichess</strong> — the free, open-source chess server whose clean design and player-first spirit this site follows, and
            online Go servers for ideas like correspondence play and analysis tools.
          </li>
        </ul>

        <h2>Timeline</h2>
        <p>
          The boards show each version as it looked. You can play on the old ones too: they are the Legacy boards under{' '}
          <Link to="/settings">Settings</Link>.
        </p>
        <ol className={styles.timeline}>
          {TIMELINE.map((e) => (
            <li key={e.when} className={styles.event}>
              <div className={styles.eventBody}>
                <p className={styles.when}>{e.when}</p>
                <h3 className={styles.eventTitle}>{e.title}</h3>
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
