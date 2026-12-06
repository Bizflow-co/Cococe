import { useEffect, useRef, useState } from 'react';

/*
 * In-app replacements for the browser's confirm() and alert(), which show the site address
 * ("maxcomputer.vercel.app says…") and can't be styled.
 *   if (!(await askConfirm('Delete this?'))) return;
 *   showAlert('Saved');
 * <DialogHost /> (mounted once in main.jsx) draws them.
 */

let show = null; // set by DialogHost
const queue = [];

function open(d) {
  return new Promise((resolve) => {
    const item = { ...d, resolve };
    if (show) show(item);
    else queue.push(item);
  });
}

/** Ask a yes/no question inside the app. Resolves true (OK) or false (Cancel). */
export const askConfirm = (message, opts = {}) => open({ kind: 'confirm', message, ...opts });

/** Show a message inside the app. Resolves when it is closed. */
export const showAlert = (message, opts = {}) =>
  open({ kind: 'alert', message: String(message ?? ''), ...opts });

/** Words that mark a question as destructive (red button). */
const DANGER = /\b(delete|remove|cancel|void|undo|reset|restore|wipe|clear)\b/i;

export function DialogHost() {
  const [items, setItems] = useState([]);
  const okRef = useRef(null);

  useEffect(() => {
    show = (item) => setItems((l) => [...l, item]);
    if (queue.length) setItems((l) => [...l, ...queue.splice(0)]);
    return () => {
      show = null;
    };
  }, []);

  const [leaving, setLeaving] = useState(false);
  const d = items[0];
  const close = (value) => {
    if (leaving) return;
    setLeaving(true); // play the closing animation, then answer
    setTimeout(() => {
      d.resolve(d.kind === 'confirm' ? value : undefined);
      setItems((l) => l.slice(1));
      setLeaving(false);
    }, 160);
  };

  useEffect(() => {
    if (!d) return;
    okRef.current?.focus();
    const onKey = (e) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        close(false);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }); // eslint-disable-line react-hooks/exhaustive-deps

  if (!d) return null;
  const danger = d.danger ?? (d.kind === 'confirm' && DANGER.test(d.message));
  return (
    <div
      key={items.length + (d.message || '')}
      className={`overlay dialog-overlay${leaving ? ' leaving' : ''}`}
      onMouseDown={(e) => e.target === e.currentTarget && close(false)}
    >
      <div
        className={`modal dialog${danger ? ' is-danger' : ''}`}
        role="alertdialog"
        aria-modal="true"
      >
        <div className="dialog-icon" aria-hidden="true">
          {d.kind === 'alert' ? 'i' : danger ? '!' : '?'}
        </div>
        <h2>{d.title || (d.kind === 'confirm' ? 'Please confirm' : 'Notice')}</h2>
        <p style={{ whiteSpace: 'pre-line', margin: '0 0 18px' }}>{d.message}</p>
        <div className="row end">
          {d.kind === 'confirm' && (
            <button type="button" onClick={() => close(false)}>
              {d.cancelText || 'Cancel'}
            </button>
          )}
          <button
            type="button"
            ref={okRef}
            className={danger ? 'danger' : 'primary'}
            onClick={() => close(true)}
          >
            {d.okText || (d.kind === 'confirm' ? (danger ? 'Yes, continue' : 'OK') : 'OK')}
          </button>
        </div>
      </div>
    </div>
  );
}
