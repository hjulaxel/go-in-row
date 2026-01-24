import React from 'react';
import styled from 'styled-components';

const BoardContainer = styled.div`
  display: flex;
  flex-direction: column;
  align-items: center;
  width: 100%;
  max-width: 600px;
  margin: 0 auto;
  padding: 20px;
`;

const BoardGrid = styled.div.attrs(props => ({
  style: {
    gridTemplateColumns: `repeat(${props.size}, 1fr)`,
    gridTemplateRows: `repeat(${props.size}, 1fr)`
  }
}))`
  display: grid;
  gap: 2px;
  width: 100%;
  aspect-ratio: 1 / 1;
  background-color: #DEB887;
  padding: 8px;
  border-radius: 4px;
  box-shadow: 0 4px 8px rgba(0, 0, 0, 0.2);
`;

const Cell = styled.div`
  display: flex;
  align-items: center;
  justify-content: center;
  background-color: ${props => {
    if (props.isWinning) return '#4caf5066';
    if (props.isKoPoint) return '#FFA50066';
    if (props.isLastMove) return '#90EE9066';
    return '#DEB887';
  }};
  border-radius: 2px;
  cursor: ${props => props.onClick && !props.disabled ? 'pointer' : 'default'};
  transition: all 0.2s ease;
  user-select: none;
  position: relative;
  
  &:hover {
    background-color: ${props => {
      if (props.onClick && !props.disabled) {
        if (props.isKoPoint) return '#FFA50099';
        return '#D2B48C';
      }
      return props.isWinning ? '#4caf5066' : props.isKoPoint ? '#FFA50066' : '#DEB887';
    }};
  }
  
  &::before {
    content: '';
    position: absolute;
    width: ${props => props.size > 10 ? '70%' : '80%'};
    height: ${props => props.size > 10 ? '70%' : '80%'};
    border-radius: 50%;
    background-color: ${props => {
      if (props.player === 1) return '#000000';
      if (props.player === 2) return '#FFFFFF';
      return 'transparent';
    }};
    box-shadow: ${props => props.player ? '0 2px 4px rgba(0, 0, 0, 0.3)' : 'none'};
    border: ${props => props.player === 2 ? '1px solid #000000' : 'none'};
  }
`;

const GameInfo = styled.div`
  display: flex;
  justify-content: space-around;
  width: 100%;
  margin-top: 15px;
  padding: 10px;
  background-color: #f5f5f5;
  border-radius: 8px;
  font-size: 14px;
`;

const PlayerInfo = styled.div`
  display: flex;
  flex-direction: column;
  align-items: center;
  
  .player-label {
    font-weight: bold;
    margin-bottom: 5px;
    color: ${props => props.isCurrentTurn ? '#4caf50' : '#666'};
  }
  
  .captured-count {
    color: #666;
    font-size: 12px;
  }
`;

const KoWarning = styled.div`
  margin-top: 10px;
  padding: 8px;
  background-color: #fff3cd;
  border: 1px solid #ffc107;
  border-radius: 4px;
  font-size: 12px;
  color: #856404;
  text-align: center;
`;

/**
 * Go-in-Row game board component
 */
const GoInRowBoard = ({ game, onMove, currentPlayer }) => {
  if (!game || !game.board) {
    return <div>Loading game...</div>;
  }

  const boardSize = game.board.length;
  const isPlayerTurn = game.currentTurn === currentPlayer;
  const isGameActive = game.status === 'playing';

  // Get current player's playerNumber
  const currentPlayerObj = game.players.find(p => p.userId === currentPlayer);
  const currentPlayerNumber = currentPlayerObj ? currentPlayerObj.playerNumber : null;

  // Handle cell click
  const handleCellClick = (row, col) => {
    if (!isGameActive || !isPlayerTurn || game.board[row][col] !== null) {
      return;
    }

    // Check Ko rule
    if (game.koPoint && game.koPoint.row === row && game.koPoint.col === col) {
      return; // Ko point is not clickable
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
      <BoardGrid size={boardSize}>
        {game.board.map((row, rowIndex) =>
          row.map((cell, colIndex) => (
            <Cell
              key={`${rowIndex}-${colIndex}`}
              onClick={() => handleCellClick(rowIndex, colIndex)}
              disabled={!isGameActive || !isPlayerTurn || cell !== null}
              player={cell}
              isWinning={isWinningCell(rowIndex, colIndex)}
              isKoPoint={isKoPoint(rowIndex, colIndex)}
              isLastMove={isLastMove(rowIndex, colIndex)}
              size={boardSize}
            />
          ))
        )}
      </BoardGrid>

      <GameInfo>
        {game.players.map((player) => {
          const isCurrentTurn = game.currentTurn === player.userId;
          return (
            <PlayerInfo key={player.userId} isCurrentTurn={isCurrentTurn}>
              <div className="player-label">
                {player.username} {player.userId === currentPlayer && '(You)'}
                {isCurrentTurn && ' - Your Turn'}
              </div>
              <div className="captured-count">
                Captured: {getCapturedCount(player.playerNumber)}
              </div>
            </PlayerInfo>
          );
        })}
      </GameInfo>

      {game.koPoint && isPlayerTurn && (
        <KoWarning>
          ⚠️ Ko rule active: You cannot play at ({game.koPoint.row}, {game.koPoint.col})
        </KoWarning>
      )}
    </BoardContainer>
  );
};

export default GoInRowBoard;
