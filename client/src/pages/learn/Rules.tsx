/**
 * /learn/rules — the complete rules with diagrams. Every diagram comes from
 * features/learn/ruleDiagrams.ts, which is checked against the engine.
 */
import { useEffect } from 'react';
import { Link, useLocation } from 'react-router-dom';
import {
  BOARD_SIZE,
  CORRESPONDENCE_DAYS_CHOICES,
  FIRST_MOVE_SECONDS,
  formatRecord,
  formatTimeControl,
  PROVISIONAL_RD,
  REALTIME_PRESETS,
  WIN_LENGTH,
} from '@gir/shared';
import { Crumbs } from '../../features/learn/Crumbs';
import { Diagram, DiagramRow } from '../../features/learn/Diagram';
import { EXAMPLE_GAME, RULE_DIAGRAMS as D } from '../../features/learn/ruleDiagrams';
import { usePageTitle } from '../../features/learn/usePageTitle';
import styles from '../../features/learn/Learn.module.css';

const SECTIONS = [
  { id: 'board', title: 'The board' },
  { id: 'winning', title: 'Winning: five in a row' },
  { id: 'liberties', title: 'Liberties' },
  { id: 'capturing', title: 'Capturing' },
  { id: 'suicide', title: 'No suicide' },
  { id: 'five-exception', title: 'Five always counts' },
  { id: 'ko', title: 'Ko' },
  { id: 'strategy', title: 'Captures break lines' },
  { id: 'draws', title: 'Draws' },
  { id: 'time', title: 'Time controls' },
  { id: 'game', title: 'Starting and ending a game' },
  { id: 'ratings', title: 'Ratings' },
  { id: 'notation', title: 'Notation' },
] as const;

const presets = REALTIME_PRESETS.map((p) => formatTimeControl({ kind: 'realtime', ...p })).join(', ');
const days = CORRESPONDENCE_DAYS_CHOICES.join(', ');
const exampleRecord = formatRecord(EXAMPLE_GAME).trim();

