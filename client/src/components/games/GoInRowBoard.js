import React, { useState, useRef, useEffect } from 'react';
import styled, { css, keyframes } from 'styled-components';

const BoardContainer = styled.div`
  display: flex;
  flex-direction: column;
  align-items: center;
  width: 100%;
  max-width: 560px;
  min-width: 0;
  margin: 0 auto;
`;

/*
 * On narrow screens the board keeps a minimum cell size (30px) and scrolls
 * horizontally instead of shrinking intersections below tappable size.
 */
const BoardScroller = styled.div`
  width: 100%;
  overflow-x: auto;
  -webkit-overflow-scrolling: touch;
`;

const BoardFrame = styled.div`
  min-width: min-content;
  background-color: var(--board-wood);
  border: 1px solid rgba(0, 0, 0, 0.5);
  border-radius: var(--radius-sm, 3px);
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.5);
  padding: 12px;
`;

const BoardInner = styled.div`
  position: relative;
`;

/* Grid lines and star points, drawn once under the intersection buttons */
const LinesSvg = styled.svg`
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  display: block;
  pointer-events: none;
`;

const BoardGrid = styled.div.attrs(props => ({
  style: {
    gridTemplateColumns: `repeat(${props.$size}, minmax(30px, 1fr))`,
    minWidth: `${props.$size * 32}px`
  }
}))`
  display: grid;
`;

const stoneFill = (player) => {
  if (player === 1) {
    return 'radial-gradient(circle at 35% 30%, #626262, #2b2b2b 45%, #0d0d0d)';
  }
  if (player === 2) {
    return 'radial-gradient(circle at 35% 30%, #ffffff, #f0eee4 50%, #c9c5b4)';
  }
  return 'transparent';
};

/* Move markers: ring on the last-played / winning stones, square on the
 * Ko-blocked point — the conventions used on real goban interfaces. */
const markerStyle = (props) => {
  if (props.$isWinning && props.$player) {
    return css`
      &::after {
        content: '';
        position: absolute;
        inset: 30%;
        border-radius: 50%;
        border: 2.5px solid var(--accent, #3692e7);
      }
    `;
  }
  if (props.$isLastMove && props.$player) {
    return css`
      &::after {
        content: '';
        position: absolute;
        inset: 33%;
        border-radius: 50%;
        border: 2px solid ${props.$player === 1 ? 'rgba(255, 255, 255, 0.75)' : 'rgba(0, 0, 0, 0.55)'};
      }
    `;
  }
  if (props.$isKoPoint && !props.$player) {
    return css`
      &::after {
        content: '';
        position: absolute;
        inset: 34%;
        border: 2px solid rgba(170, 55, 40, 0.9);
      }
    `;
  }
  return '';
};

const Cell = styled.button`
  appearance: none;
  border: none;
  padding: 0;
  background: transparent;
  aspect-ratio: 1 / 1;
  position: relative;
  cursor: ${props => (props.disabled ? 'default' : 'pointer')};
  user-select: none;
  -webkit-tap-highlight-color: transparent;

  &:focus-visible {
    outline: 2px solid var(--accent, #3692e7);
    outline-offset: -2px;
    z-index: 1;
  }

  /* Stone */
  &::before {
    content: '';
    position: absolute;
    inset: 3%;
    border-radius: 50%;
    background: ${props => stoneFill(props.$player)};
    box-shadow: ${props => (props.$player ? '0 1px 2px rgba(0, 0, 0, 0.45)' : 'none')};
  }

  /* Ghost stone in your color when hovering an open intersection */
  ${props => !props.$player && props.$ghost && css`
    @media (hover: hover) {
      &:hover:not(:disabled)::before {
        background: ${props.$ghost === 1
          ? 'rgba(25, 25, 25, 0.55)'
          : 'rgba(245, 243, 235, 0.6)'};
      }
    }
  `}

  ${props => markerStyle(props)}
`;

