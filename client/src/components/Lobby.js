import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useSocket } from '../contexts/SocketContext';
import { useAuth } from '../contexts/AuthContext';
import styled from 'styled-components';

const Header = styled.div`
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
  margin-bottom: 18px;

  h1 {
    font-size: 1.3rem;
  }
`;

const ListControls = styled.div`
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
  margin-bottom: 10px;

  .count {
    font-size: 13px;
    color: var(--text-muted);
  }

  label {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: 13px;
    color: var(--text-muted);
    cursor: pointer;
    user-select: none;
  }
`;

const TableWrap = styled.div`
  overflow-x: auto;
  border: 1px solid var(--border-color);
  border-radius: var(--radius);
  background-color: var(--surface);
`;

const GamesTable = styled.table`
  width: 100%;
  border-collapse: collapse;
  font-size: 14px;

  th {
    text-align: left;
    padding: 8px 14px;
    font-size: 11px;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.07em;
    color: var(--text-muted);
    border-bottom: 1px solid var(--border-color);
    white-space: nowrap;
  }

  td {
    padding: 10px 14px;
    border-bottom: 1px solid var(--surface-2);
    vertical-align: middle;
  }

  tr:last-child td {
    border-bottom: none;
  }

  .room-name {
    font-weight: 600;
    color: var(--text-bright);
    overflow-wrap: anywhere;
  }

  .players-count {
    color: var(--text-muted);
    white-space: nowrap;
  }

  tbody tr.joinable {
    cursor: pointer;
  }

  tbody tr.joinable:hover,
  tbody tr.joinable:focus-visible {
    background-color: rgba(54, 146, 231, 0.1);
    outline: none;
  }

  tbody tr.finished {
    opacity: 0.55;
  }

  .status {
    white-space: nowrap;
  }

  .status.join {
    color: var(--accent);
    font-weight: 600;
  }

  .status.playing,
  .status.finished,
  .status.full,
  .status.joining {
    color: var(--text-muted);
  }

  @media (max-width: 640px) {
    .col-host,
    .col-created {
      display: none;
    }
  }
`;

const EmptyState = styled.div`
  text-align: center;
  padding: 48px 20px;
  background-color: var(--surface);
  border: 1px solid var(--border-color);
  border-radius: var(--radius);
  color: var(--text-muted);
  font-size: 14px;

  h3 {
    margin-bottom: 6px;
    font-size: 1.05rem;
  }
`;

const Modal = styled.div`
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

const ModalContent = styled.div`
  background-color: var(--surface);
  border: 1px solid var(--border-color);
  padding: 20px;
  border-radius: var(--radius);
  box-shadow: 0 4px 16px rgba(0, 0, 0, 0.5);
  width: 100%;
  max-width: 440px;
`;

const ModalHeader = styled.div`
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 16px;

  h2 {
    margin: 0;
    font-size: 1.1rem;
  }

  button {
    background: none;
    border: none;
    font-size: 1.4rem;
    line-height: 1;
    color: var(--text-muted);
    cursor: pointer;
    padding: 4px;
  }

  button:hover {
    color: var(--text-bright);
  }
