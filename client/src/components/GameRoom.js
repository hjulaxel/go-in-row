import React, { useState, useEffect, useRef } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import styled from 'styled-components';
import { useSocket } from '../contexts/SocketContext';
import { useAuth } from '../contexts/AuthContext';
import { getGameComponent } from './games';
import ChatBox from './ChatBox';

const GameRoomContainer = styled.div`
  display: grid;
  grid-template-columns: minmax(0, 1fr) 300px;
  gap: 16px;
  align-items: start;

  @media (max-width: 900px) {
    grid-template-columns: minmax(0, 1fr);
  }
`;

const GameSection = styled.div`
  display: flex;
  flex-direction: column;
  gap: 14px;
  min-width: 0;
`;

const GameHeader = styled.div`
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
  padding-bottom: 10px;
  border-bottom: 1px solid var(--border-color);

  h2 {
    font-size: 1.05rem;
    overflow-wrap: anywhere;
  }
`;

const GameBoardContainer = styled.div`
  display: flex;
  flex-direction: column;
  justify-content: center;
  align-items: center;
  min-height: 280px;
  min-width: 0;
`;

const ChatSection = styled.div`
  background-color: var(--surface);
  border: 1px solid var(--border-color);
  border-radius: var(--radius);
  overflow: hidden;
  position: sticky;
  top: 16px;

  @media (max-width: 900px) {
    position: static;
  }
`;

const WaitingCard = styled.div`
  text-align: center;
  padding: 28px 24px;
  max-width: 460px;
  width: 100%;
  background-color: var(--surface);
  border: 1px solid var(--border-color);
  border-radius: var(--radius);

  h2 {
    font-size: 1.15rem;
    margin-bottom: 8px;
  }

  p {
    color: var(--text-muted);
    font-size: 14px;
    margin-bottom: 16px;
  }
`;

const InviteRow = styled.div`
  display: flex;
  gap: 8px;
  margin-bottom: 20px;

  input {
    flex: 1;
    min-width: 0;
    padding: 8px 10px;
    font-size: 13px;
    font-family: inherit;
    color: var(--text-color);
    background-color: var(--input-bg);
    border: 1px solid var(--border-color);
    border-radius: var(--radius-sm);
    text-overflow: ellipsis;
  }
`;

const ActionBar = styled.div`
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  align-items: center;
  gap: 8px;

  .confirm-label {
    font-size: 13px;
    font-weight: 600;
    color: var(--text-bright);
  }
`;

const RequestBanner = styled.div`
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 10px 12px;
  background-color: rgba(54, 146, 231, 0.1);
  border: 1px solid rgba(54, 146, 231, 0.4);
  border-radius: var(--radius-sm);
  font-size: 14px;

  .actions {
    display: flex;
    gap: 8px;
  }
`;

const PendingNote = styled.div`
  padding: 10px 12px;
  background-color: var(--surface);
  border: 1px solid var(--border-color);
  border-radius: var(--radius-sm);
  color: var(--text-muted);
  font-size: 13px;
  text-align: center;
`;

const ActionNotice = styled.div`
  font-size: 13px;
  color: var(--warning-color);
  text-align: center;
`;

const InterruptedBanner = styled.div`
  width: 100%;
  max-width: 560px;
  margin-bottom: 16px;
  padding: 12px 14px;
  background-color: rgba(201, 162, 39, 0.08);
  border: 1px solid rgba(201, 162, 39, 0.4);
  border-radius: var(--radius-sm);
  color: #cfb163;
  font-size: 14px;
  text-align: center;

  strong {
    color: #e0c87e;
  }

  .actions {
    display: flex;
    justify-content: center;
    gap: 10px;
    margin-top: 12px;
  }
`;

const FinishedFooter = styled.div`
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  margin-top: 18px;
  text-align: center;

  .result {
    font-size: 16px;
    font-weight: 700;
    color: var(--text-bright);
  }

  .hint {
    color: var(--text-muted);
    font-size: 13px;
  }
`;

const GameOverModal = styled.div`
  position: fixed;
  top: 0;
  left: 0;
  right: 0;
  bottom: 0;
  background-color: rgba(0, 0, 0, 0.6);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 1000;
  padding: 16px;
`;

