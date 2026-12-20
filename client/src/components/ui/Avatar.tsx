/**
 * A player's picture: the one they uploaded, or else the avatar generated
 * from their username (lib/avatar.ts). Decorative: the name next to it is
 * what screen readers read.
 *
 *   <Avatar user={u} size={24} />
 */
import { memo, useId, useState } from 'react';
import type { PublicUser } from '@gir/shared';
import { AVATAR_GRID, generatedAvatar } from '../../lib/avatar';
import styles from './Avatar.module.css';

type AvatarUser = Pick<PublicUser, 'username' | 'isGuest' | 'avatarUrl'>;

export const Avatar = memo(function Avatar(props: { user: AvatarUser; size?: number; className?: string }) {
  const { user, size = 24, className } = props;
  // A picture that fails to load (deleted meanwhile, offline) falls back to the generated one.
  const [failed, setFailed] = useState<string | null>(null);
  const cls = `${styles.avatar} ${className ?? ''}`;
  if (user.avatarUrl && failed !== user.avatarUrl) {
    return (
      <img
        src={user.avatarUrl}
        width={size}
        height={size}
        alt=""
        loading="lazy"
        decoding="async"
        draggable={false}
        className={cls}
        style={{ width: size, height: size }}
        onError={() => setFailed(user.avatarUrl)}
      />
    );
  }
  return <GeneratedAvatar username={user.username} guest={user.isGuest} size={size} className={cls} />;
});

/** The stone-pattern avatar, drawn as SVG. */
export const GeneratedAvatar = memo(function GeneratedAvatar(props: { username: string; guest?: boolean; size: number; className?: string }) {
  const { colors, cells } = generatedAvatar(props.username, props.guest);
  // Per instance: gradients defined in a hidden copy wouldn't paint the visible ones.
  const id = `ga${useId().replace(/:/g, '')}`;
  // Stones sit on the points of a tiny board, inset so the rounded corners never clip them.
  const S = 50;
  const step = 9;
  const at = (k: number) => 7 + k * step;
  return (
    <svg
      viewBox={`0 0 ${S} ${S}`}
      width={props.size}
      height={props.size}
      className={props.className}
      style={{ width: props.size, height: props.size }}
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <linearGradient id={`${id}-bg`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor={colors[0]} />
          <stop offset="1" stopColor={colors[1]} />
        </linearGradient>
        <radialGradient id={`${id}-b`} cx="35%" cy="30%" r="75%">
          <stop offset="0" stopColor="#6e6e6e" />
          <stop offset="0.5" stopColor="#222" />
          <stop offset="1" stopColor="#060606" />
        </radialGradient>
        <radialGradient id={`${id}-w`} cx="35%" cy="30%" r="75%">
          <stop offset="0" stopColor="#fff" />
          <stop offset="0.55" stopColor="#efece3" />
          <stop offset="1" stopColor="#c4bead" />
        </radialGradient>
      </defs>
      <rect width={S} height={S} rx={S * 0.24} fill={`url(#${id}-bg)`} />
      <g stroke="rgba(0,0,0,0.16)" strokeWidth="0.8">
        {Array.from({ length: AVATAR_GRID }, (_, i) => (
          <g key={i}>
            <line x1={at(0)} y1={at(i)} x2={at(AVATAR_GRID - 1)} y2={at(i)} />
            <line x1={at(i)} y1={at(0)} x2={at(i)} y2={at(AVATAR_GRID - 1)} />
          </g>
        ))}
      </g>
      {cells.map((c, i) =>
        c ? (
          <circle
            key={i}
            cx={at(i % AVATAR_GRID)}
            cy={at(Math.floor(i / AVATAR_GRID))}
            r={4}
            fill={`url(#${id}-${c === 1 ? 'b' : 'w'})`}
          />
        ) : null,
      )}
    </svg>
  );
});