`;

const STATUS_ORDER = { waiting: 0, playing: 1, finished: 2 };

function Lobby() {
  const [rooms, setRooms] = useState([]);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [newRoomName, setNewRoomName] = useState('');
  const [selectedGameType, setSelectedGameType] = useState('go-in-row');
  const [availableGameTypes, setAvailableGameTypes] = useState([]);
  const [joinError, setJoinError] = useState('');
  const [createError, setCreateError] = useState('');
  const [roomsLoading, setRoomsLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [joiningRoom, setJoiningRoom] = useState(null);
  const [showFinished, setShowFinished] = useState(false);

  const { socket, connected, emitWithAck } = useSocket();
  const { user } = useAuth();
  const navigate = useNavigate();

  // Check authentication
  useEffect(() => {
    if (!user) {
      navigate('/');
    }
  }, [user, navigate]);

  // Get rooms list and available game types
  useEffect(() => {
    if (socket && connected) {
      // Initial rooms list
      socket.emit('getRooms', (roomsList) => {
        setRooms(roomsList);
        setRoomsLoading(false);
      });

      // Get available game types
      socket.emit('getGameTypes', (gameTypes) => {
        setAvailableGameTypes(gameTypes);
        if (gameTypes.length > 0) {
          setSelectedGameType(gameTypes[0].id);
        }
      });

      // Listen for rooms list updates
      socket.on('roomsList', (updatedRooms) => {
        setRooms(updatedRooms);
      });

      return () => {
        socket.off('roomsList');
      };
    }
  }, [socket, connected]);

  const openCreateModal = () => {
    setCreateError('');
    setShowCreateModal(true);
  };

  const closeCreateModal = () => {
    setCreateError('');
    setShowCreateModal(false);
  };

  const handleCreateRoom = async (e) => {
    e.preventDefault();
    setCreateError('');

    if (!newRoomName.trim()) {
      setCreateError('Room name is required');
      return;
    }

    setCreating(true);
    try {
      console.log('Creating room...', { roomName: newRoomName, gameType: selectedGameType });
      const response = await emitWithAck('createRoom', {
        roomName: newRoomName,
        gameType: selectedGameType
      });
      console.log('Room created:', response);
      setShowCreateModal(false);
      setNewRoomName('');
      navigate(`/game/${response.roomId}`);
    } catch (err) {
      console.error('Error creating room:', err);
      setCreateError(err.message || 'Failed to create room. Please try again.');
    } finally {
      setCreating(false);
    }
  };

  const handleJoinRoom = async (roomId) => {
    try {
      setJoinError('');
      setJoiningRoom(roomId);
      console.log('Joining room:', roomId);
      await emitWithAck('joinRoom', { roomId });
      navigate(`/game/${roomId}`);
    } catch (err) {
      console.error('Error joining room:', err);
      setJoinError(err.message || 'Failed to join room. Please try again.');
    } finally {
      setJoiningRoom(null);
    }
  };

  const isJoinable = (room) =>
    room.status === 'waiting' &&
    room.players.length < room.maxPlayers &&
    joiningRoom !== room.id;

  const statusLabel = (room) => {
    if (joiningRoom === room.id) return <span className="status joining">Joining…</span>;
    if (room.status === 'playing') return <span className="status playing">Playing</span>;
    if (room.status === 'finished') return <span className="status finished">Finished</span>;
    if (room.players.length >= room.maxPlayers) return <span className="status full">Full</span>;
    return <span className="status join">Join</span>;
  };

  const formatCreated = (createdAt) => {
    const date = new Date(createdAt);
    const now = new Date();
    const sameDay = date.toDateString() === now.toDateString();
    return sameDay
      ? date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
      : date.toLocaleDateString();
  };

  // Joinable rooms first, then in-progress, then finished; newest first within a group
  const visibleRooms = rooms
    .filter(room => showFinished || room.status !== 'finished')
    .sort((a, b) => {
      const statusDiff = (STATUS_ORDER[a.status] ?? 3) - (STATUS_ORDER[b.status] ?? 3);
      if (statusDiff !== 0) return statusDiff;
      return new Date(b.createdAt) - new Date(a.createdAt);
    });

  const hasFinishedRooms = rooms.some(room => room.status === 'finished');

  const renderRooms = () => {
    if (!connected) {
      return (
        <EmptyState>
          <div className="loading-spinner" style={{ margin: '0 auto 16px' }} />
          <h3>Connecting to server…</h3>
          <p>The game list will appear as soon as the connection is up.</p>
        </EmptyState>
      );
    }

    if (roomsLoading) {
      return (
        <div className="loading">
          <div className="loading-spinner"></div>
          <p>Loading games…</p>
        </div>
      );
    }

    if (visibleRooms.length === 0) {
      return (
        <EmptyState>
          <h3>No open games right now</h3>
          <p>Create one and invite a friend to start playing.</p>
          <button className="btn" style={{ marginTop: '16px' }} onClick={openCreateModal}>
            Create a game
          </button>
        </EmptyState>
      );
    }

    return (
      <TableWrap>
        <GamesTable>
          <thead>
            <tr>
              <th>Room</th>
              <th className="col-host">Host</th>
              <th>Players</th>
              <th className="col-created">Created</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            {visibleRooms.map((room) => {
              const joinable = isJoinable(room);
              return (
                <tr
                  key={room.id}
                  className={`${joinable ? 'joinable' : ''} ${room.status === 'finished' ? 'finished' : ''}`}
                  onClick={joinable ? () => handleJoinRoom(room.id) : undefined}
                  onKeyDown={
                    joinable
                      ? (e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            handleJoinRoom(room.id);
                          }
                        }
                      : undefined
                  }
                  tabIndex={joinable ? 0 : undefined}
                  role={joinable ? 'button' : undefined}
                  aria-label={joinable ? `Join room ${room.name}` : undefined}
                >
                  <td className="room-name">{room.name}</td>
                  <td className="col-host">{room.createdBy}</td>
                  <td>
                    {room.players.map((player) => player.username).join(', ') || '—'}{' '}
                    <span className="players-count">
                      ({room.players.length}/{room.maxPlayers})
                    </span>
                  </td>
                  <td className="col-created">{formatCreated(room.createdAt)}</td>
                  <td>{statusLabel(room)}</td>
                </tr>
              );
            })}
          </tbody>
        </GamesTable>
      </TableWrap>
    );
  };

  return (
    <div>
      <Header>
        <h1>Lobby</h1>
        <button className="btn" onClick={openCreateModal}>Create a game</button>
      </Header>

      {joinError && (
        <div className="alert alert-danger">
          {joinError}
        </div>
      )}

      {connected && !roomsLoading && (
        <ListControls>
          <span className="count">
            {visibleRooms.length === 1
              ? '1 game'
              : `${visibleRooms.length} games`}
          </span>
          {hasFinishedRooms && (
            <label>
              <input
                type="checkbox"
                checked={showFinished}
                onChange={(e) => setShowFinished(e.target.checked)}
              />
              Show finished games
            </label>
          )}
        </ListControls>
      )}

      {renderRooms()}

      {showCreateModal && (
        <Modal
          onClick={(e) => {
            if (e.target === e.currentTarget) closeCreateModal();
          }}
        >
          <ModalContent role="dialog" aria-modal="true" aria-label="Create a game">
            <ModalHeader>
              <h2>Create a game</h2>
              <button type="button" aria-label="Close" onClick={closeCreateModal}>&times;</button>
            </ModalHeader>

            {createError && (
              <div className="alert alert-danger">
                {createError}
              </div>
            )}

            <form onSubmit={handleCreateRoom}>
              <div className="form-group">
                <label htmlFor="roomName">Room name</label>
                <input
                  type="text"
                  id="roomName"
                  className="form-control"
                  value={newRoomName}
                  onChange={(e) => setNewRoomName(e.target.value)}
                  placeholder="Enter room name"
                  autoFocus
                  required
                />
              </div>

              <div className="form-group" style={{ marginTop: '15px' }}>
                <label htmlFor="gameType">Game</label>
                <select
                  id="gameType"
                  className="form-control"
                  value={selectedGameType}
                  onChange={(e) => setSelectedGameType(e.target.value)}
                >
                  {availableGameTypes.length > 0 ? (
                    availableGameTypes.map(gameType => (
                      <option key={gameType.id} value={gameType.id}>
                        {gameType.name}
                      </option>
                    ))
                  ) : (
                    <option value="go-in-row">Go in Row</option>
                  )}
                </select>
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', marginTop: '20px' }}>
                <button type="button" className="btn btn-secondary" onClick={closeCreateModal}>
                  Cancel
                </button>
                <button type="submit" className="btn" disabled={creating}>
                  {creating ? 'Creating...' : 'Create'}
                </button>
              </div>
            </form>
          </ModalContent>
        </Modal>
      )}
    </div>
  );
}

export default Lobby;
