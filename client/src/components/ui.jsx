import { useEffect, useState } from 'react';
import { STATUS_LABEL, resizeImage } from '../lib.js';

export function Badge({ status }) {
  return <span className={`badge ${status}`}>{STATUS_LABEL[status] || status}</span>;
}

export function Modal({ title, onClose, wide, front = false, children }) {
  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className={`overlay${front ? ' front' : ''}`} onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        className={`modal ${wide ? 'wide' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-label={title}
      >
        <h2>{title}</h2>
        {children}
      </div>
    </div>
  );
}

/**
 * A modal form generated from a list of field definitions.
 * field: { name, label, type? ('custom' = render({ value, set, values })), fill?(value) → { field: value }, required?, options?: [[value,label]], full?, step?, min?, minLength?, placeholder?, default?, suggestions?: [string], showIf?(values) }
 * onSave(values) may throw; the error message is shown in the form.
 */
export function FormModal({
  title,
  intro,
  fields,
  initial = {},
  onSave,
  onClose,
  submitLabel = 'Save',
}) {
  const [values, setValues] = useState(() => initialValues(fields, initial));
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (name, v) => setValues((s) => ({ ...s, [name]: v }));

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await onSave(values);
      onClose();
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }

  return (
    <Modal title={title} onClose={onClose}>
      <form onSubmit={submit}>
        {intro && <p className="hint">{intro}</p>}
        <FormFields fields={fields} values={values} set={set} />
        <p className="error">{error}</p>
        <div className="row end">
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button className="primary" disabled={busy}>
            {busy ? 'Saving…' : submitLabel}
          </button>
        </div>
      </form>
    </Modal>
  );
}

/** Starting values of a field list: the saved value, else the field's default (a select: its first option). */
export function initialValues(fields, initial = {}) {
  return Object.fromEntries(
    fields.map((f) => [
      f.name,
      initial[f.name] ?? f.default ?? (f.type === 'select' ? f.options[0][0] : f.type === 'custom' ? null : ''),
    ]),
  );
}

/**
 * The fields of a form in a two-column grid, as in FormModal; also used inside bigger forms
 * (e.g. a purchase line's stock details). set(name, value) changes one value.
 */
export function FormFields({ fields, values, set, autoFocus = true }) {
  return (
        <div className="grid2">
          {fields
            .filter((f) => !f.showIf || f.showIf(values))
            .map((f, i) =>
              // custom: the field draws itself (e.g. a list of extra products); render({ value, set, values })
              f.type === 'custom' ? (
                <div key={f.name} style={{ gridColumn: '1 / -1' }}>
                  {f.render({ value: values[f.name], set: (v) => set(f.name, v), values })}
                </div>
              ) : f.type === 'checkbox' ? (
                <label
                  key={f.name}
                  className="check"
                  style={f.full ? { gridColumn: '1 / -1' } : undefined}
                >
                  <input
                    type="checkbox"
                    checked={Boolean(values[f.name]) && values[f.name] !== '0'}
                    onChange={(e) => set(f.name, e.target.checked)}
                  />
                  <span>
                    {f.label}
                    {f.help && <small>{f.help}</small>}
                  </span>
                </label>
              ) : (
                <label key={f.name} style={f.full ? { gridColumn: '1 / -1' } : undefined}>
                  {f.label}
                  {f.required && ' *'}
                  {f.help && <small className="help">{f.help}</small>}
                  <Field
                    f={f}
                    value={values[f.name]}
                    onChange={(v) => {
                      set(f.name, v);
                      // fill(value) → other fields to fill in, e.g. a saved person's phone and email
                      const more = f.fill?.(v);
                      if (more) for (const [k, x] of Object.entries(more)) if (x) set(k, x);
                    }}
                    autoFocus={autoFocus && i === 0}
                  />
                </label>
              ),
            )}
        </div>
  );
}

function Field({ f, value, onChange, autoFocus }) {
  const common = {
    name: f.name,
    required: f.required,
    autoFocus,
    value: value ?? '',
    onChange: (e) => onChange(e.target.value),
  };
  if (f.type === 'textarea')
    return <textarea rows={f.rows || 2} placeholder={f.placeholder} {...common} />;
  if (f.type === 'image') return <ImageField value={value} onChange={onChange} max={f.imageMax} />;
  if (f.type === 'select') {
    return (
      <select {...common}>
        {/* keep a saved value that is no longer in the list, so saving the form doesn't silently clear it */}
        {value && !f.options.some(([v]) => String(v) === String(value)) && (
          <option value={value}>{value}</option>
        )}
        {f.options.map(([v, l]) => (
          <option key={v} value={v}>
            {l}
          </option>
        ))}
      </select>
    );
  }
  // suggestions: common values the user can pick from, or ignore and type their own
  const listId = f.suggestions?.length ? `dl-${f.name}` : undefined;
  return (
    <>
      <input
        type={f.type || 'text'}
        step={f.step}
        min={f.min}
        minLength={f.minLength}
        placeholder={f.placeholder}
        list={listId}
        {...common}
      />
      {listId && (
        <datalist id={listId}>
          {f.suggestions.map((s) => (
            <option key={s} value={s} />
          ))}
        </datalist>
      )}
    </>
  );
}

export function ImageField({ value, onChange, max = 320, png = false }) {
  const [err, setErr] = useState('');
  async function pick(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      onChange(await resizeImage(file, max, png ? 'image/png' : 'image/jpeg'));
      setErr('');
    } catch (x) {
      setErr(x.message);
    }
  }
  return (
    <span className="photo-field" style={{ marginTop: 6 }}>
      {value && <img src={value} alt="" />}
      <input type="file" accept="image/*" onChange={pick} style={{ width: 'auto' }} />
      {value && (
        <button type="button" className="small" onClick={() => onChange('')}>
          Remove
        </button>
      )}
      {err && <span className="error">{err}</span>}
    </span>
  );
}

export function Toast({ message }) {
  return (
    <div id="toast" className={message ? 'show' : ''}>
      {message}
    </div>
  );
}

export function Empty({ cols, children }) {
  return (
    <tr>
      <td colSpan={cols} className="empty">
        {children}
      </td>
    </tr>
  );
}
