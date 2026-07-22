import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import styled from 'styled-components';

const HomeContainer = styled.div`
  max-width: 380px;
  margin: 0 auto;
  padding-top: clamp(24px, 10vh, 96px);
  text-align: center;
`;

const Title = styled.h1`
  font-size: 2rem;
  margin-bottom: 6px;
`;

const Tagline = styled.p`
  color: var(--text-muted);
  font-size: 0.95rem;
  margin-bottom: 28px;
`;

const LoginPanel = styled.form`
  background-color: var(--surface);
  border: 1px solid var(--border-color);
  border-radius: var(--radius);
  padding: 20px;
  text-align: left;
`;

const Rules = styled.p`
  margin-top: 24px;
  font-size: 13px;
  color: var(--text-muted);
`;

const Footer = styled.p`
  margin-top: 6px;
  font-size: 13px;
  color: var(--text-muted);
`;

function Home() {
  const [username, setUsername] = useState('');
  const [error, setError] = useState('');
  const { login, isAuthenticated } = useAuth();
  const navigate = useNavigate();

  // If already authenticated, redirect to lobby
  React.useEffect(() => {
    if (isAuthenticated) {
      navigate('/lobby');
    }
  }, [isAuthenticated, navigate]);

  const handleSubmit = (e) => {
    e.preventDefault();
    setError('');

    try {
      login(username);
      navigate('/lobby');
    } catch (err) {
      setError(err.message);
    }
  };

  return (
    <HomeContainer>
      <Title>Go in Row</Title>
      <Tagline>Five in a row, with go-style captures. Play live against a friend.</Tagline>

      <LoginPanel onSubmit={handleSubmit}>
        {error && <div className="alert alert-danger">{error}</div>}

        <div className="form-group">
          <label htmlFor="username">Username</label>
          <input
            type="text"
            id="username"
            className="form-control"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            placeholder="Pick any name"
            required
            autoFocus
          />
        </div>

        <button type="submit" className="btn" style={{ width: '100%' }}>
          Play
        </button>
      </LoginPanel>

      <Rules>
        13×13 board · first to five in a row wins · surrounded stones are captured
      </Rules>
      <Footer>No account needed — create a room and share the link.</Footer>
    </HomeContainer>
  );
}

export default Home;
