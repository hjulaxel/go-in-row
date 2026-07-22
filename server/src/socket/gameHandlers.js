const { v4: uuidv4 } = require('uuid');
const gameRegistry = require('../game/GameRegistry');

// In-memory storage for active games
const activeGames = new Map();

// Per-room move history for takebacks: snapshots of the game state taken
// before each applied move, tagged with the mover (engine never stored)
const gameHistories = new Map();

/**
 * Start a new game in a room
 * @param {Server} io - Socket.IO server instance
 * @param {string} roomId - Room ID
 * @param {Map} rooms - Rooms map from main socket handler
 */
function startGame(io, roomId, rooms) {
  const room = rooms.get(roomId);
  
  if (!room || room.players.length < 2) return;
  
  // Make sure players array is properly formed with exactly 2 players
  const validPlayers = room.players.slice(0, room.maxPlayers);
  if (validPlayers.length < 2) {
    console.error('Cannot start game: need at least 2 players');
    return;
  }
  
  room.status = 'playing';
  
  try {
    // Create game engine based on room's gameType (default to go-in-row if not specified)
    const gameType = room.gameType || 'go-in-row';
    const gameEngine = gameRegistry.createGameEngine(gameType);
    
    // Initialize game state
    const gameState = gameEngine.initializeGame(validPlayers);
    
    console.log('Starting game:', {
      roomId,
      gameType,
      players: gameState.players.map(p => ({ userId: p.userId, username: p.username, symbol: p.symbol })),
      currentTurn: gameState.currentTurn
    });
    
    // Store game engine with the game state
    gameState._engine = gameEngine;
    activeGames.set(roomId, gameState);
    gameHistories.set(roomId, []);

    // Notify players that game has started (don't send engine to clients)
    const { _engine, ...gameStatePayload } = gameState;
    io.to(roomId).emit('gameStarted', gameStatePayload);
  } catch (error) {
    console.error('Error starting game:', error);
    room.status = 'waiting';
    io.to(roomId).emit('gameError', { message: 'Failed to start game' });
  }
}

/**
 * Process a game move
 * @param {Server} io - Socket.IO server instance
 * @param {string} roomId - Room ID
 * @param {Object} move - Move details
 * @param {string} userId - User ID making the move
 * @param {Map} rooms - Rooms map from main socket handler
 */
function processGameMove(io, roomId, move, userId, rooms) {
  const gameState = activeGames.get(roomId);
  
  if (!gameState) {
    return { error: 'Game not found' };
  }
  
  // Get the game engine
  const gameEngine = gameState._engine;
  if (!gameEngine) {
    return { error: 'Game engine not found' };
  }
  
  // Process the move (never let a malformed move crash the server)
  let result;
  try {
    result = gameEngine.processMove(gameState, move, userId);
  } catch (error) {
    console.error('Error processing move:', error);
    return { error: 'Invalid move' };
  }

  if (result.error) {
    return result;
  }

  // Snapshot the pre-move state so an accepted takeback can revert to it
  // (the engine clones the state on every move, so this object stays intact)
  const { _engine: _preEngine, ...preMoveState } = gameState;
  const history = gameHistories.get(roomId) || [];
  history.push({ mover: userId, state: preMoveState });
  gameHistories.set(roomId, history);

  // Store updated game state with engine
  const updatedState = result.gameState;
  updatedState.pendingRequest = null; // making a move voids any open draw/takeback request
  updatedState._engine = gameEngine;
  activeGames.set(roomId, updatedState);

  // Send update to clients (don't send engine to clients)
  const { _engine, ...statePayload } = updatedState;
  io.to(roomId).emit('gameUpdate', statePayload);

  // Handle game over
  if (updatedState.status === 'finished') {
    io.to(roomId).emit('gameOver', {
      winner: updatedState.winner,
      winningLine: updatedState.winningLine,
      reason: updatedState.endReason || null
    });

    // Update room status
    const room = rooms.get(roomId);
    if (room) {
      room.status = 'finished';
      io.emit('roomsList', Array.from(rooms.values()));
    }
  }

  return { success: true };
}

