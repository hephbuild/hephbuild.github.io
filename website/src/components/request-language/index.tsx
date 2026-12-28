/* eslint-disable jsx-a11y/click-events-have-key-events */
/* eslint-disable jsx-a11y/no-noninteractive-element-interactions */
import { useId, useRef, type ReactNode } from 'react';
import { Button } from '@heph/uikit';
import styles from './styles.module.css';

const NEW_ISSUE_URL = 'https://github.com/hephbuild/heph/issues/new?'
  + `title=${encodeURIComponent('Language support: ')}`;

interface RequestLanguageProps {
  label: string;
  /** Where the requests made so far are listed. */
  issuesUrl: string;
}

/** Sidebar entry that sends people to the existing requests before a new one. */
export default function RequestLanguage({ label, issuesUrl }: RequestLanguageProps): ReactNode {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  return (
    <li className="menu__list-item">
      <button
        type="button"
        className={`menu__link ${styles.trigger}`}
        aria-haspopup="dialog"
        onClick={() => dialog.current?.showModal()}
      >
        {label}
      </button>
      {/* Escape closes it already; the click is for the backdrop, which counts
          as the dialog itself, while its content is in the inner div. */}
      <dialog
        ref={dialog}
        className={styles.dialog}
        aria-labelledby={titleId}
        onClick={(e) => e.target === e.currentTarget && e.currentTarget.close()}
      >
        <div className={styles.body}>
          <h2 id={titleId} className={styles.title}>Request a language</h2>
          <p>
            First check whether someone already asked for yours. If they did, add
            a 👍 to that issue: that helps more than a duplicate.
          </p>
          <p>Not there? Open an issue and tell us how you build and test it today.</p>
          <div className={styles.actions}>
            <Button size="sm" href={issuesUrl} target="_blank">Check existing requests</Button>
            <Button size="sm" variant="secondary" href={NEW_ISSUE_URL} target="_blank">Open an issue</Button>
          </div>
          <button
            type="button"
            className={styles.close}
            aria-label="Close"
            onClick={() => dialog.current?.close()}
          >
            ×
          </button>
        </div>
      </dialog>
    </li>
  );
}
