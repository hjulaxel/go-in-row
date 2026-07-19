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
  padding: 12px 15px;
  background-color: var(--surface-2);
  border: none;
  border-bottom: 1px solid ${props => (props.$open ? 'var(--border-color)' : 'transparent')};
  font-weight: bold;
  font-size: 15px;
  font-family: inherit;
  color: var(--text-color);
  cursor: pointer;
  text-align: left;

  .chat-meta {
    display: flex;
    align-items: center;
    gap: 8px;
    font-weight: normal;
    font-size: 13px;
    color: var(--text-muted);
  }

  .chevron {
    display: inline-block;
    transition: transform 0.15s ease;
    transform: rotate(${props => (props.$open ? '0deg' : '-90deg')});
  }
`;

const MessagesContainer = styled.div`
  height: min(46vh, 440px);
  padding: 15px;
  overflow-y: auto;
  display: flex;
  flex-direction: column;

  @media (max-width: 900px) {
    height: 260px;
  }
`;

const EmptyChat = styled.div`
  text-align: center;
  color: var(--text-muted);
  margin-top: 20px;
  font-size: 14px;
`;

const MessageBubble = styled.div`
  max-width: 85%;
  padding: 8px 12px;
  border-radius: 14px;
  margin-bottom: 10px;
  word-break: break-word;
  font-size: 14px;

  &.sent {
    align-self: flex-end;
    background-color: var(--primary-color);
    color: white;
    border-bottom-right-radius: 4px;
  }

  &.received {
    align-self: flex-start;
    background-color: var(--surface-2);
    border-bottom-left-radius: 4px;
  }
`;

const MessageInfo = styled.div`
  font-size: 0.72rem;
  margin-bottom: 3px;

  &.sent {
    text-align: right;
    color: rgba(255, 255, 255, 0.75);
  }

  &.received {
    color: var(--text-muted);
  }
`;

const ChatInputContainer = styled.form`
  display: flex;
  gap: 8px;
  padding: 10px;
  border-top: 1px solid var(--border-color);
`;

const ChatInput = styled.input`
  flex: 1;
  min-width: 0;
  padding: 10px 12px;
  font-size: 14px;
  font-family: inherit;
  color: var(--text-color);
  background-color: var(--surface-2);
  border: 1px solid var(--border-color);
  border-radius: var(--radius-sm);

  &::placeholder {
    color: var(--text-muted);
  }

  &:focus {
    outline: none;
    border-color: var(--primary-color);
  }

  &:disabled {
    opacity: 0.6;
    cursor: not-allowed;
  }
`;

const SendButton = styled.button`
  background-color: var(--primary-color);
  color: white;
  border: none;
  border-radius: var(--radius-sm);
  padding: 0 16px;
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
        <span>Game Chat</span>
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
              messages.map((msg) => {
                const isSent = msg.userId === currentUserId;

                return (
                  <MessageBubble key={msg.id} className={isSent ? 'sent' : 'received'}>
                    <MessageInfo className={isSent ? 'sent' : 'received'}>
                      {!isSent && `${msg.username} • `}
                      {formatTime(msg.timestamp)}
                    </MessageInfo>
                    {msg.message}
                  </MessageBubble>
                );
              })
            )}
            <div ref={messagesEndRef} />
          </MessagesContainer>

          <ChatInputContainer onSubmit={handleSubmit}>
            <ChatInput
              type="text"
              placeholder={disabled ? 'Reconnecting…' : 'Type a message...'}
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
