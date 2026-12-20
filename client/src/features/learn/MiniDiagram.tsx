/**
 * Decorative small board (card art on the learn pages). Hidden from
 * assistive technology: the surrounding text carries the meaning.
 */
import { useMemo } from 'react';
import { Board, type BoardMark } from '../../components/board/Board';
import { usePreferences } from '../../state/session';
import { buildPosition, parseCoords, type SetupSpec } from './setup';

export function MiniDiagram(props: {
  setup: SetupSpec;
  marks?: { points: string; kind: BoardMark['kind']; label?: string; color?: string }[];
  className?: string;
}) {
  const { setup, marks, className } = props;
  const prefs = usePreferences();
  const pos = useMemo(() => buildPosition(setup), [setup]);
  const boardMarks = useMemo(
    () => (marks ?? []).flatMap((m) => parseCoords(m.points, setup.size).map((idx) => ({ idx, kind: m.kind, label: m.label, color: m.color }))),
    [marks, setup.size],
  );
  return (
    <div className={className} aria-hidden="true">
      <Board
        board={pos.board}
        size={pos.size}
        lastMove={pos.lastMove}
        winLine={pos.outcome?.line ?? null}
        marks={boardMarks}
        coordinates={false}
        theme={prefs.boardTheme}
        highlightLastMove={false}
        ariaLabel=""
      />
    </div>
  );
}
