/**
 * In-game chat (players only). System messages ("White offers a draw") are
 * styled apart, bots carry their BOT tag via UserLink. Enter sends; preset
 * quick messages for the usual courtesies. Spectators see a short note — chat
 * is private to the players. A switch in the header turns chat off for all
 * your games (`preferences.chat`, also in Settings): the messages are hidden,
 * not deleted. The server censors rude words before anyone sees them.
 */
import { useId, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { CHAT_MAX_LENGTH, type ChatMessage } from '@gir/shared';
import { UserLink } from '../../components/ui/UserLink';
import { Switch } from '../account/SettingsControls';
import { useMountedRef } from './useMountedRef';
import styles from './Chat.module.css';

const PRESETS = ['Hello!', 'Good luck', 'Good game', 'Thanks'] as const;

export function Chat(props: {
  messages: readonly ChatMessage[];
  /** Players may read and write; spectators get a note instead. */
  canChat: boolean;
  /** The player's chat preference: off shows a note instead of the messages. */
  enabled: boolean;
  onToggle(on: boolean): void;
  send(text: string): Promise<string | null>;
  disabled?: boolean;
  className?: string;
}) {
  const { messages, canChat, enabled, onToggle, send, disabled, className } = props;
  const inputId = useId();
  const switchId = useId();
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const listRef = useRef<HTMLOListElement>(null);
  /** Follow new messages unless the reader scrolled up. */
  const stickToBottom = useRef(true);
  const mounted = useMountedRef();

  useLayoutEffect(() => {
    const el = listRef.current;
    if (el && stickToBottom.current) el.scrollTop = el.scrollHeight;
  }, [messages, canChat, enabled]);

  const submit = async (raw: string, fromInput: boolean) => {
    const msg = raw.trim();
    if (!msg || sending) return;
    if (msg.length > CHAT_MAX_LENGTH) {
      setError(`Messages can be at most ${CHAT_MAX_LENGTH} characters.`);
      return;
    }
    setSending(true);
    setError(null);
    const err = await send(msg);
    if (!mounted.current) return;
    setSending(false);
    if (err) {
      setError(err);
      return;
    }
    stickToBottom.current = true;
    if (fromInput) setText('');
  };

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    void submit(text, true);
  };

  const left = CHAT_MAX_LENGTH - text.length;

  return (
    <section className={`${styles.chat} ${className ?? ''}`} aria-label="Chat">
      <div className={styles.head}>
        <h2 className={styles.title}>Chat</h2>
        {canChat && (
          <span className={styles.toggle} title={enabled ? 'Turn chat off in your games' : 'Turn chat on'}>
            <label className="visually-hidden" htmlFor={switchId}>
              Show chat
            </label>
            <Switch id={switchId} checked={enabled} onChange={onToggle} />
          </span>
        )}
      </div>
      {!canChat ? (
        <p className={styles.note}>Chat is only visible to the players.</p>
      ) : !enabled ? (
        <p className={styles.note}>Chat is off. Messages in your games are hidden until you turn it back on.</p>
      ) : (
        <>
          <ol
            ref={listRef}
            className={styles.list}
            aria-live="polite"
            aria-relevant="additions"
            onScroll={(e) => {
              const el = e.currentTarget;
              stickToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
            }}
          >
            {messages.length === 0 && <li className={styles.empty}>No messages yet.</li>}
            {messages.map((m) =>
              m.user ? (
                <li key={m.id} className={styles.msg} title={new Date(m.at).toLocaleTimeString()}>
                  <UserLink user={m.user} className={styles.author} />
                  <span className={styles.text}>{m.text}</span>
                </li>
              ) : (
                <li key={m.id} className={styles.system}>
                  {m.text}
                </li>
              ),
            )}
          </ol>
          <div className={styles.presets} role="group" aria-label="Quick messages">
            {PRESETS.map((p) => (
              <button key={p} type="button" className={styles.preset} onClick={() => void submit(p, false)} disabled={sending || disabled}>
                {p}
              </button>
            ))}
          </div>
          <form className={styles.form} onSubmit={onSubmit}>
            <label className="visually-hidden" htmlFor={inputId}>
              Chat message
            </label>
            <input
              id={inputId}
              className={`form-control ${styles.input}`}
              value={text}
              maxLength={CHAT_MAX_LENGTH}
              placeholder="Please be nice in the chat!"
              autoComplete="off"
              enterKeyHint="send"
              disabled={disabled}
              onChange={(e) => {
                setText(e.target.value);
                if (error) setError(null);
              }}
            />
            {left <= 40 && <span className={`${styles.counter} ${left <= 0 ? styles.full : ''}`}>{left}</span>}
          </form>
          {error && (
            <p className={styles.error} role="alert">
              {error}
            </p>
          )}
        </>
      )}
    </section>
  );
}
