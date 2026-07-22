const { v4: uuidv4 } = require('uuid');
const gameHandlers = require('./gameHandlers');
const gameRegistry = require('../game/GameRegistry');

// In-memory storage
const rooms = new Map();
const sessions = new Map();

// Pending removal timers for disconnected players (key: `${roomId}:${userId}`)
const disconnectTimers = new Map();
const DISCONNECT_GRACE_MS = 60 * 1000;

/**
 * Setup Socket.IO event handlers
 * @param {Server} io - Socket.IO server instance
 */
function setupSocketHandlers(io) {
  // Middleware for session handling
  io.use((socket, next) => {
    const sessionId = socket.handshake.auth.sessionId;
    if (sessionId) {
      // Reconnection logic
      const existingSession = sessions.get(sessionId);
      if (existingSession) {
        socket.sessionId = sessionId;
        socket.userId = existingSession.userId;
        socket.username = existingSession.username;
        // Mark the session as live again and cancel any pending cleanup
        existingSession.connected = true;
        if (existingSession.cleanupTimer) {
          clearTimeout(existingSession.cleanupTimer);
          existingSession.cleanupTimer = null;
        }
        console.log(`User reconnected: ${socket.username}, userId: ${socket.userId}`);
        return next();
      }
    }
    
    // New connection
    socket.sessionId = uuidv4();
    socket.userId = uuidv4();
    console.log(`New connection assigned userId: ${socket.userId}`);
    next();
  });

  io.on('connection', (socket) => {
    console.log(`User connected: ${socket.id}`);
    
    // Send session details to the client
    socket.emit('session', {
      sessionId: socket.sessionId,
      userId: socket.userId
    });

    // Handle user registration
    socket.on('register', ({ username }, callback) => {
      if (!username || username.trim() === '') {
        return callback({ error: 'Username is required' });
      }
      
      socket.username = username.trim();

      // Save session (preserve any existing session object and cancel pending cleanup)
      const existingSession = sessions.get(socket.sessionId);
      if (existingSession) {
        if (existingSession.cleanupTimer) {
          clearTimeout(existingSession.cleanupTimer);
          existingSession.cleanupTimer = null;
        }
        existingSession.userId = socket.userId;
        existingSession.username = socket.username;
        existingSession.connected = true;
      } else {
        sessions.set(socket.sessionId, {
          userId: socket.userId,
          username: socket.username,
          connected: true
        });
      }
      
      console.log(`User registered: ${socket.username}, userId: ${socket.userId}`);
      
      // Send session details back to client
      socket.emit('session', {
        sessionId: socket.sessionId,
        userId: socket.userId
      });
      
      callback({ 
        success: true,
        userId: socket.userId,
        username: socket.username
      });
    });  

    // Handle room creation
    socket.on('createRoom', ({ roomName, maxPlayers = 2, gameType = 'go-in-row' }, callback) => {
      console.log(`Create room request - User: ${socket.username}, Game: ${gameType}, Max: ${maxPlayers}`);
      const startTime = Date.now();
      
      if (!socket.username) {
        console.log('Room creation failed: User not registered');
        return callback({ error: 'User not registered' });
      }

      // Validate game type
      try {
        const gameConfig = gameRegistry.getGameConfig(gameType);
        if (!gameConfig) {
          console.log(`Room creation failed: Invalid game type: ${gameType}`);
          return callback({ error: 'Invalid game type' });
        }
        
        // Use game config to validate maxPlayers
        if (maxPlayers < gameConfig.minPlayers || maxPlayers > gameConfig.maxPlayers) {
          maxPlayers = gameConfig.maxPlayers;
        }
      } catch (error) {
        console.error('Error validating game type:', error);
        return callback({ error: 'Invalid game type' });
      }

      const roomId = uuidv4();
      const room = {
        id: roomId,
        name: roomName,
        creatorId: socket.userId,
        createdBy: socket.username, // Add creator name for display
        players: [{ userId: socket.userId, username: socket.username }],
        maxPlayers,
        gameType,
        status: 'waiting',
        createdAt: new Date().toISOString()
      };

      rooms.set(roomId, room);
      socket.join(roomId);

      const duration = Date.now() - startTime;
      console.log(`Room created successfully: ${roomId} in ${duration}ms`);
      
      callback({ success: true, roomId });
      io.emit('roomsList', Array.from(rooms.values()));
    });

    // Handle getting rooms list
    socket.on('getRooms', (callback) => {
      callback(Array.from(rooms.values()));
    });
  
    // Handle getting available game types
    socket.on('getGameTypes', (callback) => {
      const gameTypes = gameRegistry.getAvailableGameTypes();
      callback(gameTypes);
    });

    // Handle joining a room
    socket.on('joinRoom', ({ roomId }, callback) => {
      console.log(`Join room request - User: ${socket.username}, Room: ${roomId}`);
      const startTime = Date.now();
      
      if (!socket.username) {
        console.log('Join room failed: User not registered');
        return callback({ error: 'User not registered' });
      }

      const room = rooms.get(roomId);
      if (!room) {
        console.log(`Join room failed: Room not found: ${roomId}`);
        return callback({ error: 'Room not found' });
      }

      // Check if player is already in the room
      const playerIndex = room.players.findIndex(p => p.userId === socket.userId);
      if (playerIndex >= 0) {
        console.log(`Player rejoining room: ${socket.username}`);
        // Player is rejoining, update their socket ID
        room.players[playerIndex].disconnected = false;
        cancelDisconnectTimer(roomId, socket.userId);
        socket.join(roomId);
        
        // If game is active, send current game state
        const game = gameHandlers.getActiveGame(roomId);
        if (game) {
          callback({ success: true, room, game });
        } else {
          callback({ success: true, room });
        }
        
        const duration = Date.now() - startTime;
        console.log(`Player rejoined in ${duration}ms`);
        return;
      }

      // Check if room is full
      if (room.players.length >= room.maxPlayers) {
        console.log('Join room failed: Room is full');
        return callback({ error: 'Room is full' });
      }

      // Add player to room
      room.players.push({ userId: socket.userId, username: socket.username });
      socket.join(roomId);

      const duration = Date.now() - startTime;
      console.log(`Player joined room: ${socket.username} in ${duration}ms`);

      // Notify room about new player
      io.to(roomId).emit('playerJoined', { 
        userId: socket.userId, 
        username: socket.username,
        room: room // Send the complete room object
      });

      // Update rooms list for everyone
      io.emit('roomsList', Array.from(rooms.values()));

      callback({ success: true, room });

      // Start game if room is full
      if (room.players.length === room.maxPlayers) {
        console.log(`Room full, starting game in 200ms: ${roomId}`);
        // Add small delay to ensure all clients process playerJoined event first
        setTimeout(() => {
          gameHandlers.startGame(io, roomId, rooms);
        }, 200);
      }
    });

    // Handle leaving a room
    socket.on('leaveRoom', ({ roomId }, callback) => {
      leaveRoom(io, socket, roomId);
      if (callback) callback({ success: true });
    });

    // Handle game moves
    socket.on('gameMove', ({ roomId, move }) => {
      // Process the move using the game handler
      const result = gameHandlers.processGameMove(io, roomId, move, socket.userId, rooms);
      
      // Handle errors
      if (result && result.error) {
        socket.emit('gameError', { message: result.error });
      }
    });

    // Handle chat messages
    socket.on('sendMessage', ({ roomId, message }) => {
      if (!socket.username || !message || message.trim() === '') return;
      
      const room = rooms.get(roomId);
      if (!room) return;

      // Only players in the room may send messages to it
      if (!room.players.some(p => p.userId === socket.userId)) return;

      const chatMessage = {
        id: uuidv4(),
        userId: socket.userId,
        username: socket.username,
        message: message.trim(),
        timestamp: new Date().toISOString()
      };
      
      io.to(roomId).emit('newMessage', chatMessage);
    });

    // Handle game restart request
    socket.on('restartGame', ({ roomId }, callback) => {
      const result = gameHandlers.restartGame(io, roomId, socket.userId, rooms);
      
      // Only call the callback if it's a function
      if (typeof callback === 'function') {
        if (result.error) {
          return callback({ error: result.error });
        }
        callback({ success: true });
      }
    });

    // Handle a player resigning the game
    socket.on('resign', ({ roomId }, callback) => {
      const result = gameHandlers.resignGame(io, roomId, socket.userId, rooms);
      if (typeof callback === 'function') {
        if (result.error) {
          return callback({ error: result.error });
        }
        callback({ success: true });
      }
    });

    // Handle a draw offer to the opponent
    socket.on('offerDraw', ({ roomId }, callback) => {
      const result = gameHandlers.offerDraw(io, roomId, socket.userId);
      if (typeof callback === 'function') {
        if (result.error) {
          return callback({ error: result.error });
        }
        callback({ success: true });
      }
    });

    // Handle a takeback request to the opponent
    socket.on('requestTakeback', ({ roomId }, callback) => {
      const result = gameHandlers.requestTakeback(io, roomId, socket.userId);
      if (typeof callback === 'function') {
        if (result.error) {
          return callback({ error: result.error });
        }
        callback({ success: true });
      }
    });

    // Handle accepting/declining the pending draw or takeback request
    socket.on('respondRequest', ({ roomId, accept }, callback) => {
      const result = gameHandlers.respondToRequest(io, roomId, socket.userId, !!accept, rooms);
      if (typeof callback === 'function') {
        if (result.error) {
          return callback({ error: result.error });
        }
        callback({ success: true });
      }
    });

    // Handle disconnection
    socket.on('disconnect', () => {
      console.log(`User disconnected: ${socket.id}`);
      
      // Update user session
      if (socket.sessionId) {
        const session = sessions.get(socket.sessionId);
        if (session) {
          session.connected = false;
          // Keep session data for reconnection
          if (session.cleanupTimer) clearTimeout(session.cleanupTimer);
          session.cleanupTimer = setTimeout(() => {
            // Clean up session if no reconnection after 1 hour
            const currentSession = sessions.get(socket.sessionId);
            if (currentSession && !currentSession.connected) {
              sessions.delete(socket.sessionId);
            }
          }, 60 * 60 * 1000);
        }
      }

      // Mark the player as disconnected in their rooms and only remove them
      // after a grace period, so a quick reconnect can resume the game
      for (const [roomId, room] of rooms.entries()) {
        const player = room.players.find(p => p.userId === socket.userId);
        if (player) {
          player.disconnected = true;
          scheduleDisconnectRemoval(io, roomId, socket.userId);
        }
      }
    });
  });
}

