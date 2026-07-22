import React from 'react';
import { Link } from 'react-router-dom';
import styled from 'styled-components';

const NotFoundContainer = styled.div`
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  min-height: 60vh;
  text-align: center;
`;

const ErrorCode = styled.h1`
  font-size: 4rem;
  margin-bottom: 8px;
  color: var(--text-muted);
`;

const Message = styled.p`
  font-size: 1.05rem;
  color: var(--text-muted);
  margin-bottom: 20px;
`;

function NotFound() {
  return (
    <NotFoundContainer>
      <ErrorCode>404</ErrorCode>
      <Message>This page doesn't exist.</Message>
      <Link to="/">Return home</Link>
    </NotFoundContainer>
  );
}

export default NotFound;
