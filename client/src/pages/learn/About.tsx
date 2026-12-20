/** /about — what Go in Row is, where it comes from, and the code behind it. */
import { Link } from 'react-router-dom';
import { Crumbs } from '../../features/learn/Crumbs';
import { MiniDiagram } from '../../features/learn/MiniDiagram';
import type { SetupSpec } from '../../features/learn/setup';
import { usePageTitle } from '../../features/learn/usePageTitle';
import styles from '../../features/learn/Learn.module.css';

const REPO_URL = 'https://github.com/hjulaxel/go-in-row';
const ART: SetupSpec = { size: 5, black: 'B2 C3 D4 B4', white: 'C2 D3 C4 E5' };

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
          Go in Row is an original game created by the author of this site. It takes the goal of <strong>five in a row</strong> and adds the
          capturing rule of <strong>Go</strong>: surround a stone or group and it leaves the board. Lines can be broken, holes can’t always be
          refilled, and an “unstoppable” four can suddenly collapse. The rules fit on a single page — read them{' '}
          <Link to="/learn/rules">here</Link>, or learn by playing in the <Link to="/learn/tutorial">tutorial</Link>.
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

        <h2>Version 2</h2>
        <p>
          This is a complete rewrite of the original site: accounts and ratings, a live lobby, real-time and correspondence games, friends and
          notifications, an analysis board with a local engine, and these learning pages. Because the community is small, a few computer players
          (always marked <span className="badge badge-bot">Bot</span>) keep the lobby busy so there is always someone to play.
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
