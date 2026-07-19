import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useSocket } from '../contexts/SocketContext';
import { useAuth } from '../contexts/AuthContext';
import styled from 'styled-components';

const LobbyContainer = styled.div`
  padding: 4px;
`;

const Header = styled.div`
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
  margin-bottom: 20px;
  padding-bottom: 14px;
  border-bottom: 1px solid var(--border-color);

  h1 {
    font-size: 1.6rem;
  }

  .header-actions {
    display: flex;
    align-items: center;
    gap: 10px;
    flex-wrap: wrap;
  }

  .welcome {
    color: var(--text-muted);
  }

  .welcome strong {
    color: var(--text-color);
  }

  @media (max-width: 768px) {
    flex-direction: column;
    align-items: flex-start;
  }
`;

const ListControls = styled.div`
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
  margin-bottom: 16px;

  h2 {
    font-size: 1rem;
    color: var(--text-muted);
    font-weight: 600;
  }

  label {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: 14px;
    color: var(--text-muted);
    cursor: pointer;
    user-select: none;
  }
`;

const RoomsGrid = styled.div`
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(280px, 1fr));
  gap: 16px;
`;

const RoomCard = styled.div`
  background-color: var(--surface);
  border: 1px solid var(--border-color);
  border-radius: var(--radius);
  overflow: hidden;
  transition: transform 0.15s ease, border-color 0.15s ease;
  opacity: ${props => (props.$dimmed ? 0.6 : 1)};

  &:hover {
    transform: translateY(-3px);
    border-color: var(--surface-3);
  }
`;

const RoomHeader = styled.div`
  background-color: var(--surface-2);
  padding: 12px 15px;
  font-weight: bold;
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;

  div {
    overflow-wrap: anywhere;
  }
`;

const RoomBody = styled.div`
  padding: 12px 15px;
  font-size: 14px;
  color: var(--text-muted);

  p {
    margin-bottom: 2px;
  }

  strong {
    color: var(--text-color);
    font-weight: 600;
  }
`;

const RoomFooter = styled.div`
  border-top: 1px solid var(--border-color);
  padding: 12px 15px;
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;

  .room-players {
    font-size: 13px;
    color: var(--text-muted);
    overflow-wrap: anywhere;
  }
`;

const EmptyState = styled.div`
  text-align: center;
  padding: 48px 20px;
  background-color: var(--surface);
  border: 1px dashed var(--border-color);
  border-radius: var(--radius);
  color: var(--text-muted);

  h3 {
    color: var(--text-color);
    margin-bottom: 8px;
  }
`;

const Modal = styled.div`
  position: fixed;
  top: 0;
  left: 0;
  right: 0;
  bottom: 0;
  background-color: rgba(8, 10, 20, 0.75);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 1000;
  padding: 16px;
`;

const ModalContent = styled.div`
  background-color: var(--surface);
  border: 1px solid var(--border-color);
  padding: 24px;
  border-radius: var(--radius);
  box-shadow: var(--box-shadow);
  width: 100%;
  max-width: 500px;
`;

const ModalHeader = styled.div`
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 20px;

  h2 {
    margin: 0;
    font-size: 1.3rem;
  }

  button {
    background: none;
    border: none;
    font-size: 1.5rem;
    line-height: 1;
    color: var(--text-muted);
    cursor: pointer;
    padding: 4px;
  }

  button:hover {
    color: var(--text-color);
  }
`;

const Badge = styled.span`
  display: inline-block;
  padding: 0.25rem 0.55rem;
  font-size: 0.7rem;
  font-weight: bold;
  border-radius: 999px;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  flex-shrink: 0;

  &.waiting {
    background-color: rgba(47, 191, 130, 0.15);
    color: #6fe0b2;
  }

  &.playing {
    background-color: rgba(91, 124, 250, 0.18);
    color: #a4b6ff;
  }

  &.finished {
    background-color: var(--surface-3);
    color: var(--text-muted);
  }
`;

const GAME_TYPE_LABELS = {
  'tic-tac-toe': 'Tic-tac-toe',
  'go-in-row': 'Go in Row'
};

const STATUS_ORDER = { waiting: 0, playing: 1, finished: 2 };

