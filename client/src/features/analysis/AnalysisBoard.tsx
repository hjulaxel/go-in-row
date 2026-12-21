/**
 * The analysis board: a move tree with variations, a local engine, a threat
 * overlay, an edit mode for hand-made positions, and record import/export.
 *
 * Remount (via `key`) to load a different game or link.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import {
  formatTimeControl,
  ILLEGAL_MESSAGES,
  isLegal,
  resultToken,
  stoneOf,
  toCoord,
  type GameView,
  type Position,
  type PublicUser,
} from '@gir/shared';
import { Board } from '../../components/board/Board';
import { useToast } from '../../components/ui/Toast';
import { resultSentence, scoreLine } from '../../lib/format';
import { playSound } from '../../lib/sound';
import { usePreferences } from '../../state/session';
import { setupProblems } from '../learn/setup';
import { usePageTitle } from '../learn/usePageTitle';
import { pointFromEvent } from './boardPoint';
import { EnginePanel } from './EnginePanel';
import { evalView, outcomeView } from './evaluation';
import { EvalBar } from './EvalBar';
import { GameHeader, ImportedHeader } from './GameHeader';
import { IconFirst, IconLast, IconMenu, IconNext, IconPrev } from './icons';
import { MoveInput } from './MoveInput';
import { MoveList, type MoveMark } from './MoveList';
import { MoveMenu } from './MoveMenu';
import { RecordPanel } from './RecordPanel';
import { rootFromSetup, type AnalysisStart } from './record';
import { blackChances, positionScore, reviewMoves } from './review';
import { ReviewPanel } from './ReviewPanel';
import { applyTool, SetupPanel, type SetupDraft } from './SetupPanel';
import { NO_THREATS, threatOverlay, threatsOf, type Threats } from './threats';
import {
  createTree,
  deleteAt,
  extendToEnd,
  isMainline,
  isPrefix,
  mainlinePath,
  moveNumbering,
  nodeAt,
  nodesAlong,
  pathKey,
  playAt,
  playLine,
  promote,
  samePath,
  treeFromMoves,
  type Path,
  type TreeNode,
} from './tree';
import { useEngine } from './useEngine';
import { useReview } from './useReview';
import { useStoredFlag } from './useStoredFlag';
import styles from './Analysis.module.css';

interface TreeState {
  root: TreeNode;
  path: Path;
}

function initialTree(start: AnalysisStart): TreeState {
  const { root, path } = treeFromMoves(start.start, start.moves);
  return { root, path: start.ply === null ? path : path.slice(0, start.ply) };
}

const playerName = (u: PublicUser) => (u.isGuest ? 'Anonymous' : u.username);
const sameMoves = (a: Path, coords: readonly string[]) => a.length === coords.length && a.every((m, i) => toCoord(m) === coords[i]);

function soundFor(pos: Position): 'end' | 'capture' | 'move' {
  return pos.outcome ? 'end' : pos.lastCaptured.length ? 'capture' : 'move';
}

const NO_MOVES: readonly number[] = [];

export function AnalysisBoard(props: {
  initial: AnalysisStart;
  game?: GameView | null;
  /** Start the game review on opening (when it isn't stored already). */
  autoReview?: boolean;
}) {
  const prefs = usePreferences();
  const toast = useToast();

  const [tree, setTreeState] = useState<TreeState>(() => initialTree(props.initial));
  // Latest tree for event handlers, updated synchronously so rapid clicks never act on stale state.
  const treeRef = useRef(tree);
  const setTree = useCallback((t: TreeState) => {
    treeRef.current = t;
    setTreeState(t);
  }, []);

  const [game, setGame] = useState<GameView | null>(props.game ?? null);
  const [tags, setTags] = useState<Record<string, string>>(props.initial.tags);
  const [notice, setNotice] = useState<string | null>(props.initial.warning);
  const [illegal, setIllegal] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ path: Path; at: { x: number; y: number } } | null>(null);
  const [edit, setEdit] = useState<SetupDraft | null>(null);
  const [engineOn, setEngineOn] = useStoredFlag('gir.analysis.engine', false);
  const [showThreats, setShowThreats] = useStoredFlag('gir.analysis.threats', false);
  const [showNumbers, setShowNumbers] = useStoredFlag('gir.analysis.numbers', false);

  const { root, path } = tree;
  const nodes = useMemo(() => nodesAlong(root, path), [root, path]);
  const node = nodes[nodes.length - 1];
  const pos = node.position;
  const size = pos.size;
  const rootToMove = root.position.toMove;
  const line = useMemo(() => extendToEnd(root, path), [root, path]);

  const engine = useEngine(pos, engineOn && !edit);
  const freshResult = engine.position === pos ? engine.result : null;
  const barResult = pos.outcome
    ? outcomeView(pos.outcome.winner)
    : engine.result && engine.position
      ? evalView(engine.result.score, engine.position.toMove)
      : null;
  const barStale = !pos.outcome && !freshResult;

  // Game review: only for a finished game loaded from the server, on its own moves.
  const reviewable = !!game && game.status === 'finished' && props.initial.moves.length >= 2;
  const review = useReview(reviewable ? game!.id : null, reviewable ? props.initial.moves : NO_MOVES, !!props.autoReview);
  const reviewed = useMemo(() => reviewMoves(review.positions, review.moves, review.evals), [review.positions, review.moves, review.evals]);
  const reviewMarks = useMemo(() => {
    const out = new Map<string, MoveMark>();
    for (const m of reviewed) if (m.judgement) out.set(pathKey(review.moves.slice(0, m.ply)), { glyph: m.judgement.glyph, kind: m.judgement.kind });
    return out;
  }, [reviewed, review.moves]);
  const chances = useMemo(() => blackChances(review.positions, review.evals), [review.positions, review.evals]);
  const reviewTips = useMemo(
    () =>
      review.positions.map((p, k) => {
        const e = review.evals[k];
        const s = e ? positionScore(e) : null;
        const score = p.outcome ? outcomeView(p.outcome.winner).text : s !== null ? evalView(s, p.toMove).text : '…';
        if (k === 0) return `Start · ${score}`;
        const { number, color } = moveNumbering(k, 'black');
        return `${number}${color === 'black' ? '.' : '…'} ${toCoord(review.moves[k - 1], size)} · ${score}`;
      }),
    [review.positions, review.evals, review.moves, size],
  );
  const reviewPly = reviewable && isPrefix(path, review.moves) ? path.length : null;
  const judged = reviewPly ? (reviewed[reviewPly - 1]?.judgement ?? null) : null;

  usePageTitle(game ? `Analysis: ${playerName(game.black.user)} vs ${playerName(game.white.user)}` : 'Analysis board');

  // Illegal-move messages fade after a few seconds.
  useEffect(() => {
    if (!illegal) return;
    const t = setTimeout(() => setIllegal(null), 3500);
    return () => clearTimeout(t);
  }, [illegal]);

  /* ---------------- tree actions ---------------- */

  const goto = useCallback(
    (p: Path) => {
      const t = treeRef.current;
      if (!nodeAt(t.root, p) || samePath(p, t.path)) return;
      setTree({ ...t, path: p });
      setIllegal(null);
    },
    [setTree],
  );

  /** Go to the position after `ply` moves of the reviewed game, putting its moves back if they were deleted. */
  const gotoPly = useCallback(
    (ply: number) => {
      const target = review.moves.slice(0, ply);
      const t = treeRef.current;
      if (nodeAt(t.root, target)) {
        goto(target);
        return;
      }
      const r = playLine(t.root, [], target);
      setTree({ root: r.root, path: r.path });
    },
    [goto, review.moves, setTree],
  );

  const navigate = useCallback(
    (dir: 'first' | 'prev' | 'next' | 'last') => {
      const t = treeRef.current;
      let p: Path = t.path;
      if (dir === 'first') p = [];
      else if (dir === 'prev') p = t.path.slice(0, -1);
      else if (dir === 'last') p = extendToEnd(t.root, t.path);
      else {
        const n = nodeAt(t.root, t.path);
        if (n?.children.length) {
          p = [...t.path, n.children[0].move!];
          playSound(soundFor(n.children[0].position));
        }
      }
      if (!samePath(p, t.path)) {
        setTree({ ...t, path: p });
        setIllegal(null);
      }
    },
    [setTree],
  );

  const playMove = useCallback(
    (idx: number): string | void => {
      const t = treeRef.current;
      const r = playAt(t.root, t.path, idx);
      if (!r.ok) {
        const msg = ILLEGAL_MESSAGES[r.reason];
        setIllegal(msg);
        playSound('error');
        return msg;
      }
      setTree({ root: r.root, path: r.path });
      setIllegal(null);
      playSound(soundFor(nodeAt(r.root, r.path)!.position));
    },
    [setTree],
  );

  const playMoves = useCallback(
    (moves: number[]) => {
      const t = treeRef.current;
      const r = playLine(t.root, t.path, moves);
      if (!r.played) return;
      setTree({ root: r.root, path: r.path });
      playSound(soundFor(nodeAt(r.root, r.path)!.position));
    },
    [setTree],
  );

  const promoteAt = useCallback(
    (p: Path, toMainline: boolean) => {
      const t = treeRef.current;
      setTree({ root: promote(t.root, p, toMainline), path: t.path });
    },
    [setTree],
  );

  const deleteFrom = useCallback(
    (p: Path) => {
      const t = treeRef.current;
      if (!p.length) return;
      setTree({ root: deleteAt(t.root, p), path: isPrefix(p, t.path) ? p.slice(0, -1) : t.path });
    },
    [setTree],
  );

  const openMenu = useCallback((p: Path, at: { x: number; y: number }) => setMenu({ path: p, at }), []);
  const closeMenu = useCallback(() => setMenu(null), []);

  const loadStart = useCallback(
    (start: AnalysisStart) => {
      setTree(initialTree(start));
      setGame(null);
      setTags(start.tags);
      setNotice(start.warning);
      setEdit(null);
      setMenu(null);
    },
    [setTree],
  );

  /* ---------------- edit mode ---------------- */

  const startEdit = () => {
    setMenu(null);
    setIllegal(null);
    setEdit({ board: pos.board.slice(), toMove: pos.outcome ? 'black' : pos.toMove, tool: 'black' });
  };

  const editProblems = useMemo(() => (edit ? setupProblems(edit.board, size) : []), [edit, size]);

  const finishEdit = () => {
    if (!edit || editProblems.length) return;
    const black: number[] = [];
    const white: number[] = [];
    edit.board.forEach((s, i) => {
      if (s === 1) black.push(i);
      else if (s === 2) white.push(i);
    });
    const start = rootFromSetup({ black, white, toMove: edit.toMove }, size);
    setTree({ root: createTree(start), path: [] });
    setGame(null);
    setTags({});
    setNotice(null);
    setEdit(null);
    if (start.outcome) toast({ title: 'No legal moves', body: `${edit.toMove === 'black' ? 'Black' : 'White'} has no legal move in this position.`, kind: 'info' });
  };

  const onEditClick = (e: MouseEvent<HTMLDivElement>, erase: boolean) => {
    if (!edit) return;
    const idx = pointFromEvent(e, size);
    if (idx === null) return;
    if (erase) e.preventDefault();
    setEdit((d) => (d ? applyTool(d, idx, erase) : d));
  };

  /* ---------------- keyboard ---------------- */

  const shortcuts = useRef({ navigate, engineOn, setEngineOn, showThreats, setShowThreats, blocked: false });
  shortcuts.current = { navigate, engineOn, setEngineOn, showThreats, setShowThreats, blocked: !!menu || !!edit };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
      const el = e.target as HTMLElement | null;
      if (el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))) return;
      const s = shortcuts.current;
      if (s.blocked || document.querySelector('[role="dialog"]')) return;
      switch (e.key) {
        case 'ArrowLeft':
          s.navigate('prev');
          break;
        case 'ArrowRight':
          s.navigate('next');
          break;
        case 'ArrowUp':
        case 'Home':
          s.navigate('first');
          break;
        case 'ArrowDown':
        case 'End':
          s.navigate('last');
          break;
        case 'l':
        case 'L':
          s.setEngineOn(!s.engineOn);
          break;
        case 't':
        case 'T':
          s.setShowThreats(!s.showThreats);
          break;
        default:
          return;
      }
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  /* ---------------- derived view data ---------------- */

  const threats: Threats = useMemo(() => (showThreats && !edit ? threatsOf(pos) : NO_THREATS), [pos, showThreats, edit]);
  const overlay = useMemo(() => threatOverlay(threats), [threats]);

  const numbers = useMemo(() => {
    if (!showNumbers) return null;
    const m = new Map<number, number>();
    for (const n of nodes.slice(1)) m.set(n.move!, n.position.ply);
    return m;
  }, [nodes, showNumbers]);

  const parentBoard = nodes.length > 1 ? nodes[nodes.length - 2].position.board : null;
  const fading = parentBoard && pos.lastCaptured.length ? pos.lastCaptured.map((idx) => ({ idx, stone: parentBoard[idx] as 1 | 2 })) : undefined;
  const hints = useMemo(() => {
    if (edit) return undefined;
    const out: { idx: number; color: string }[] = [];
    // The review's better move for the move just played.
    if (judged?.better != null && pos.board[judged.better] === 0) out.push({ idx: judged.better, color: 'var(--good)' });
    if (engineOn && freshResult?.best != null && !pos.outcome && freshResult.best !== judged?.better) out.push({ idx: freshResult.best, color: 'var(--accent)' });
    return out.length ? out : undefined;
  }, [edit, judged, pos, engineOn, freshResult]);

  const mainResult = useMemo(() => {
    const ml = mainlinePath(root);
    const last = nodeAt(root, ml)!.position;
    if (last.outcome) {
      const w = last.outcome.winner;
      return w ? `${w === 'black' ? '1–0' : '0–1'} · ${w === 'black' ? 'Black' : 'White'} wins with five in a row` : '½–½ · Draw — no legal moves';
    }
    if (game && game.status !== 'active' && sameMoves(ml, game.moves)) return `${scoreLine(game)} · ${resultSentence(game)}`;
    return null;
  }, [root, game]);

  const exportTags = useMemo((): Record<string, string> => {
    const end = nodeAt(root, line)!.position;
    let result = '*';
    if (end.outcome) result = resultToken(end.outcome.winner, 'five', true);
    else if (game && sameMoves(line, game.moves)) result = resultToken(game.winner, game.endReason, game.status === 'finished');
    if (game) {
      return {
        Event: game.rated ? 'Rated game' : 'Casual game',
        Site: `${window.location.origin}/game/${game.id}`,
        Date: game.createdAt.slice(0, 10).replace(/-/g, '.'),
        Black: playerName(game.black.user),
        White: playerName(game.white.user),
        TimeControl: formatTimeControl(game.timeControl),
        Result: result,
      };
    }
    const keep: Record<string, string> = { Event: 'Analysis' };
    for (const k of ['Event', 'Site', 'Date', 'Black', 'White'] as const) if (tags[k]) keep[k] = tags[k];
    return { ...keep, Result: result };
  }, [root, line, game, tags]);

  const menuNode = menu ? nodeAt(root, menu.path) : null;
  const menuOnMainline = menu ? isMainline(root, menu.path) : true;
  const canNext = node.children.length > 0;
  const mover = pos.toMove === 'black' ? 'Black' : 'White';

  let status: string;
  if (edit) {
    const n = edit.board.filter((s) => s !== 0).length;
    status = `Editing · ${n} ${n === 1 ? 'stone' : 'stones'} · ${edit.toMove === 'black' ? 'Black' : 'White'} to play`;
  } else if (pos.outcome) {
    status = pos.outcome.winner ? `${pos.outcome.winner === 'black' ? 'Black' : 'White'} wins with five in a row` : 'Draw — no legal moves';
  } else {
    status = `${mover} to play${pos.ko !== null ? ` · ko at ${toCoord(pos.ko, size)}` : ''}`;
  }

  const shownBoard = edit ? edit.board : pos.board;
  const ariaBoard = edit
    ? 'Analysis board in edit mode'
    : `Analysis board${path.length ? `, after move ${pos.ply} (${toCoord(node.move!, size)})` : ', starting position'}. ${status}.`;

  return (
    <div className="page">
      <h1 className="visually-hidden">Analysis board</h1>
      <div className={styles.layout}>
        <div className={styles.main}>
          {game ? <GameHeader game={game} /> : <ImportedHeader tags={tags} />}
          {notice && (
            <div className={`alert alert-info ${styles.notice}`} role="status">
              <span>{notice}</span>
              <button type="button" className={styles.noticeClose} aria-label="Dismiss" onClick={() => setNotice(null)}>
                ×
              </button>
            </div>
          )}

          <div className={styles.boardRow}>
            <div
              className={`${styles.boardWrap} ${edit ? styles.editing : ''}`}
              onClick={edit ? (e) => onEditClick(e, false) : undefined}
              onContextMenu={edit ? (e) => onEditClick(e, true) : undefined}
            >
              <Board
                board={shownBoard}
                size={size}
                lastMove={edit ? null : pos.lastMove}
                ko={edit ? null : pos.ko}
                winLine={edit ? null : (pos.outcome?.line ?? null)}
                fading={edit ? undefined : fading}
                fadeKey={path.join('.')}
                marks={edit ? undefined : overlay.marks}
                shades={edit ? undefined : overlay.shades}
                hints={hints}
                numbers={edit ? null : numbers}
                turn={edit || pos.outcome ? null : stoneOf(pos.toMove)}
                onPlay={edit ? undefined : (idx) => void playMove(idx)}
                canPlay={(idx) => isLegal(pos, idx)}
                coordinates={prefs.coordinates}
                theme={prefs.boardTheme}
                highlightLastMove={prefs.highlightLastMove && !numbers}
                ariaLabel={ariaBoard}
              />
            </div>
            {engineOn && !edit ? <EvalBar view={barResult} stale={barStale} /> : <div className={styles.evalSlot} aria-hidden="true" />}
          </div>

          <div className={styles.underBoard}>
            <div className={styles.status} aria-live="polite">
              <span className={styles.statusText}>{status}</span>
              {!edit && (
                <span className={styles.captures}>
                  <span title="Stones captured by Black">
                    <span className="stone-icon black" aria-hidden="true" /> <span className="visually-hidden">Black captured</span>
                    {pos.captures.black}
                  </span>
                  <span title="Stones captured by White">
                    <span className="stone-icon white" aria-hidden="true" /> <span className="visually-hidden">White captured</span>
                    {pos.captures.white}
                  </span>
                </span>
              )}
            </div>
            {illegal && (
              <div className={styles.illegal} role="alert">
                {illegal}
              </div>
            )}
            {!edit && !pos.outcome && (
              <div className={styles.moveInput}>
                <MoveInput size={size} onMove={playMove} label="Type a move" />
              </div>
            )}
          </div>
        </div>

        <aside className={styles.side}>
          {edit ? (
            <SetupPanel draft={edit} size={size} problems={editProblems} onChange={setEdit} onDone={finishEdit} onCancel={() => setEdit(null)} />
          ) : (
            <>
              <EnginePanel
                enabled={engineOn}
                onToggle={setEngineOn}
                engine={engine}
                position={pos}
                rootToMove={rootToMove}
                onPlayLine={playMoves}
              />

              {reviewable && game && (
                <ReviewPanel review={review} game={game} reviewed={reviewed} chances={chances} tips={reviewTips} currentPly={reviewPly} onGoto={gotoPly} />
              )}

              <section className={`box ${styles.movesBox}`} aria-label="Move list">
                <MoveList root={root} current={path} onSelect={goto} onMenu={openMenu} result={mainResult} marks={reviewable ? reviewMarks : undefined} />
                <div className={styles.controls}>
                  <button type="button" className={`btn btn-ghost ${styles.navBtn}`} onClick={() => navigate('first')} disabled={!path.length} aria-label="First position" title="First position (↑)">
                    <IconFirst />
                  </button>
                  <button type="button" className={`btn btn-ghost ${styles.navBtn}`} onClick={() => navigate('prev')} disabled={!path.length} aria-label="Previous move" title="Previous move (←)">
                    <IconPrev />
                  </button>
                  <button type="button" className={`btn btn-ghost ${styles.navBtn}`} onClick={() => navigate('next')} disabled={!canNext} aria-label="Next move" title="Next move (→)">
                    <IconNext />
                  </button>
                  <button type="button" className={`btn btn-ghost ${styles.navBtn}`} onClick={() => navigate('last')} disabled={!canNext} aria-label="Last move" title="Last move (↓)">
                    <IconLast />
                  </button>
                  <button
                    type="button"
                    className={`btn btn-ghost ${styles.navBtn}`}
                    disabled={!path.length}
                    aria-label="Actions for the current move"
                    aria-haspopup="menu"
                    title="Promote or delete the current move"
                    onClick={(e) => {
                      const r = e.currentTarget.getBoundingClientRect();
                      openMenu(path, { x: r.left, y: r.bottom + 4 });
                    }}
                  >
                    <IconMenu />
                  </button>
                </div>
              </section>

              <section className={`box box-pad ${styles.tools}`} aria-label="Tools">
                <label className={styles.toggle}>
                  <span className="switch">
                    <input type="checkbox" checked={showThreats} onChange={(e) => setShowThreats(e.target.checked)} />
                    <span />
                  </span>
                  Show threats <kbd className={styles.kbd}>T</kbd>
                </label>
                <label className={styles.toggle}>
                  <span className="switch">
                    <input type="checkbox" checked={showNumbers} onChange={(e) => setShowNumbers(e.target.checked)} />
                    <span />
                  </span>
                  Move numbers
                </label>
                {showThreats && <ThreatLegend threats={threats} size={size} />}
                <div className={styles.toolActions}>
                  <button type="button" className="btn btn-sm btn-ghost" onClick={startEdit}>
                    Edit position
                  </button>
                </div>
                <p className={styles.shortcutHelp}>
                  <kbd className={styles.kbd}>←</kbd> <kbd className={styles.kbd}>→</kbd> move · <kbd className={styles.kbd}>↑</kbd>{' '}
                  <kbd className={styles.kbd}>↓</kbd> first/last · <kbd className={styles.kbd}>L</kbd> engine · right-click a move to promote or delete
                </p>
              </section>
            </>
          )}
        </aside>
      </div>

      {!edit && (
        <RecordPanel
          root={root.position}
          line={line}
          ply={path.length}
          tags={exportTags}
          fileName={game ? `go-in-row-${game.id}.gir` : 'go-in-row-analysis.gir'}
          onImport={loadStart}
        />
      )}

      {menu && menuNode && (
        <MoveMenu
          at={menu.at}
          title={`Move ${menuNode.position.ply}: ${toCoord(menuNode.move!, size)}`}
          onClose={closeMenu}
          items={[
            { label: 'Promote variation', onSelect: () => promoteAt(menu.path, false), disabled: menuOnMainline },
            { label: 'Make main line', onSelect: () => promoteAt(menu.path, true), disabled: menuOnMainline },
            { label: 'Delete from here', onSelect: () => deleteFrom(menu.path), danger: true },
          ]}
        />
      )}
    </div>
  );
}

function ThreatLegend({ threats, size }: { threats: Threats; size: number }) {
  const list = (pts: number[]) => (pts.length ? pts.map((i) => toCoord(i, size)).join(', ') : 'none');
  return (
    <div className={styles.legend}>
      <div className={styles.legendRow}>
        <span className={`${styles.swatch} ${styles.swatchBlack}`} aria-hidden="true" />
        <span>
          Black makes five at: <strong>{list(threats.blackWins)}</strong>
        </span>
      </div>
      <div className={styles.legendRow}>
        <span className={`${styles.swatch} ${styles.swatchWhite}`} aria-hidden="true" />
        <span>
          White makes five at: <strong>{list(threats.whiteWins)}</strong>
        </span>
      </div>
      <div className={styles.legendRow}>
        <span className={styles.triangle} aria-hidden="true" />
        <span>
          Last liberty of a group in atari:{' '}
          <strong>
            {threats.atari.length
              ? threats.atari
                  .map((g) => `${toCoord(g.liberty, size)} (${g.color}, ${g.stones.length} ${g.stones.length === 1 ? 'stone' : 'stones'})`)
                  .join('; ')
              : 'none'}
          </strong>
        </span>
      </div>
    </div>
  );
}