const Plates = styled.div`
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 10px;
  width: 100%;
  margin-top: 12px;

  @media (max-width: 420px) {
    grid-template-columns: 1fr;
  }
`;

const Plate = styled.div`
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  padding: 8px 12px;
  background-color: var(--surface, #262421);
  border: 1px solid ${props => (props.$active ? 'var(--accent, #3692e7)' : 'var(--border-color, #3d3a37)')};
  border-radius: var(--radius-sm, 3px);
  font-size: 13px;

  .stone-icon {
    width: 15px;
    height: 15px;
    border-radius: 50%;
    flex-shrink: 0;
    background: ${props => stoneFill(props.$stone)};
    border: 1px solid ${props => (props.$stone === 2 ? 'rgba(0, 0, 0, 0.4)' : 'rgba(255, 255, 255, 0.28)')};
  }

  .name {
    font-weight: 600;
    color: var(--text-bright, #ececec);
    overflow-wrap: anywhere;
    min-width: 0;
  }

  .you {
    color: var(--text-muted, #85837f);
    font-weight: 400;
  }

  .meta {
    margin-left: auto;
    display: flex;
    align-items: center;
    gap: 10px;
    white-space: nowrap;
  }

  .caps {
    color: var(--text-muted, #85837f);
  }

  .to-move {
    color: var(--accent, #3692e7);
    font-weight: 600;
  }
`;

const shake = keyframes`
  0%, 100% { transform: translateX(0); }
  25% { transform: translateX(-4px); }
  75% { transform: translateX(4px); }
`;

const MoveNotice = styled.div`
  margin-top: 10px;
  font-size: 13px;
  color: var(--warning-color, #c9a227);
  text-align: center;
  animation: ${shake} 0.3s ease;
`;

const KoNote = styled.div`
  margin-top: 10px;
  font-size: 13px;
  color: var(--text-muted, #85837f);
  text-align: center;
`;

/* Star-point (hoshi) coordinates for a given board size */
const hoshiPoints = (size) => {
  if (size < 9) return [];
  const edge = size >= 13 ? 3 : 2;
  const pts = [edge, size - 1 - edge];
  const coords = pts.flatMap(r => pts.map(c => [r, c]));
  if (size % 2 === 1) {
    const mid = (size - 1) / 2;
    coords.push([mid, mid]);
    if (size >= 15) {
      pts.forEach(p => coords.push([mid, p], [p, mid]));
    }
  }
  return coords;
};

const BoardLines = ({ size }) => (
  <LinesSvg viewBox={`0 0 ${size} ${size}`} preserveAspectRatio="none" aria-hidden="true">
    {Array.from({ length: size }, (_, i) => (
      <React.Fragment key={i}>
        <line
          x1={0.5} y1={i + 0.5} x2={size - 0.5} y2={i + 0.5}
          stroke="var(--board-line, rgba(0, 0, 0, 0.7))" strokeWidth={0.04}
        />
        <line
          x1={i + 0.5} y1={0.5} x2={i + 0.5} y2={size - 0.5}
          stroke="var(--board-line, rgba(0, 0, 0, 0.7))" strokeWidth={0.04}
        />
      </React.Fragment>
    ))}
    {hoshiPoints(size).map(([r, c]) => (
      <circle
        key={`${r}-${c}`}
        cx={c + 0.5} cy={r + 0.5} r={0.09}
        fill="var(--board-line, rgba(0, 0, 0, 0.7))"
      />
    ))}
  </LinesSvg>
);

/**
 * Go-in-Row game board component
 */
