import React, { createContext, useContext, useEffect, useState, useCallback, useMemo } from 'react';
import { io } from 'socket.io-client';
import { useAuth } from './AuthContext';

const SocketContext = createContext();

export function useSocket() {
  return useContext(SocketContext);
}

export function SocketProvider({ children }) {
  const [socket, setSocket] = useState(null);
  const [connected, setConnected] = useState(false);
  const { user, login } = useAuth();
  
  useEffect(() => {
    // Get the server URL from environment variables or detect automatically
    let serverUrl;
    
    if (process.env.NODE_ENV === 'production') {
      // In production, use the same origin as the client
      serverUrl = window.location.origin;
    } else {
      // In development, use environment variable or default to localhost
      serverUrl = process.env.REACT_APP_SERVER_URL || 'http://localhost:8080';
    }
    
    console.log('Connecting to server:', serverUrl);
    
    // Create socket connection
    const socketConnection = io(serverUrl, {
      autoConnect: true,
      reconnection: true,
      reconnectionAttempts: Infinity, // Never give up; a redeploy can take longer than a few retries
      reconnectionDelay: 1000,
      reconnectionDelayMax: 5000,
      timeout: 10000, // 10 second timeout for connection
      auth: {
        sessionId: localStorage.getItem('sessionId')
      }
    });

    // Set up event listeners
    socketConnection.on('connect', () => {
      console.log('Connected to server');
      setConnected(true);

      // Re-register on every (re)connect so the server socket always has a
      // username before any queued room actions are processed
      const storedUser = localStorage.getItem('gameUser');
      if (storedUser) {
        try {
          const userObj = JSON.parse(storedUser);
          if (userObj && userObj.username) {
            socketConnection.emit('register', { username: userObj.username }, (response) => {
              if (response && response.error) {
                console.error('Re-registration error:', response.error);
              }
            });
          }
        } catch (error) {
          console.error('Failed to re-register stored user:', error);
        }
      }
    });
    
    socketConnection.on('disconnect', () => {
      console.log('Disconnected from server');
      setConnected(false);
    });
    
    socketConnection.on('connect_error', (error) => {
      console.error('Connection error:', error);
      setConnected(false);
    });
    
    // Handle session
    socketConnection.on('session', ({ sessionId, userId }) => {
      console.log('Received session from server:', { sessionId, userId });
      // Store sessionId in localStorage for reconnection
      localStorage.setItem('sessionId', sessionId);
      socketConnection.auth = { sessionId };
      
      // Update user object with the server-assigned userId
      const storedUser = localStorage.getItem('gameUser');
      if (storedUser) {
        try {
          const userObj = JSON.parse(storedUser);
          // Adopt the server-sent userId whenever it differs (e.g. after a
          // server restart wiped the old session), not only when it is missing
          if (userObj && userObj.userId !== userId) {
            userObj.userId = userId;
            localStorage.setItem('gameUser', JSON.stringify(userObj));
            // Update the auth context
            if (login && userObj.username) {
              login(userObj.username, userId);
            }
          }
        } catch (error) {
          console.error('Failed to update stored user with userId:', error);
        }
      }
    });
    
    // Save socket instance
    setSocket(socketConnection);
    
    // Cleanup on unmount
    return () => {
      socketConnection.disconnect();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  
  // Register user when auth changes
  useEffect(() => {
    if (socket && user && user.username) {
      socket.emit('register', { username: user.username }, (response) => {
        if (response.error) {
          console.error('Registration error:', response.error);
        } else if (response.success) {
          console.log('Registration successful:', response);
          // Update user with server-assigned userId if needed
          if (response.userId && (!user.userId || user.userId !== response.userId)) {
            console.log('Updating user with server-assigned userId:', response.userId);
            login(user.username, response.userId);
          }
        }
      });
    }
  }, [socket, user, login]);
  
  // Helper method to emit events with Promise wrapper
  const emitWithAck = useCallback((event, data, timeout = 10000) => {
    return new Promise((resolve, reject) => {
      if (!socket) {
        reject(new Error('Socket not connected'));
        return;
      }

      // socket.timeout() cancels the ack AND removes the buffered packet on
      // timeout, so a timed-out request can't still execute after a reconnect
      socket.timeout(timeout).emit(event, data, (err, response) => {
        if (err) {
          reject(new Error(`Request timed out after ${timeout}ms`));
        } else if (response && response.error) {
          reject(new Error(response.error));
        } else {
          resolve(response);
        }
      });
    });
  }, [socket]);

  // Socket context value (memoized so consumers' effects don't re-run on every render)
  const value = useMemo(() => ({
    socket,
    connected,
    emitWithAck
  }), [socket, connected, emitWithAck]);
  
  return (
    <SocketContext.Provider value={value}>
      {children}
    </SocketContext.Provider>
  );
}