function Lobby() {
  const [rooms, setRooms] = useState([]);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [newRoomName, setNewRoomName] = useState('');
  const [selectedGameType, setSelectedGameType] = useState('tic-tac-toe');
  const [availableGameTypes, setAvailableGameTypes] = useState([]);
  const [joinError, setJoinError] = useState('');
  const [createError, setCreateError] = useState('');
  const [roomsLoading, setRoomsLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [joiningRoom, setJoiningRoom] = useState(null);
  const [showFinished, setShowFinished] = useState(false);

  const { socket, connected, emitWithAck } = useSocket();
  const { user, logout } = useAuth();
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

  const handleLogout = () => {
    logout();
    navigate('/');
  };

  const joinButtonLabel = (room) => {
    if (joiningRoom === room.id) return 'Joining...';
    if (room.status === 'playing') return 'In progress';
    if (room.status === 'finished') return 'Finished';
    if (room.players.length >= room.maxPlayers) return 'Full';
    return 'Join';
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
          <p>The room list will appear as soon as the connection is up.</p>
        </EmptyState>
      );
    }

    if (roomsLoading) {
      return (
        <div className="loading">
          <div className="loading-spinner"></div>
          <p>Loading rooms…</p>
        </div>
      );
    }

    if (visibleRooms.length === 0) {
      return (
        <EmptyState>
          <h3>No open games right now</h3>
          <p>Create a room and invite a friend to start playing.</p>
          <button className="btn" style={{ marginTop: '16px' }} onClick={openCreateModal}>
            Create Room
          </button>
        </EmptyState>
      );
    }

    return (
      <RoomsGrid>
        {visibleRooms.map((room) => (
          <RoomCard key={room.id} $dimmed={room.status === 'finished'}>
            <RoomHeader>
              <div>{room.name}</div>
              <Badge className={room.status}>{room.status}</Badge>
            </RoomHeader>
            <RoomBody>
              <p>Game: <strong>{GAME_TYPE_LABELS[room.gameType] || room.gameType || 'Tic-tac-toe'}</strong></p>
              <p>Host: <strong>{room.createdBy}</strong></p>
              <p>Players: <strong>{room.players.length}/{room.maxPlayers}</strong></p>
              <p>Created: {new Date(room.createdAt).toLocaleString()}</p>
            </RoomBody>
            <RoomFooter>
              <div className="room-players">
                {room.players.map((player) => player.username).join(', ')}
              </div>
              <button
                className="btn btn-sm"
                disabled={room.players.length >= room.maxPlayers || room.status !== 'waiting' || joiningRoom === room.id}
                onClick={() => handleJoinRoom(room.id)}
              >
                {joinButtonLabel(room)}
              </button>
            </RoomFooter>
          </RoomCard>
        ))}
      </RoomsGrid>
    );
  };

  return (
    <LobbyContainer>
      <Header>
        <h1>Game Lobby</h1>
        <div className="header-actions">
          <span className="welcome">Signed in as <strong>{user?.username}</strong></span>
          <button className="btn" onClick={openCreateModal}>Create Room</button>
          <button className="btn btn-secondary" onClick={handleLogout}>Logout</button>
        </div>
      </Header>

      {joinError && (
        <div className="alert alert-danger">
          {joinError}
        </div>
      )}

      {connected && !roomsLoading && (
        <ListControls>
          <h2>
            {visibleRooms.length === 1
              ? '1 room'
              : `${visibleRooms.length} rooms`}
          </h2>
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
          <ModalContent role="dialog" aria-modal="true" aria-label="Create new room">
            <ModalHeader>
              <h2>Create New Room</h2>
              <button type="button" aria-label="Close" onClick={closeCreateModal}>&times;</button>
            </ModalHeader>

            {createError && (
              <div className="alert alert-danger">
                {createError}
              </div>
            )}

            <form onSubmit={handleCreateRoom}>
              <div className="form-group">
                <label htmlFor="roomName">Room Name</label>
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
                <label htmlFor="gameType">Game Type</label>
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
                    <option value="tic-tac-toe">Tic-tac-toe</option>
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
    </LobbyContainer>
  );
}

export default Lobby;
