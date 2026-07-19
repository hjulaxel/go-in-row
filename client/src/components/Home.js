import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import styled from 'styled-components';

const HomeContainer = styled.div`
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  min-height: 85vh;
  text-align: center;
  padding: 20px 0;
`;

const Logo = styled.div`
  font-size: clamp(2.2rem, 7vw, 3.2rem);
  font-weight: 800;
  letter-spacing: -0.02em;
  margin-bottom: 8px;
  color: var(--text-color);

  .stones {
    letter-spacing: 0.1em;
    margin-right: 12px;
  }

  .black-stone {
    color: var(--text-color);
  }

  .white-stone {
    color: var(--player-o);
  }
`;

const Tagline = styled.p`
  color: var(--text-muted);
  font-size: 1.05rem;
  max-width: 480px;
  margin: 0 auto 2.2rem;
`;

const LoginForm = styled.form`
  width: 100%;
  max-width: 400px;
  padding: 2rem;
  background-color: var(--surface);
  border: 1px solid var(--border-color);
  border-radius: var(--radius);
  box-shadow: var(--box-shadow);
`;

const Title = styled.h2`
  margin-bottom: 1.25rem;
  font-size: 1.25rem;
`;

const GamesRow = styled.div`
  display: flex;
  gap: 12px;
  justify-content: center;
  flex-wrap: wrap;
  margin-top: 2rem;
`;

const GameCard = styled.div`
  background-color: var(--surface);
  border: 1px solid var(--border-color);
  border-radius: var(--radius);
  padding: 14px 18px;
  max-width: 240px;
  text-align: left;

  h3 {
    font-size: 0.95rem;
    margin-bottom: 4px;
  }

  p {
    font-size: 0.82rem;
    color: var(--text-muted);
    line-height: 1.45;
  }
`;

const Footer = styled.footer`
  margin-top: 2.5rem;
  font-size: 0.85rem;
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
      <Logo>
        <span className="stones" aria-hidden="true">
          <span className="black-stone">●</span>
          <span className="white-stone">○</span>
        </span>
        Go in Row
      </Logo>
      <Tagline>
        Play Go in Row — five in a row with go-style captures — or classic
        Tic-tac-toe, live against a friend.
      </Tagline>

      <LoginForm onSubmit={handleSubmit}>
        <Title>Pick a username to start playing</Title>

        {error && <div className="alert alert-danger">{error}</div>}

        <div className="form-group">
          <label htmlFor="username">Username</label>
          <input
            type="text"
            id="username"
            className="form-control"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            placeholder="e.g. StoneCold"
            required
            autoFocus
          />
        </div>

        <button type="submit" className="btn" style={{ width: '100%' }}>
          Start Playing
        </button>
      </LoginForm>

      <GamesRow>
        <GameCard>
          <h3>● Go in Row</h3>
          <p>
            Get five stones in a row on a 13×13 board. Surround enemy pairs to
            capture them — five captures also wins.
          </p>
        </GameCard>
        <GameCard>
          <h3>× Tic-tac-toe</h3>
          <p>
            The classic three-in-a-row. Quick rounds, perfect while you wait
            for a rematch.
          </p>
        </GameCard>
      </GamesRow>

      <Footer>
        <p>No account needed — create a room and share the link to play.</p>
      </Footer>
    </HomeContainer>
  );
}

export default Home;
