import React, { useState, useRef, useEffect } from 'react';
import styled, { keyframes } from 'styled-components';

const BoardContainer = styled.div`
  display: flex;
  flex-direction: column;
  align-items: center;
  width: 100%;
  max-width: 620px;
  min-width: 0;
  margin: 0 auto;
`;

/*
 * On narrow screens the grid keeps a minimum cell size (30px) and scrolls
 * horizontally instead of shrinking intersections below tappable size.
 */
const BoardScroller = styled.div`
  width: 100%;
  overflow-x: auto;
  -webkit-overflow-scrolling: touch;
  border-radius: 8px;
`;

const BoardGrid = styled.div.attrs(props => ({
  style: {
    gridTemplateColumns: `repeat(${props.$size}, minmax(30px, 1fr))`,
    minWidth: `${props.$size * 32 + 12}px`
  }
}))`
  display: grid;
  gap: 2px;
  width: 100%;
  /* Grid lines: the gap and inner padding reveal the line color between the
   * wood-colored cells; the border keeps a warm wood frame around the board. */
  background-color: var(--board-line, #8b6b43);
  padding: 2px;
  border: 6px solid var(--board-wood, #deb887);
  border-radius: 8px;
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.35);
`;

const Cell = styled.button`
  appearance: none;
  border: none;
  padding: 0;
  aspect-ratio: 1 / 1;
  display: flex;
  align-items: center;
  justify-content: center;
  background-color: ${props => {
    if (props.$isWinning) return '#4caf5066';
    if (props.$isKoPoint) return '#ffa50066';
    if (props.$isLastMove) return '#90ee9066';
    return 'var(--board-wood, #deb887)';
  }};
  border-radius: 2px;
  cursor: ${props => (props.disabled ? 'default' : 'pointer')};
  transition: background-color 0.15s ease;
  user-select: none;
  position: relative;

  @media (hover: hover) {
    &:hover:not(:disabled) {
      background-color: ${props => {
        if (props.$isKoPoint) return '#ffa50099';
        if (props.$isWinning) return '#4caf5066';
        return '#d2b48c';
      }};
    }
  }

  &:active:not(:disabled) {
    background-color: #c9a266;
  }

  &:focus-visible {
    outline: 2px solid var(--primary-color, #5b7cfa);
    outline-offset: -2px;
    z-index: 1;
  }

  &::before {
    content: '';
    position: absolute;
    width: ${props => (props.$size > 10 ? '72%' : '80%')};
    height: ${props => (props.$size > 10 ? '72%' : '80%')};
    border-radius: 50%;
    background-color: ${props => {
      if (props.$player === 1) return 'var(--stone-black, #14161c)';
      if (props.$player === 2) return 'var(--stone-white, #f4f1e8)';
      return 'transparent';
    }};
    box-shadow: ${props => (props.$player ? '0 2px 4px rgba(0, 0, 0, 0.35)' : 'none')};
    border: ${props => (props.$player === 2 ? '1px solid rgba(0, 0, 0, 0.55)' : 'none')};
  }
`;

const GameInfoStrip = styled.div`
  display: flex;
  justify-content: space-around;
  gap: 10px;
  width: 100%;
  margin-top: 14px;
  padding: 10px;
  background-color: var(--surface-2, #1f2742);
  border: 1px solid var(--border-color, #2c3658);
  border-radius: 8px;
  font-size: 14px;
`;

const PlayerInfo = styled.div`
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
  min-width: 0;

  .player-label {
    font-weight: bold;
    color: ${props => (props.$isCurrentTurn ? 'var(--success-color, #2fbf82)' : 'var(--text-muted, #93a0c4)')};
    text-align: center;
    overflow-wrap: anywhere;
  }

  .turn-tag {
    font-size: 11px;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    padding: 2px 8px;
    border-radius: 999px;
    background-color: ${props => (props.$isCurrentTurn ? 'rgba(47, 191, 130, 0.15)' : 'transparent')};
    color: var(--success-color, #2fbf82);
  }

  .captured-count {
    color: var(--text-muted, #93a0c4);
    font-size: 12px;
  }
`;

const shake = keyframes`
  0%, 100% { transform: translateX(0); }
  25% { transform: translateX(-4px); }
  75% { transform: translateX(4px); }
`;

const MoveNotice = styled.div`
  margin-top: 10px;
  padding: 8px 14px;
  background-color: rgba(245, 184, 61, 0.12);
  border: 1px solid rgba(245, 184, 61, 0.45);
  border-radius: 8px;
  font-size: 13px;
  color: #f5cf7c;
  text-align: center;
  animation: ${shake} 0.3s ease;
`;

const KoWarning = styled.div`
  margin-top: 10px;
  padding: 8px 14px;
  background-color: rgba(255, 165, 0, 0.12);
  border: 1px solid rgba(255, 165, 0, 0.45);
  border-radius: 8px;
  font-size: 13px;
  color: #ffc46b;
  text-align: center;
`;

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
      flashNotice('The Ko rule blocks the highlighted point this turn.');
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
                $isWinning={isWinningCell(rowIndex, colIndex)}
                $isKoPoint={isKoPoint(rowIndex, colIndex)}
                $isLastMove={isLastMove(rowIndex, colIndex)}
                $size={boardSize}
              />
            ))
          )}
        </BoardGrid>
      </BoardScroller>

      <GameInfoStrip>
        {game.players.map((player) => {
          const isCurrentTurn = game.currentTurn === player.userId;
          const isViewer = player.userId === currentPlayer;
          return (
            <PlayerInfo key={player.userId} $isCurrentTurn={isCurrentTurn}>
              <div className="player-label">
                {player.playerNumber === 1 ? '● ' : '○ '}
                {player.username}
                {isViewer && ' (you)'}
              </div>
              {isCurrentTurn && (
                <span className="turn-tag">
                  {isViewer ? 'Your turn' : 'Their turn'}
                </span>
              )}
              <div className="captured-count">
                Captured: {getCapturedCount(player.playerNumber)}
              </div>
            </PlayerInfo>
          );
        })}
      </GameInfoStrip>

      {notice && <MoveNotice key={noticeKey} role="status">{notice}</MoveNotice>}

      {!notice && game.koPoint && isPlayerTurn && isGameActive && (
        <KoWarning>
          Ko rule active: the highlighted point can&apos;t be played this turn.
        </KoWarning>
      )}
    </BoardContainer>
  );
};

export default GoInRowBoard;