/**
 * Look up an active game and validate that a user is one of its players
 * @param {string} roomId - Room ID
 * @param {string} userId - User ID to validate
 * @returns {Object} { gameState, player, opponent } or { error }
 */
function getPlayerContext(roomId, userId) {
  const gameState = activeGames.get(roomId);
  if (!gameState) {
    return { error: 'Game not found' };
  }
  if (gameState.status !== 'playing') {
    return { error: 'Game is not active' };
  }
  const player = gameState.players.find(p => p.userId === userId);
  if (!player) {
    return { error: 'You are not a player in this game' };
  }
  const opponent = gameState.players.find(p => p.userId !== userId);
  return { gameState, player, opponent };
}

/**
 * Broadcast a finished game to the room and mark the room as finished
 * @param {Server} io - Socket.IO server instance
 * @param {string} roomId - Room ID
 * @param {Map} rooms - Rooms map from main socket handler
 * @param {Object} gameState - Finished game state (with engine attached)
 */
function broadcastGameEnd(io, roomId, rooms, gameState) {
  const { _engine, ...statePayload } = gameState;
  io.to(roomId).emit('gameUpdate', statePayload);
  io.to(roomId).emit('gameOver', {
    winner: gameState.winner,
    winningLine: gameState.winningLine || null,
    reason: gameState.endReason || null
  });

  const room = rooms.get(roomId);
  if (room) {
    room.status = 'finished';
    io.emit('roomsList', Array.from(rooms.values()));
  }
}

/**
 * Resign the game; the opponent wins immediately
 * @param {Server} io - Socket.IO server instance
 * @param {string} roomId - Room ID
 * @param {string} userId - User ID of the resigning player
 * @param {Map} rooms - Rooms map from main socket handler
 */
function resignGame(io, roomId, userId, rooms) {
  const context = getPlayerContext(roomId, userId);
  if (context.error) {
    return context;
  }
  const { gameState, opponent } = context;

  gameState.status = 'finished';
  gameState.winner = opponent ? opponent.userId : null;
  gameState.endReason = 'resignation';
  gameState.resignedBy = userId;
  gameState.pendingRequest = null;
  broadcastGameEnd(io, roomId, rooms, gameState);

  return { success: true };
}

/**
 * Offer the opponent a draw
 * @param {Server} io - Socket.IO server instance
 * @param {string} roomId - Room ID
 * @param {string} userId - User ID of the offering player
 */
function offerDraw(io, roomId, userId) {
  const context = getPlayerContext(roomId, userId);
  if (context.error) {
    return context;
  }
  const { gameState, player } = context;

  if (gameState.pendingRequest) {
    return { error: 'Another request is already waiting for an answer' };
  }

  gameState.pendingRequest = { type: 'draw', from: userId, fromUsername: player.username };
  const { _engine, ...statePayload } = gameState;
  io.to(roomId).emit('gameUpdate', statePayload);

  return { success: true };
}

/**
 * Ask the opponent to take back the requester's last move
 * @param {Server} io - Socket.IO server instance
 * @param {string} roomId - Room ID
 * @param {string} userId - User ID of the requesting player
 */
function requestTakeback(io, roomId, userId) {
  const context = getPlayerContext(roomId, userId);
  if (context.error) {
    return context;
  }
  const { gameState, player } = context;

  if (gameState.pendingRequest) {
    return { error: 'Another request is already waiting for an answer' };
  }

  const history = gameHistories.get(roomId) || [];
  if (!history.some(entry => entry.mover === userId)) {
    return { error: 'You have no move to take back' };
  }

  gameState.pendingRequest = { type: 'takeback', from: userId, fromUsername: player.username };
  const { _engine, ...statePayload } = gameState;
  io.to(roomId).emit('gameUpdate', statePayload);

  return { success: true };
}

/**
 * Accept or decline the pending draw/takeback request
 * @param {Server} io - Socket.IO server instance
 * @param {string} roomId - Room ID
 * @param {string} userId - User ID of the responding player
 * @param {boolean} accept - Whether the request is accepted
 * @param {Map} rooms - Rooms map from main socket handler
 */
