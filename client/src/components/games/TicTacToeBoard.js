import React from 'react';
import styled from 'styled-components';

const BoardContainer = styled.div`
  display: flex;
  flex-direction: column;
  align-items: center;
  width: 100%;
  max-width: 400px;
  margin: 0 auto;
`;

const BoardGrid = styled.div`
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  grid-template-rows: repeat(3, 1fr);
  gap: 8px;
  width: 100%;
  aspect-ratio: 1 / 1;
`;

const Cell = styled.button`
  appearance: none;
  border: 1px solid var(--border-color, #2c3658);
  padding: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  background-color: ${props => (props.$isWinning ? 'rgba(47, 191, 130, 0.25)' : 'var(--surface-2, #1f2742)')};
  border-radius: 10px;
  font-size: clamp(2rem, 10vw, 3rem);
  font-weight: bold;
  font-family: inherit;
  cursor: ${props => (props.disabled ? 'default' : 'pointer')};
  transition: background-color 0.15s ease;
  user-select: none;

  @media (hover: hover) {
    &:hover:not(:disabled) {
      background-color: ${props => (props.$isWinning ? 'rgba(47, 191, 130, 0.25)' : 'var(--surface-3, #283153)')};
    }
  }

  &:active:not(:disabled) {
    background-color: var(--surface-3, #283153);
  }

  &:focus-visible {
    outline: 2px solid var(--primary-color, #5b7cfa);
    outline-offset: 2px;
  }
`;

const Symbol = styled.span`
  color: ${props => (props.$symbol === 'X' ? 'var(--player-x, #ff7b7b)' : 'var(--player-o, #62b0ff)')};
`;

/**
 * Tic-tac-toe game board component
 */
const TicTacToeBoard = ({ game, onMove, currentPlayer }) => {
  if (!game || !game.board) {
    return <div>Loading game...</div>;
  }

  const isPlayerTurn = game.currentTurn === currentPlayer;
  const isGameActive = game.status === 'playing';
  const canInteract = isGameActive && isPlayerTurn && typeof onMove === 'function';

  // Handle cell click
  const handleCellClick = (position) => {
    if (!canInteract || game.board[position] !== null) {
      return;
    }

    onMove(position);
  };

  // Check if a cell is part of the winning line
  const isWinningCell = (position) => {
    return game.winningLine && game.winningLine.includes(position);
  };

  return (
    <BoardContainer>
      <BoardGrid>
        {game.board.map((cell, index) => (
          <Cell
            key={index}
            type="button"
            onClick={() => handleCellClick(index)}
            disabled={!canInteract || cell !== null}
            aria-label={`Square ${index + 1}${cell ? `, ${cell}` : ', empty'}`}
            $isWinning={isWinningCell(index)}
          >
            {cell && <Symbol $symbol={cell}>{cell}</Symbol>}
          </Cell>
        ))}
      </BoardGrid>
    </BoardContainer>
  );
};

export default TicTacToeBoard;
