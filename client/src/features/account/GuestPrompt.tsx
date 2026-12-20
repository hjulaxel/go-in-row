/**
 * "This needs an account" box shown to guests on account-only pages. The
 * sign-up / sign-in links bring them back to the current page afterwards.
 */
import type { ReactNode } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { authHref } from './validation';
import styles from './Account.module.css';

export function GuestPrompt(props: {
  title: string;
  children: ReactNode;
  /** Inline inside another section: no box, left-aligned, h3 heading. */
  compact?: boolean;
  /** The prompt is the whole page: its title is the page's h1. */
  page?: boolean;
}) {
  const location = useLocation();
  const here = `${location.pathname}${location.search}`;
  const Heading = props.page ? 'h1' : props.compact ? 'h3' : 'h2';
  return (
    <div className={props.compact ? styles.guestCompact : `box box-pad ${styles.guestPrompt}`}>
      <Heading className={styles.guestTitle}>{props.title}</Heading>
      <div className={styles.guestText}>{props.children}</div>
      <div className="row-wrap">
        <Link to={authHref('signup', here)} className="btn btn-primary">
          Sign up
        </Link>
        <Link to={authHref('login', here)} className="btn btn-ghost">
          Sign in
        </Link>
      </div>
    </div>
  );
}
