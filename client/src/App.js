import React, { useState, useEffect } from 'react';
import { BrowserRouter as Router, Routes, Route } from 'react-router-dom';
import { SocketProvider, useSocket } from './contexts/SocketContext';
import { AuthProvider } from './contexts/AuthContext';
import TopBar from './components/TopBar';
import Home from './components/Home';
import Lobby from './components/Lobby';
import GameRoom from './components/GameRoom';
import NotFound from './components/NotFound';
import './App.css';

/**
 * Fixed top banner shown whenever the socket connection is down.
 * Distinguishes the initial "connecting" state from a dropped connection
 * and offers a manual retry.
 */
function ConnectionBanner() {
  const { socket, connected } = useSocket();
  const [everConnected, setEverConnected] = useState(false);

  useEffect(() => {
    if (connected) {
      setEverConnected(true);
    }
  }, [connected]);

  if (!socket || connected) {
    return null;
  }

  return (
    <div className="connection-banner" role="alert">
      <span className="connection-dot" />
      <span>
        {everConnected
          ? 'Connection lost — reconnecting…'
          : 'Connecting to server…'}
      </span>
      <button
        type="button"
        className="connection-retry"
        onClick={() => socket.connect()}
      >
        Retry now
      </button>
    </div>
  );
}

function App() {
  return (
    <Router>
      <AuthProvider>
        <SocketProvider>
          <ConnectionBanner />
          <TopBar />
          <div className="app-container">
            <Routes>
              <Route path="/" element={<Home />} />
              <Route path="/lobby" element={<Lobby />} />
              <Route path="/game/:roomId" element={<GameRoom />} />
              <Route path="*" element={<NotFound />} />
            </Routes>
          </div>
        </SocketProvider>
      </AuthProvider>
    </Router>
  );
}

export default App;
