/**
 * Small non-interactive board for lists: renders the position after `moves`.
 */
import { memo, useMemo } from 'react';
import { BOARD_SIZE, replay, type BoardTheme } from '@gir/shared';
import { Board } from './Board';

export const MiniBoard = memo(function MiniBoard(props: { moves: readonly string[]; size?: number; theme?: BoardTheme; className?: string }) {
  const size = props.size ?? BOARD_SIZE;
  const pos = useMemo(() => {
    const { positions } = replay(props.moves, size);
    return positions[positions.length - 1];
  }, [props.moves, size]);
  return (
    <Board
      board={pos.board}
      size={size}
      lastMove={pos.lastMove}
      winLine={pos.outcome?.line ?? null}
      coordinates={false}
      theme={props.theme}
      className={props.className}
      ariaLabel="Game position"
    />
  );
});
