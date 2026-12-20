/**
 * Game record tools below the board: export the current line (copy,
 * download, share link) and import a record or move list.
 */
import { useId, useMemo, useState } from 'react';
import type { Position } from '@gir/shared';
import { useToast } from '../../components/ui/Toast';
import { exportRecord, parseImport, shareUrl, type AnalysisStart } from './record';
import styles from './Analysis.module.css';

type Tab = 'export' | 'import';

/** Copy text to the clipboard, with a fallback for browsers without the async API. */
async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try {
      ok = document.execCommand('copy');
    } catch {
      ok = false;
    }
    ta.remove();
    return ok;
  }
}

export function RecordPanel(props: {
  root: Position;
  /** Moves of the current line (to its end). */
  line: readonly number[];
  /** Moves played up to the current position. */
  ply: number;
  tags: Record<string, string>;
  fileName: string;
  onImport: (start: AnalysisStart) => void;
}) {
  const { root, line, ply, tags, fileName, onImport } = props;
  const toast = useToast();
  const id = useId();
  const [tab, setTab] = useState<Tab>('export');
  const [importText, setImportText] = useState('');
  const [importError, setImportError] = useState<string | null>(null);

  const record = useMemo(() => exportRecord(root, line, tags), [root, line, tags]);
  const link = useMemo(() => shareUrl(window.location.origin, root, line, ply), [root, line, ply]);

  const copy = async (text: string, what: string) => {
    const ok = await copyText(text);
    toast(ok ? { title: `${what} copied`, kind: 'success', duration: 2500 } : { title: 'Could not copy', body: 'Select the text and copy it manually.', kind: 'error' });
  };

  const download = () => {
    const blob = new Blob([record], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const load = () => {
    const r = parseImport(importText);
    if ('error' in r) {
      setImportError(r.error);
      return;
    }
    setImportError(null);
    setImportText('');
    onImport(r);
    toast(
      r.warning
        ? { title: 'Partly imported', body: r.warning, kind: 'error' }
        : { title: 'Game imported', body: `${r.moves.length} ${r.moves.length === 1 ? 'move' : 'moves'} loaded.`, kind: 'success', duration: 3000 },
    );
  };

  return (
    <section className={`box ${styles.recordBox}`} aria-label="Game record">
      <div className="tabs" role="tablist" aria-label="Game record">
        {(['export', 'import'] as const).map((t) => (
          <button
            key={t}
            type="button"
            role="tab"
            id={`${id}-${t}-tab`}
            aria-selected={tab === t}
            aria-controls={`${id}-${t}-panel`}
            onClick={() => setTab(t)}
          >
            {t === 'export' ? 'Export & share' : 'Import'}
          </button>
        ))}
      </div>

      {tab === 'export' ? (
        <div role="tabpanel" id={`${id}-export-panel`} aria-labelledby={`${id}-export-tab`} className={styles.recordBody}>
          <label className="form-label" htmlFor={`${id}-record`}>
            Record of the current line
          </label>
          <textarea id={`${id}-record`} className={`form-control ${styles.recordText}`} value={record} readOnly rows={5} onFocus={(e) => e.currentTarget.select()} />
          <div className={styles.recordActions}>
            <button type="button" className="btn btn-sm btn-ghost" onClick={() => void copy(record, 'Record')}>
              Copy record
            </button>
            <button type="button" className="btn btn-sm btn-ghost" onClick={download}>
              Download
            </button>
          </div>
          <label className="form-label" htmlFor={`${id}-link`}>
            Link to this position
          </label>
          <div className={styles.linkRow}>
            <input id={`${id}-link`} className="form-control" value={link} readOnly onFocus={(e) => e.currentTarget.select()} />
            <button type="button" className="btn btn-sm btn-ghost" onClick={() => void copy(link, 'Link')}>
              Copy link
            </button>
          </div>
        </div>
      ) : (
        <div role="tabpanel" id={`${id}-import-panel`} aria-labelledby={`${id}-import-tab`} className={styles.recordBody}>
          <label className="form-label" htmlFor={`${id}-import`}>
            Paste a game record or a list of moves
          </label>
          <textarea
            id={`${id}-import`}
            className={`form-control ${styles.recordText}`}
            rows={5}
            value={importText}
            placeholder={'[Black "alice"]\n[White "bob"]\n\n1. G7 H8 2. J9 …'}
            onChange={(e) => {
              setImportText(e.target.value);
              if (importError) setImportError(null);
            }}
            aria-invalid={!!importError}
            aria-describedby={importError ? `${id}-import-err` : undefined}
          />
          {importError && (
            <div id={`${id}-import-err`} className="form-error" role="alert">
              {importError}
            </div>
          )}
          <div className={styles.recordActions}>
            <button type="button" className="btn btn-sm btn-primary" onClick={load} disabled={!importText.trim()}>
              Load
            </button>
            <span className="small muted">Replaces the moves on the board.</span>
          </div>
        </div>
      )}
    </section>
  );
}