const GoInRowBoard = ({ game, onMove, currentPlayer }) => {
  const [notice, setNotice] = useState('');
  const [noticeKey, setNoticeKey] = useState(0);
  const noticeTimerRef = useRef(null);

  useEffect(() => {
    return () => clearTimeout(noticeTimerRef.current);
  }, []);

  if (!game || !game.board) {
    return <div>Loading game...</div>;
  }

  const boardSize = game.board.length;
  const isPlayerTurn = game.currentTurn === currentPlayer;
  const isGameActive = game.status === 'playing';
  const canInteract = isGameActive && isPlayerTurn && typeof onMove === 'function';
  const myStone = game.players.find(p => p.userId === currentPlayer)?.playerNumber;

  // Brief feedback when tapping an invalid intersection
  const flashNotice = (message) => {
    setNotice(message);
    setNoticeKey(k => k + 1); // retrigger the shake animation
    clearTimeout(noticeTimerRef.current);
    noticeTimerRef.current = setTimeout(() => setNotice(''), 2000);
  };

  // Handle cell click
  const handleCellClick = (row, col) => {
    if (!canInteract) {
      return;
    }

    if (game.board[row][col] !== null) {
      flashNotice('That intersection is already occupied.');
      return;
    }

    // Check Ko rule
    if (game.koPoint && game.koPoint.row === row && game.koPoint.col === col) {
      flashNotice('The Ko rule blocks the marked point this turn.');
      return;
    }

    onMove({ row, col });
  };

  // Check if a cell is part of the winning line
  const isWinningCell = (row, col) => {
    if (!game.winningLine) return false;
    return game.winningLine.some(([r, c]) => r === row && c === col);
  };

  // Check if a cell is the Ko point
  const isKoPoint = (row, col) => {
    return game.koPoint && game.koPoint.row === row && game.koPoint.col === col;
  };

  // Check if a cell is the last move
  const isLastMove = (row, col) => {
    return game.lastMove && game.lastMove.row === row && game.lastMove.col === col;
  };

  // Get captured pieces count for display
  const getCapturedCount = (playerNumber) => {
    return game.capturedPieces ? (game.capturedPieces[playerNumber] || 0) : 0;
  };

  return (
    <BoardContainer>
      <BoardScroller>
        <BoardFrame>
          <BoardInner>
            <BoardLines size={boardSize} />
            <BoardGrid $size={boardSize}>
              {game.board.map((row, rowIndex) =>
                row.map((cell, colIndex) => (
                  <Cell
                    key={`${rowIndex}-${colIndex}`}
                    type="button"
                    onClick={() => handleCellClick(rowIndex, colIndex)}
                    disabled={!canInteract}
                    aria-label={`Intersection row ${rowIndex + 1}, column ${colIndex + 1}${
                      cell === 1 ? ', black stone' : cell === 2 ? ', white stone' : ', empty'
                    }`}
                    $player={cell}
                    $ghost={canInteract && !isKoPoint(rowIndex, colIndex) ? myStone : 0}
                    $isWinning={isWinningCell(rowIndex, colIndex)}
                    $isKoPoint={isKoPoint(rowIndex, colIndex)}
                    $isLastMove={isLastMove(rowIndex, colIndex)}
                  />
                ))
              )}
            </BoardGrid>
          </BoardInner>
        </BoardFrame>
      </BoardScroller>

      <Plates>
        {game.players.map((player) => {
          const isCurrentTurn = isGameActive && game.currentTurn === player.userId;
          const isViewer = player.userId === currentPlayer;
          return (
            <Plate key={player.userId} $active={isCurrentTurn} $stone={player.playerNumber}>
              <span className="stone-icon" aria-hidden="true" />
              <span className="name">
                {player.username}
                {isViewer && <span className="you"> (you)</span>}
              </span>
              <span className="meta">
                <span className="caps">{getCapturedCount(player.playerNumber)} captured</span>
                {isCurrentTurn && <span className="to-move">to move</span>}
              </span>
            </Plate>
          );
        })}
      </Plates>

      {notice && <MoveNotice key={noticeKey} role="status">{notice}</MoveNotice>}

      {!notice && game.koPoint && isPlayerTurn && isGameActive && (
        <KoNote>
          Ko rule: the marked point can&apos;t be played this turn.
        </KoNote>
      )}
    </BoardContainer>
  );
};

export default GoInRowBoard;