const GameOverContent = styled.div`
  position: relative;
  background-color: var(--surface);
  border: 1px solid var(--border-color);
  padding: 28px 24px 24px;
  border-radius: var(--radius);
  box-shadow: 0 4px 16px rgba(0, 0, 0, 0.5);
  text-align: center;
  max-width: 380px;
  width: 100%;

  h2 {
    margin-bottom: 6px;
    font-size: 1.4rem;
  }

  .subtitle {
    color: var(--text-muted);
    font-size: 14px;
    margin-bottom: 16px;
  }

  .waiting-host {
    color: var(--text-muted);
    font-size: 13px;
    margin-bottom: 6px;
  }

  .buttons {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 10px;
    margin-top: 16px;
  }

  .close-button {
    position: absolute;
    top: 10px;
    right: 12px;
    background: none;
    border: none;
    color: var(--text-muted);
    font-size: 1.4rem;
    line-height: 1;
    cursor: pointer;
    padding: 4px;
  }

  .close-button:hover {
    color: var(--text-bright);
  }
`;

function GameRoom() {
  const { roomId } = useParams();
  const navigate = useNavigate();
  const { socket, connected, emitWithAck } = useSocket();
  const { user } = useAuth();

  const [room, setRoom] = useState(null);
  const [game, setGame] = useState(null);
  const [error, setError] = useState('');
  const [actionError, setActionError] = useState('');
  const [restarting, setRestarting] = useState(false);
  const [messages, setMessages] = useState([]);
  const [gameOver, setGameOver] = useState(false);
  const [winner, setWinner] = useState(null);
  const [leftBy, setLeftBy] = useState(null);
  const [copied, setCopied] = useState(false);
  const [confirmingResign, setConfirmingResign] = useState(false);
  const [notice, setNotice] = useState('');
  const hasJoinedRef = useRef(false);
  const copyTimerRef = useRef(null);
  const noticeTimerRef = useRef(null);

  // Check authentication
  useEffect(() => {
    if (!user) {
      navigate('/');
    }
  }, [user, navigate]);

  // Clear any pending copy-feedback/notice timers on unmount
  useEffect(() => {
    return () => {
      clearTimeout(copyTimerRef.current);
      clearTimeout(noticeTimerRef.current);
    };
  }, []);

  // Join room on component mount and re-join after a reconnect
  useEffect(() => {
    let isMounted = true;
    let joinAttempted = false;

    const joinGameRoom = async () => {
      if (!socket || !connected || !roomId || !user || joinAttempted) return;

      joinAttempted = true;
      // Mark before emitting so a real unmount always sends the
      // compensating leaveRoom, even if the ack is still in flight
      hasJoinedRef.current = true;

      try {
        console.log('Joining room:', roomId);
        const response = await emitWithAck('joinRoom', { roomId });
        console.log('Joined room:', response);

        if (isMounted) {
          setRoom(response.room);

          // If game is already in progress, set the game state
          if (response.game) {
            setGame(response.game);
          }
        }
      } catch (err) {
        if (isMounted) {
          setError(err.message);
          joinAttempted = false; // Allow retry if there was an error
        }
      }
    };

    joinGameRoom();

    return () => {
      isMounted = false;
    };
  }, [socket, connected, roomId, user, emitWithAck]);

  // Leave the room only on a real unmount/navigation (socket and roomId are
  // stable), never on re-renders or reconnects
  useEffect(() => {
    return () => {
      if (socket && roomId && hasJoinedRef.current) {
        hasJoinedRef.current = false;
        socket.emit('leaveRoom', { roomId });
      }
    };
  }, [socket, roomId]);

  // Set up socket event listeners
  useEffect(() => {
    if (!socket) return;

    // Player joined event
    socket.on('playerJoined', (data) => {
      console.log('Player joined event:', data);
      // If we receive the complete room object, use it
      if (data.room) {
        setRoom(data.room);
      } else {
        // Fallback to manually adding the player
        setRoom(prevRoom => {
          if (!prevRoom) return prevRoom;
          return {
            ...prevRoom,
            players: [...prevRoom.players, { userId: data.userId, username: data.username }]
          };
        });
      }
    });

    // Player left event
    socket.on('playerLeft', (data) => {
      console.log('Player left event:', data);
      if (data && data.room) {
        setRoom(data.room);
      }
    });

    // Game started event
    socket.on('gameStarted', (gameState) => {
      console.log('Game started event:', gameState);
      setGame(gameState);
      setGameOver(false);
      setWinner(null);
      setRestarting(false);
      setActionError('');
      setLeftBy(null);
      setConfirmingResign(false);
      setNotice('');
    });

    // Game update event
    socket.on('gameUpdate', (gameState) => {
      console.log('Game update event:', gameState);
      setGame(gameState);
      setActionError('');
      // Check if game is finished and update win state immediately
      if (gameState.status === 'finished') {
        setGameOver(true);
        setWinner(gameState.winner);
        setConfirmingResign(false);
      }
    });

    // Game over event
    socket.on('gameOver', ({ winner }) => {
      console.log('Game over event:', { winner });
      setGameOver(true);
      setWinner(winner);
    });

    // Game interrupted event (opponent left mid-game)
    socket.on('gameInterrupted', (data) => {
      console.log('Game interrupted event:', data);
      setLeftBy((data && data.username) || 'Your opponent');
      setGame(prev => prev ? { ...prev, status: 'interrupted' } : null);
      setGameOver(false);
    });

    // Game restarted event
    socket.on('gameRestarted', () => {
      console.log('Game restarted event');
      setGameOver(false);
      setWinner(null);
      setGame(null);
      setRestarting(false);
      setActionError('');
      setLeftBy(null);
      setConfirmingResign(false);
      setNotice('');
    });

    // Opponent declined a draw offer or takeback request
    socket.on('requestDeclined', ({ type, byUsername }) => {
      console.log('Request declined event:', { type, byUsername });
      const label = type === 'draw' ? 'draw offer' : 'takeback request';
      setNotice(`${byUsername || 'Your opponent'} declined the ${label}.`);
      clearTimeout(noticeTimerRef.current);
      noticeTimerRef.current = setTimeout(() => setNotice(''), 4000);
    });

    // Game error event
    socket.on('gameError', (error) => {
      console.error('Game error event:', error);
      setActionError((error && error.message) || 'Something went wrong with your move');
    });

    // Chat message event
    socket.on('newMessage', (message) => {
      setMessages(prev => [...prev, message]);
    });

    // Clean up event listeners
    return () => {
      socket.off('playerJoined');
      socket.off('playerLeft');
      socket.off('gameStarted');
      socket.off('gameUpdate');
      socket.off('gameOver');
      socket.off('gameInterrupted');
      socket.off('gameRestarted');
      socket.off('requestDeclined');
      socket.off('gameError');
      socket.off('newMessage');
    };
  }, [socket]);

  const handleMove = (moveData) => {
    if (!game || game.status !== 'playing') return;
    if (!connected) return; // Connection banner explains why moves are paused

    if (game.currentTurn !== user?.userId) {
      console.log('Not your turn:', {
        currentTurn: game.currentTurn,
        yourId: user?.userId,
        players: game.players
      });
      return;
    }

    console.log('Making move:', { move: moveData, userId: user?.userId });
    socket.emit('gameMove', {
      roomId,
      move: moveData
    });
  };

  const handleSendMessage = (message) => {
    if (!socket || !message.trim()) return;

    socket.emit('sendMessage', {
      roomId,
      message: message.trim()
    });
  };

  const handleLeaveGame = () => {
    navigate('/lobby');
  };

  const handleRestartGame = async () => {
    if (restarting) return;
    setRestarting(true);
    try {
      // Use emitWithAck to provide a proper callback
      await emitWithAck('restartGame', { roomId });
    } catch (err) {
      // Non-fatal: show a banner instead of replacing the whole room view
      setActionError(err.message);
      setRestarting(false);
    }
  };

  const sendGameAction = async (event, data = {}) => {
    try {
      await emitWithAck(event, { roomId, ...data });
    } catch (err) {
      setActionError(err.message);
    }
  };

  const handleResign = () => {
    setConfirmingResign(false);
    sendGameAction('resign');
  };

  const handleOfferDraw = () => sendGameAction('offerDraw');

  const handleRequestTakeback = () => sendGameAction('requestTakeback');

  const handleRespondRequest = (accept) => sendGameAction('respondRequest', { accept });

  const handleCopyInvite = async () => {
    const url = window.location.href;
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
    } catch (err) {
      // Fallback for browsers without clipboard API access
      try {
        const textarea = document.createElement('textarea');
        textarea.value = url;
        textarea.style.position = 'fixed';
        textarea.style.opacity = '0';
        document.body.appendChild(textarea);
        textarea.select();
        document.execCommand('copy');
        document.body.removeChild(textarea);
        setCopied(true);
      } catch (fallbackErr) {
        console.error('Copy failed:', fallbackErr);
      }
    }
    clearTimeout(copyTimerRef.current);
    copyTimerRef.current = setTimeout(() => setCopied(false), 2000);
  };

  // Get opponent player
  const getOpponent = () => {
    if (!game) return null;
    return game.players.find(p => p.userId !== user?.userId);
  };

  const getHostName = () => {
    if (!room) return null;
    const host = room.players.find(p => p.userId === room.creatorId);
    return host ? host.username : null;
  };

  const isCreator = room && room.creatorId === user?.userId;

  const resultText = () => {
    if (winner === 'draw') return "It's a draw";
    if (winner === user?.userId) return 'You won!';
    return 'You lost';
  };

  // Explain how the game ended (resignation / draw agreement), if applicable
  const endReasonText = () => {
    if (!game) return null;
    if (game.endReason === 'resignation') {
      const resigned = game.players.find(p => p.userId === game.resignedBy);
      if (resigned?.userId === user?.userId) return 'You resigned.';
      return `${resigned?.username || 'Your opponent'} resigned.`;
    }
    if (game.endReason === 'agreement') return 'Draw by agreement.';
    return null;
  };

  // In-game actions: incoming request banner, own pending request, or the
  // resign / draw / takeback buttons
  const renderGameActions = () => {
    const pending = game?.pendingRequest;

    if (pending && pending.from !== user?.userId) {
      return (
        <RequestBanner role="alert">
          <span>
            <strong>{pending.fromUsername || 'Your opponent'}</strong>{' '}
            {pending.type === 'draw' ? 'offers a draw.' : 'asks to take back their last move.'}
          </span>
          <div className="actions">
            <button className="btn btn-sm" onClick={() => handleRespondRequest(true)} disabled={!connected}>
              Accept
            </button>
            <button className="btn btn-secondary btn-sm" onClick={() => handleRespondRequest(false)} disabled={!connected}>
              Decline
            </button>
          </div>
        </RequestBanner>
      );
    }

    if (pending) {
      return (
        <PendingNote>
          Waiting for {getOpponent()?.username || 'your opponent'} to answer your{' '}
          {pending.type === 'draw' ? 'draw offer' : 'takeback request'}…
        </PendingNote>
      );
    }

    if (confirmingResign) {
      return (
        <ActionBar>
          <span className="confirm-label">Resign this game?</span>
          <button className="btn btn-danger btn-sm" onClick={handleResign} disabled={!connected}>
            Yes, resign
          </button>
          <button className="btn btn-secondary btn-sm" onClick={() => setConfirmingResign(false)}>
            Cancel
          </button>
        </ActionBar>
      );
    }

    return (
      <ActionBar>
        <button className="btn btn-secondary btn-sm" onClick={handleOfferDraw} disabled={!connected}>
          Offer draw
        </button>
        <button className="btn btn-secondary btn-sm" onClick={handleRequestTakeback} disabled={!connected}>
          Ask takeback
        </button>
        <button className="btn btn-danger btn-sm" onClick={() => setConfirmingResign(true)} disabled={!connected}>
          Resign
        </button>
      </ActionBar>
    );
  };

  // Render game board, waiting card, or interrupted state
  const renderGameBoard = () => {
    if (!room) {
      return <p>Loading room...</p>;
    }

    // Get the appropriate game component based on game type
    const gameType = room.gameType || 'go-in-row';
    const GameComponent = getGameComponent(gameType);

    if (!GameComponent) {
      return <p>Unknown game type: {gameType}</p>;
    }

    // Opponent left mid-game: keep the frozen board visible with an
    // explanatory banner instead of silently reverting to "waiting"
    if (game && game.status === 'interrupted') {
      return (
        <>
          <InterruptedBanner role="alert">
            <strong>{leftBy || 'Your opponent'}</strong> left the game.
            <div className="actions">
              <button
                className="btn btn-sm"
                onClick={() => { setGame(null); setLeftBy(null); }}
              >
                Wait for a new opponent
              </button>
              <button className="btn btn-secondary btn-sm" onClick={handleLeaveGame}>
                Back to lobby
              </button>
            </div>
          </InterruptedBanner>
          <GameComponent
            game={game}
            currentPlayer={user?.userId}
          />
        </>
      );
    }

    if (game && game.status === 'playing') {
      return (
        <GameComponent
          game={game}
          onMove={handleMove}
          currentPlayer={user?.userId}
        />
      );
    }

    if (game && game.status === 'finished') {
      return (
        <div style={{ width: '100%' }}>
          <GameComponent
            game={game}
            currentPlayer={user?.userId}
          />
          <FinishedFooter>
            <div className="result">
              {game.winner === 'draw' ? 'Game ended in a draw' :
               game.winner === user?.userId ? 'You won!' : 'You lost'}
            </div>
            {endReasonText() && <div className="hint">{endReasonText()}</div>}
            {isCreator ? (
              <button className="btn" onClick={handleRestartGame} disabled={restarting}>
                {restarting ? 'Restarting...' : 'Play again'}
              </button>
            ) : (
              <div className="hint">
                Waiting for {getHostName() || 'the host'} to start a rematch…
              </div>
            )}
          </FinishedFooter>
        </div>
      );
    }

    if (room.status === 'waiting' && room.players.length < room.maxPlayers) {
      return (
        <WaitingCard>
          <h2>Waiting for an opponent…</h2>
          <p>
            Send this link to a friend — opening it joins the game directly.
          </p>
          <InviteRow>
            <input
              type="text"
              readOnly
              value={window.location.href}
              onFocus={(e) => e.target.select()}
              aria-label="Room invite link"
            />
            <button className="btn" type="button" onClick={handleCopyInvite}>
              {copied ? 'Copied!' : 'Copy link'}
            </button>
          </InviteRow>
          <p>Players in room: {room.players.length}/{room.maxPlayers}</p>
          <button className="btn btn-secondary" onClick={handleLeaveGame}>
            Leave room
          </button>
        </WaitingCard>
      );
    }

    return (
      <WaitingCard>
        <h2>Starting game…</h2>
        <p>Both players are here. Setting up the board.</p>
      </WaitingCard>
    );
  };

  if (error) {
    return (
      <div className="container">
        <div className="alert alert-danger">{error}</div>
        <button className="btn" onClick={() => navigate('/lobby')}>
          Back to lobby
        </button>
      </div>
    );
  }

  if (!room) {
    return (
      <div className="loading">
        <div className="loading-spinner"></div>
        <p>{connected ? 'Joining room…' : 'Connecting to server…'}</p>
      </div>
    );
  }

  return (
    <GameRoomContainer>
      <GameSection>
        {actionError && (
          <div className="alert alert-danger" style={{ marginBottom: 0 }}>
            {actionError}
          </div>
        )}
        <GameHeader>
          <h2>{room.name}</h2>
          <button className="btn btn-secondary btn-sm" onClick={handleLeaveGame}>
            Leave game
          </button>
        </GameHeader>

        <GameBoardContainer>
          {renderGameBoard()}
        </GameBoardContainer>

        {game && game.status === 'playing' && renderGameActions()}
        {notice && <ActionNotice role="status">{notice}</ActionNotice>}
      </GameSection>

      <ChatSection>
        <ChatBox
          messages={messages}
          onSendMessage={handleSendMessage}
          currentUserId={user?.userId}
          disabled={!connected}
        />
      </ChatSection>

      {gameOver && (
        <GameOverModal
          onClick={(e) => {
            if (e.target === e.currentTarget) setGameOver(false);
          }}
        >
          <GameOverContent role="dialog" aria-modal="true" aria-label="Game over">
            <button
              type="button"
              className="close-button"
              aria-label="Close and view the board"
              onClick={() => setGameOver(false)}
            >
              ×
            </button>

            <h2>{resultText()}</h2>
            <div className="subtitle">
              {endReasonText() ||
                (winner === 'draw'
                  ? 'Nobody wins this one.'
                  : winner === user?.userId
                    ? 'Well played.'
                    : `${getOpponent()?.username || 'Your opponent'} takes the game.`)}
            </div>

            {!isCreator && (
              <div className="waiting-host">
                Waiting for {getHostName() || 'the host'} to start a rematch…
              </div>
            )}

            <div className="buttons">
              {isCreator && (
                <button className="btn" onClick={handleRestartGame} disabled={restarting}>
                  {restarting ? 'Restarting...' : 'Play again'}
                </button>
              )}
              <button className="btn btn-secondary" onClick={() => setGameOver(false)}>
                View board
              </button>
              <button className="btn btn-secondary" onClick={handleLeaveGame}>
                Back to lobby
              </button>
            </div>
          </GameOverContent>
        </GameOverModal>
      )}
    </GameRoomContainer>
  );
}

export default GameRoom;