export default function Rules() {
  usePageTitle('Rules');
  const { hash } = useLocation();
  // Router navigation doesn't scroll to #anchors by itself (e.g. /learn/rules#notation).
  useEffect(() => {
    if (!hash) return;
    document.getElementById(decodeURIComponent(hash.slice(1)))?.scrollIntoView();
  }, [hash]);
  return (
    <div className="page">
      <Crumbs items={[{ label: 'Learn', to: '/learn' }, { label: 'Rules' }]} />
      <div className={styles.rulesLayout}>
        <nav className={`box ${styles.toc}`} aria-label="Contents">
          <h2>Contents</h2>
          <ol>
            {SECTIONS.map((s) => (
              <li key={s.id}>
                <a href={`#${s.id}`}>{s.title}</a>
              </li>
            ))}
          </ol>
        </nav>

        <article className={`box box-pad prose ${styles.rules}`}>
          <h1>Rules of Go in Row</h1>
          <p>
            Go in Row combines two classic games. As in <strong>Gomoku</strong>, you win by making five in a row. As in <strong>Go</strong>,
            stones that are surrounded are captured. The two ideas meet in one rule of thumb: <em>a capture can break a line</em>. Prefer
            learning by doing? Try the <Link to="/learn/tutorial">interactive tutorial</Link>.
          </p>

          <section id="board">
            <h2>The board</h2>
            <p>
              The game is played on the intersections of a {BOARD_SIZE}×{BOARD_SIZE} grid. Black plays first, then the players alternate,
              placing one stone of their color on any empty point. Stones never move — they stay until the end of the game unless they are
              captured. There is no passing.
            </p>
            <p>
              Points are named by column and row: columns <strong>A–N</strong> from left to right (the letter <strong>I</strong> is skipped
              so it can’t be confused with J or 1) and rows <strong>1–{BOARD_SIZE}</strong> counted from the bottom. A1 is the bottom-left
              corner, N13 the top-right, G7 the centre.
            </p>
            <Diagram
              {...D.coordinates}
              className={`${styles.diagramSolo} ${styles.diagramWide}`}
              caption="A black stone on K10 (column K, tenth row from the bottom) and a white stone on C3."
              alt="Full 13 by 13 board with a black stone on K10 and a white stone on C3."
            />
            <p>
              The smaller diagrams below are 7×7 and 9×9 practice boards, so their edges and corners (such as A7 or G1) are those of the
              small board. The rules are exactly the same on the full {BOARD_SIZE}×{BOARD_SIZE} board.
            </p>
          </section>

          <section id="winning">
            <h2>Winning: five in a row</h2>
            <p>
              The first player to get <strong>{WIN_LENGTH} or more</strong> of their stones in an unbroken line — horizontally, vertically or
              diagonally — wins immediately. Six or more in a row also wins.
            </p>
            <DiagramRow>
              <Diagram {...D.fiveAcross} caption="Black wins with five across." alt="Black stones B4 to F4 form five in a row." />
              <Diagram {...D.fiveDiagonal} caption="White wins with five on a diagonal." alt="White stones from B6 to F2 form a diagonal five." />
            </DiagramRow>
          </section>

          <section id="liberties">
            <h2>Liberties</h2>
            <p>
              The empty points directly next to a stone — up, down, left and right — are its <strong>liberties</strong>. Diagonal points are
              not liberties. A stone in the middle has four, on the edge three, and in the corner only two.
            </p>
            <p>
              Stones of the same color that are next to each other along the lines form a <strong>group</strong>. A group shares all its
              liberties. Stones that only touch diagonally are not connected.
            </p>
            <DiagramRow>
              <Diagram
                {...D.liberties}
                caption="Liberties (dots): four in the middle, three on the edge, two in the corner."
                alt="Black stones on D4, D1 and A7 with their liberties marked: four, three and two."
              />
              <Diagram
                {...D.groupLiberties}
                caption="C4 and D4 form one group with six liberties. E2 and F3 only touch diagonally: two separate stones."
                alt="A two-stone black group on C4 and D4 with six liberties marked, and two diagonal black stones on E2 and F3."
              />
            </DiagramRow>
          </section>

          <section id="capturing">
            <h2>Capturing</h2>
            <p>
              When a move fills the <strong>last liberty</strong> of one or more enemy groups, those groups are captured and removed from the
              board. Each player’s number of captured stones is shown during the game, but captures don’t score points by themselves —
              they matter because of what they do to the lines on the board.
            </p>
            <DiagramRow>
              <Diagram {...D.captureBefore} caption="White’s stone on D4 has one liberty left (circled)." alt="White stone on D4 with black stones below, left and right; D5 is circled." />
              <Diagram {...D.captureAfter} caption="Black plays D5 and captures it." alt="Black has played D5; the white stone on D4 is removed." />
            </DiagramRow>
            <DiagramRow>
              <Diagram {...D.groupBefore} caption="A group is captured as a whole: these four white stones share one liberty, D6." alt="Four white stones in a square surrounded by black, with only D6 free." />
              <Diagram {...D.groupAfter} caption="Black fills it and all four are removed." alt="Black has played D6; the four white stones are removed." />
            </DiagramRow>
            <p>Stones on the edge and in the corner have fewer liberties, so they are captured more easily.</p>
            <Diagram
              {...D.edges}
              className={styles.diagramSolo}
              caption="Black captures the edge stone D1 by playing a, and the corner stone A7 by playing b."
              alt="White stone on D1 between two black stones, and a white stone in the A7 corner next to a black stone. Points a on D2 and b on A6."
            />
          </section>

          <section id="suicide">
            <h2>No suicide</h2>
            <p>
              You may not play a stone that would leave its own group without liberties. Such a move is called suicide and is illegal.
            </p>
            <p>
              Captures are resolved first, though: if your move takes the last liberty of enemy stones, they are removed, your stone gains
              liberties, and the move is legal.
            </p>
            <DiagramRow>
              <Diagram {...D.suicide} caption="Black may not play at ✕: the stone would have no liberties and captures nothing." alt="Point D4 surrounded by four white stones that each have other liberties; D4 is crossed out." />
              <Diagram {...D.suicideCaptures} caption="Here Black may play the circled point: it captures all four white stones." alt="Point D4 surrounded by four white stones, each of them surrounded by black; D4 is circled." />
            </DiagramRow>
          </section>

          <section id="five-exception">
            <h2>Five always counts</h2>
            <p>
              A move that completes five in a row is <strong>always legal and wins</strong> — even if the stone would have no liberties and
              captures nothing.
            </p>
            <Diagram
              {...D.fiveWithoutLiberties}
              className={styles.diagramSolo}
              caption="Black’s last stone on F6 has no liberties, but it completes five on the diagonal: Black wins."
              alt="Black diagonal from B2 to F6. The stone on F6 is surrounded by four white stones."
            />
          </section>

          <section id="ko">
            <h2>Ko</h2>
            <p>
              Sometimes a single stone captures a single stone and could be captured straight back, repeating the position forever. To prevent
              this, the immediate recapture is forbidden. Precisely: if a move captures exactly one stone, and the capturing stone is alone and
              its only liberty is the point it just captured, the opponent may not play on that point on their very next move.
            </p>
            <p>
              The ban lasts one move — and it applies even if retaking would complete five. Play somewhere else (ideally a threat your
              opponent must answer); after that, retaking is allowed again if the shape is still there.
            </p>
            <DiagramRow>
              <Diagram {...D.koBefore} caption="White can capture the black stone on D5 by playing the circled point E5…" alt="Ko shape: white to play at E5 to capture the black stone on D5." />
              <Diagram {...D.koAfter} caption="…but then Black may not retake at once on D5 (the square)." alt="White has captured with E5. D5 is marked with a square: Black may not play there this turn." />
            </DiagramRow>
          </section>

          <section id="strategy">
            <h2>Captures break lines</h2>
            <p>
              This is the heart of Go in Row. A captured stone leaves the board, and any line it was part of is broken. A four that looks
              unstoppable can be defused by capturing one of its stones — and a hole surrounded by enemy stones can’t simply be refilled, because
              that would be suicide (unless it makes five).
            </p>
            <p className={styles.keyIdea}>
              Diagonal lines are fragile: their stones don’t touch along the lines, so each one can be captured on its own. Straight lines are
              solid groups and much harder to capture.
            </p>
            <DiagramRow>
              <Diagram {...D.breakBefore} caption="White’s open four threatens five at both ✕. Blocking one end loses — but E5 has a single liberty." alt="White diagonal C3 to F6 with both ends marked. The white stone on E5 is surrounded on three sides; F5 is circled." />
              <Diagram {...D.breakAfter} caption="Black captures E5 with F5. The line is broken and White can’t play back on E5." alt="Black has played F5 and captured E5; White's diagonal is broken." />
            </DiagramRow>
          </section>

          <section id="draws">
            <h2>Draws</h2>
            <ul>
              <li>
                <strong>Agreement:</strong> either player may offer a draw. The offer stands until the opponent accepts, declines or makes a move.
              </li>
              <li>
                <strong>No legal move:</strong> if the player to move has no legal move at all (the board is practically full), the game is
                drawn.
              </li>
            </ul>
          </section>

          <section id="time">
            <h2>Time controls</h2>
            <dl className={styles.defs}>
              <dt>Real time</dt>
              <dd>
                Each player has a clock with a starting time and an increment added after every move (written as minutes + seconds, e.g.{' '}
                {presets}). Clocks start only after both players have made their first move. If your clock runs out, you lose on time.
                Games are grouped as blitz, rapid or classical by their expected length.
              </dd>
              <dt>Correspondence</dt>
              <dd>
                For slow games over several days: you have a fixed number of days for each move ({days} days). Come back whenever it’s your
                turn — you’ll get a notification. Missing the deadline loses the game on time.
              </dd>
              <dt>Unlimited</dt>
              <dd>
                No clock at all, ideal for friendly games and games against the computer. If the player to move doesn’t play for 3 days, they
                lose on time.
              </dd>
            </dl>
          </section>

          <section id="game">
            <h2>Starting and ending a game</h2>
            <ul>
              <li>
                <strong>First move:</strong> in real-time games each player has {FIRST_MOVE_SECONDS} seconds for their first move, otherwise
                the game is aborted. In correspondence and unlimited games, a game that times out before both players have moved is aborted
                as well.
              </li>
              <li>
                <strong>Abort and resign:</strong> until both players have made a move, either one can abort the game — it then doesn’t count
                at all. After that, you can resign at any time.
              </li>
              <li>
                <strong>Takebacks:</strong> you can ask your opponent to take back your last move. If they accept, it is undone (together
                with their reply, if they already made one). Clocks are not restored.
              </li>
              <li>
                <strong>Leaving:</strong> if your opponent leaves a real-time or unlimited game and doesn’t come back within 30 seconds
                (blitz), 60 seconds (slower games) or 2 minutes (unlimited), you can claim the win. If fewer than two moves were played, the
                game is aborted instead. Correspondence games don’t need you to stay.
              </li>
              <li>
                <strong>Rematch:</strong> after a game either player can offer a rematch with colors swapped.
              </li>
            </ul>
          </section>

          <section id="ratings">
            <h2>Ratings</h2>
            <p>
              Every player has one rating, calculated with the <strong>Glicko-2</strong> system. Everyone starts at 1500. Beating a stronger
              player gains more points than beating a weaker one, and your rating moves faster while the system is still unsure about you.
            </p>
            <p>
              While a rating is uncertain (rating deviation above {PROVISIONAL_RD}) it is <strong>provisional</strong> and shown with a
              question mark, like <strong>1500?</strong>. The question mark usually disappears after 10 to 20 rated games.
            </p>
            <p>
              Only <strong>rated</strong> games change ratings, and rated games need two players with accounts — computer players count.
              Casual games and aborted games never change ratings. Guests can play casual games; <Link to="/signup">create an account</Link>{' '}
              to play rated and correspondence games.
            </p>
          </section>

          <section id="notation">
            <h2>Notation</h2>
            <p>
              Moves are written as coordinates (<strong>G7</strong>, <strong>K10</strong>), numbered in pairs — Black’s move first. A game
              record lists some information in brackets, then the moves and the result:
            </p>
            <pre className={styles.record} aria-label="Example game record">
              {exampleRecord}
            </pre>
            <p>
              Results: <code>B+F</code> / <code>W+F</code> five in a row, <code>+R</code> resignation, <code>+T</code> time,{' '}
              <code>+A</code> opponent left, <code>D</code> draw and <code>*</code> unfinished. You can paste a record into the{' '}
              <Link to="/analysis">analysis board</Link> to replay it.
            </p>
          </section>
        </article>
      </div>
    </div>
  );
}
