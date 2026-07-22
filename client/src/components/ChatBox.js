import React, { useState, useEffect, useRef } from 'react';
import styled from 'styled-components';

const ChatContainer = styled.div`
  display: flex;
  flex-direction: column;
`;

const ChatHeader = styled.button`
  display: flex;
  justify-content: space-between;
  align-items: center;
  width: 100%;
  padding: 9px 12px;
  background: none;
  border: none;
  border-bottom: 1px solid ${props => (props.$open ? 'var(--border-color)' : 'transparent')};
  font-family: inherit;
  font-size: 11px;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.07em;
  color: var(--text-muted);
  cursor: pointer;
  text-align: left;

  &:hover {
    color: var(--text-color);
  }

  .chat-meta {
    display: flex;
    align-items: center;
    gap: 8px;
    font-weight: 400;
    font-size: 12px;
    text-transform: none;
    letter-spacing: normal;
  }

  .chevron {
    display: inline-block;
    transition: transform 0.15s ease;
    transform: rotate(${props => (props.$open ? '0deg' : '-90deg')});
  }
`;

const MessagesContainer = styled.div`
  height: min(46vh, 440px);
  padding: 10px 12px;
  overflow-y: auto;

  @media (max-width: 900px) {
    height: 260px;
  }
`;

const EmptyChat = styled.div`
  text-align: center;
  color: var(--text-muted);
  margin-top: 20px;
  font-size: 13px;
`;

const MessageLine = styled.div`
  font-size: 13px;
  line-height: 1.5;
  padding: 1px 0;
  word-break: break-word;

  .user {
    font-weight: 600;
    color: var(--accent);
    margin-right: 6px;
  }
`;

const ChatInputContainer = styled.form`
  display: flex;
  gap: 8px;
  padding: 9px 10px;
  border-top: 1px solid var(--border-color);
`;

const ChatInput = styled.input`
  flex: 1;
  min-width: 0;
  padding: 7px 10px;
  font-size: 13px;
  font-family: inherit;
  color: var(--text-bright);
  background-color: var(--input-bg);
  border: 1px solid var(--border-color);
  border-radius: var(--radius-sm);

  &::placeholder {
    color: var(--text-muted);
  }

  &:focus {
    outline: none;
    border-color: var(--accent);
  }

  &:disabled {
    opacity: 0.6;
    cursor: not-allowed;
  }
`;

const SendButton = styled.button`
  background-color: var(--primary-color);
  color: #fff;
  border: none;
  border-radius: var(--radius-sm);
  padding: 0 14px;
  font-size: 13px;
  font-weight: 600;
  font-family: inherit;
  cursor: pointer;

  &:hover:not(:disabled) {
    background-color: var(--primary-dark);
  }

  &:disabled {
    background-color: var(--surface-3);
    color: var(--text-muted);
    cursor: not-allowed;
  }
`;

function ChatBox({ messages, onSendMessage, currentUserId, disabled = false }) {
  const [message, setMessage] = useState('');
  const [open, setOpen] = useState(true);
  const messagesEndRef = useRef(null);

  // Auto-scroll to bottom when new messages arrive
  useEffect(() => {
    if (open) {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages, open]);

  const handleSubmit = (e) => {
    e.preventDefault();
    if (message.trim() && !disabled) {
      onSendMessage(message);
      setMessage('');
    }
  };

  const formatTime = (timestamp) => {
    const date = new Date(timestamp);
    return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  };

  return (
    <ChatContainer>
      <ChatHeader
        type="button"
        $open={open}
        aria-expanded={open}
        onClick={() => setOpen(o => !o)}
      >
        <span>Chat</span>
        <span className="chat-meta">
          {!open && messages.length > 0 && (
            <span>{messages.length} message{messages.length === 1 ? '' : 's'}</span>
          )}
          <span className="chevron" aria-hidden="true">▾</span>
        </span>
      </ChatHeader>

      {open && (
        <>
          <MessagesContainer>
            {messages.length === 0 ? (
              <EmptyChat>No messages yet. Say hi!</EmptyChat>
            ) : (
              messages.map((msg) => (
                <MessageLine key={msg.id} title={formatTime(msg.timestamp)}>
                  <span className="user">{msg.username}</span>
                  {msg.message}
                </MessageLine>
              ))
            )}
            <div ref={messagesEndRef} />
          </MessagesContainer>

          <ChatInputContainer onSubmit={handleSubmit}>
            <ChatInput
              type="text"
              placeholder={disabled ? 'Reconnecting…' : 'Type a message…'}
              value={message}
              disabled={disabled}
              onChange={(e) => setMessage(e.target.value)}
            />
            <SendButton type="submit" disabled={disabled || !message.trim()}>
              Send
            </SendButton>
          </ChatInputContainer>
        </>
      )}
    </ChatContainer>
  );
}

export default ChatBox;