function respondToRequest(io, roomId, userId, accept, rooms) {
  const context = getPlayerContext(roomId, userId);
  if (context.error) {
    return context;
  }
  const { gameState, player } = context;

  const request = gameState.pendingRequest;
  if (!request) {
    return { error: 'There is no request to respond to' };
  }
  if (request.from === userId) {
    return { error: 'You cannot respond to your own request' };
  }

  if (!accept) {
    gameState.pendingRequest = null;
    const { _engine, ...statePayload } = gameState;
    io.to(roomId).emit('gameUpdate', statePayload);
    io.to(roomId).emit('requestDeclined', {
      type: request.type,
      by: userId,
      byUsername: player.username
    });
    return { success: true };
  }

  if (request.type === 'draw') {
    gameState.status = 'finished';
    gameState.winner = 'draw';
    gameState.endReason = 'agreement';
    gameState.pendingRequest = null;
    broadcastGameEnd(io, roomId, rooms, gameState);
    return { success: true };
  }

  if (request.type === 'takeback') {
    // Revert to the position before the requester's most recent move
    // (this also undoes any replies made after it, as in a standard takeback)
    const history = gameHistories.get(roomId) || [];
    let revertIndex = -1;
    for (let i = history.length - 1; i >= 0; i--) {
      if (history[i].mover === request.from) {
        revertIndex = i;
        break;
      }
    }
    if (revertIndex === -1) {
      gameState.pendingRequest = null;
      const { _engine, ...statePayload } = gameState;
      io.to(roomId).emit('gameUpdate', statePayload);
      return { error: 'No move to take back' };
    }

    const engine = gameState._engine;
    const restored = JSON.parse(JSON.stringify(history[revertIndex].state));
    restored.pendingRequest = null;
    restored._engine = engine;
    gameHistories.set(roomId, history.slice(0, revertIndex));
    activeGames.set(roomId, restored);

    const { _engine, ...statePayload } = restored;
    io.to(roomId).emit('gameUpdate', statePayload);
    return { success: true };
  }

  return { error: 'Unknown request type' };
}

/**
 * Restart a game
 * @param {Server} io - Socket.IO server instance
 * @param {string} roomId - Room ID
 * @param {string} userId - User ID requesting restart
 * @param {Map} rooms - Rooms map from main socket handler
 */
function restartGame(io, roomId, userId, rooms) {
  const room = rooms.get(roomId);
  
  if (!room) {
    return { error: 'Room not found' };
  }
  
  if (room.creatorId !== userId) {
    return { error: 'Only the room creator can restart the game' };
  }
  
  if (room.status !== 'finished') {
    return { error: 'Can only restart finished games' };
  }
  
  // Reset room status
  room.status = 'waiting';
  
  // Remove old game
  activeGames.delete(roomId);
  gameHistories.delete(roomId);
  
  // Notify players
  io.to(roomId).emit('gameRestarted', { roomId });
  
  // Start new game if enough players
  if (room.players.length >= 2) {
    setTimeout(() => {
      startGame(io, roomId, rooms);
    }, 200);
  }
  
  return { success: true };
}

/**
 * Get available game types
 * @returns {Array} Array of game types
 */
function getAvailableGameTypes() {
  return gameRegistry.getAvailableGames();
}

/**
 * Clean up game when a room is deleted
 * @param {string} roomId - Room ID
 */
function cleanupGame(roomId) {
  activeGames.delete(roomId);
  gameHistories.delete(roomId);
}

/**
 * Get active game for a room
 * @param {string} roomId - Room ID
 * @returns {Object|null} Game state or null if not found
 */
function getActiveGame(roomId) {
  const gameState = activeGames.get(roomId);
  if (gameState) {
    // Create a copy without the engine
    const { _engine, ...gameCopy } = gameState;
    return gameCopy;
  }
  return null;
}

module.exports = {
  startGame,
  processGameMove,
  restartGame,
  resignGame,
  offerDraw,
  requestTakeback,
  respondToRequest,
  getAvailableGameTypes,
  cleanupGame,
  getActiveGame
};