/**
 * Handle a player leaving a room
 * @param {Server} io - Socket.IO server instance
 * @param {Socket} socket - Socket instance
 * @param {string} roomId - Room ID
 */
function leaveRoom(io, socket, roomId) {
  socket.leave(roomId);
  removePlayerFromRoom(io, roomId, socket.userId, socket.username);
}

/**
 * Remove a player from a room and clean up any game in progress
 * @param {Server} io - Socket.IO server instance
 * @param {string} roomId - Room ID
 * @param {string} userId - User ID of the leaving player
 * @param {string} username - Username of the leaving player
 */
function removePlayerFromRoom(io, roomId, userId, username) {
  const room = rooms.get(roomId);
  if (!room) return;

  cancelDisconnectTimer(roomId, userId);

  // Remove player from room
  const playerIndex = room.players.findIndex(p => p.userId === userId);
  if (playerIndex !== -1) {
    room.players.splice(playerIndex, 1);
  }

  // If room is empty, delete it
  if (room.players.length === 0) {
    rooms.delete(roomId);
    gameHandlers.cleanupGame(roomId);
    io.emit('roomsList', Array.from(rooms.values()));
    return;
  }

  // Hand over room ownership so remaining players can restart the game
  if (room.creatorId === userId) {
    room.creatorId = room.players[0].userId;
  }

  // If game was in progress, handle interruption
  if (room.status === 'playing') {
    const game = gameHandlers.getActiveGame(roomId);
    if (game) {
      // End the interrupted game so it can't linger as a stale 'playing' game
      gameHandlers.cleanupGame(roomId);
      io.to(roomId).emit('gameInterrupted', { userId, username });
    }
    room.status = 'waiting';
  }

  // Notify remaining players and update the room list for everyone
  io.to(roomId).emit('playerLeft', { userId, username, room });
  io.emit('roomsList', Array.from(rooms.values()));
}

/**
 * Schedule removal of a disconnected player after the grace period
 * @param {Server} io - Socket.IO server instance
 * @param {string} roomId - Room ID
 * @param {string} userId - User ID of the disconnected player
 */
function scheduleDisconnectRemoval(io, roomId, userId) {
  cancelDisconnectTimer(roomId, userId);
  const timerKey = `${roomId}:${userId}`;
  const timer = setTimeout(() => {
    disconnectTimers.delete(timerKey);
    const room = rooms.get(roomId);
    if (!room) return;
    const player = room.players.find(p => p.userId === userId);
    if (player && player.disconnected) {
      removePlayerFromRoom(io, roomId, userId, player.username);
    }
  }, DISCONNECT_GRACE_MS);
  disconnectTimers.set(timerKey, timer);
}

/**
 * Cancel a pending disconnect-removal timer
 * @param {string} roomId - Room ID
 * @param {string} userId - User ID
 */
function cancelDisconnectTimer(roomId, userId) {
  const timerKey = `${roomId}:${userId}`;
  const timer = disconnectTimers.get(timerKey);
  if (timer) {
    clearTimeout(timer);
    disconnectTimers.delete(timerKey);
  }
}

module.exports = setupSocketHandlers;
