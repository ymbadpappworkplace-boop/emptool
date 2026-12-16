'use client';
// Reusable form building blocks. Every form in the app uses these, so labels,
// limits, character counters and error messages look and behave the same.
import { useCallback, useId, useLayoutEffect, useRef, useState } from 'react';
import { fieldError, validate } from '@/lib/validation';

// ---- useForm ---------------------------------------------------------------
// const form = useForm(SCHEMAS.report, { title: '', text: '' });
// <TextInput {...form.field('title')} />
// <button onClick={() => form.submit((values) => act(...))}>
export function useForm(schema, initial) {
  const initialRef = useRef(initial);
  const [values, setValues] = useState(initial);
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(false);

  const set = useCallback((name, value) => {
    setValues((v) => ({ ...v, [name]: value }));
    // Once a field has shown an error, re-check it as the user fixes it.
    setErrors((e) => (e[name] && schema[name] ? { ...e, [name]: fieldError(schema[name], value) } : e));
  }, [schema]);

  const reset = useCallback((next = initialRef.current) => {
    setValues(next);
    setErrors({});
  }, []);

  // Validates, then calls `send(values)`. The form resets when send returns true.
  const submit = async (send, { resetOnSuccess = true } = {}) => {
    const result = validate(schema, values);
    setErrors(result.errors);
    if (!result.ok) return false;
    setBusy(true);
    try {
      const ok = await send(values);
      if (ok && resetOnSuccess) reset();
      return ok;
    } finally {
      setBusy(false);
    }
  };

  const field = (name) => {
    const spec = schema[name] || {};
    return {
      label: spec.label,
      value: values[name] ?? '',
      onChange: (v) => set(name, v),
      error: errors[name],
      maxLength: spec.max,
      required: !!spec.required,
    };
  };

  return { values, errors, busy, set, setErrors, reset, submit, field };
}

// ---- Field wrapper ---------------------------------------------------------
// Label + control + footer (error on the left, character counter on the right).
export function Field({ id, label, required, hint, error, count, maxLength, showCount, className = '', children }) {
  const near = maxLength && count >= maxLength * 0.8;
  const counter = maxLength && (showCount || near);
  return (
    <div className={'field ' + className}>
      {label && (
        <label htmlFor={id}>
          {label}
          {required === true && <span className="req" aria-hidden="true"> *</span>}
          {required === false && <span className="opt"> (optional)</span>}
        </label>
      )}
      {children}
      {(error || hint || counter) && (
        <div className="field-foot">
          {error
            ? <span id={id + '-err'} className="field-error" role="alert">{error}</span>
            : hint && <span className="field-hint">{hint}</span>}
          {counter && (
            <span className={'field-count' + (count >= maxLength ? ' full' : near ? ' near' : '')} aria-live="polite">
              {count}/{maxLength}
            </span>
          )}
        </div>
      )}
    </div>
  );
}

// ---- Text input ------------------------------------------------------------
export function TextInput({ label, value, onChange, error, maxLength, required, hint, showCount, className, ...rest }) {
  const id = useId();
  return (
    <Field id={id} label={label} required={required} hint={hint} error={error} count={String(value).length} maxLength={maxLength} showCount={showCount} className={className}>
      <input
        id={id}
        value={value}
        maxLength={maxLength}
        aria-invalid={!!error}
        aria-describedby={error ? id + '-err' : undefined}
        className={error ? 'invalid' : undefined}
        onChange={(e) => onChange(e.target.value)}
        {...rest}
      />
    </Field>
  );
}

// ---- Text area -------------------------------------------------------------
// Grows with its content between minRows and maxRows, then scrolls. The manual
// resize handle is disabled so layouts stay tidy.
export function TextArea({ label, value, onChange, error, maxLength, required, hint, showCount = true, minRows = 3, maxRows = 10, className, ...rest }) {
  const id = useId();
  const ref = useRef(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const style = getComputedStyle(el);
    const line = parseFloat(style.lineHeight) || 22;
    const chrome = parseFloat(style.paddingTop) + parseFloat(style.paddingBottom) + parseFloat(style.borderTopWidth) + parseFloat(style.borderBottomWidth);
    const min = minRows * line + chrome;
    const max = maxRows * line + chrome;
    el.style.height = 'auto';
    const wanted = el.scrollHeight + parseFloat(style.borderTopWidth) + parseFloat(style.borderBottomWidth);
    el.style.height = Math.min(Math.max(wanted, min), max) + 'px';
    el.style.overflowY = wanted > max ? 'auto' : 'hidden';
  }, [value, minRows, maxRows]);

  return (
    <Field id={id} label={label} required={required} hint={hint} error={error} count={String(value).length} maxLength={maxLength} showCount={showCount} className={className}>
      <textarea
        ref={ref}
        id={id}
        rows={minRows}
        value={value}
        maxLength={maxLength}
        aria-invalid={!!error}
        aria-describedby={error ? id + '-err' : undefined}
        className={error ? 'invalid' : undefined}
        onChange={(e) => onChange(e.target.value)}
        {...rest}
      />
    </Field>
  );
}

// ---- Select ----------------------------------------------------------------
export function SelectField({ label, value, onChange, error, required, hint, children, className, ...rest }) {
  const id = useId();
  return (
    <Field id={id} label={label} required={required} hint={hint} error={error} className={className}>
      <select id={id} value={value} aria-invalid={!!error} className={error ? 'invalid' : undefined} onChange={(e) => onChange(e.target.value)} {...rest}>
        {children}
      </select>
    </Field>
  );
}

// ---- Form card -------------------------------------------------------------
// A card with a title, the fields, and a submit button. Enter submits from
// single-line inputs; `busy` prevents double submits.
// `onCancel` adds a Cancel button (used by the edit forms).
export function FormCard({ title, onSubmit, busy, submitLabel, busyLabel = 'Saving…', onCancel, children }) {
  const handle = (e) => {
    e.preventDefault();
    if (!busy) onSubmit();
  };
  return (
    <form className="card" noValidate onSubmit={handle}>
      {title && <h2>{title}</h2>}
      {children}
      <div className="row">
        <button className="btn" type="submit" disabled={busy}>{busy ? busyLabel : submitLabel}</button>
        {onCancel && <button className="btn ghost" type="button" onClick={onCancel} disabled={busy}>Cancel</button>}
      </div>
    </form>
  );
}

// ---- Member picker ---------------------------------------------------------
// Long lists (or `search`) get a filter box plus "All" / "None" for what is shown.
export function MemberPicker({ users, value, onChange, empty = 'No employees yet.', search }) {
  const [q, setQ] = useState('');
  const toggle = (id) => onChange(value.includes(id) ? value.filter((x) => x !== id) : [...value, id]);
  if (!users.length) return <p className="sub" style={{ margin: '0 0 12px' }}>{empty}</p>;
  const tools = search ?? users.length > 8;
  const shown = q ? users.filter((u) => (u.name + ' ' + (u.email || '')).toLowerCase().includes(q.trim().toLowerCase())) : users;
  const ids = shown.map((u) => u.id);
  return (
    <>
      {tools && (
        <div className="row" style={{ marginBottom: 8 }}>
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={`Search ${users.length}…`} aria-label="Filter list" style={{ margin: 0, flex: 1 }} />
          <button type="button" className="btn ghost sm" onClick={() => onChange([...new Set([...value, ...ids])])}>All</button>
          <button type="button" className="btn ghost sm" onClick={() => onChange(value.filter((id) => !ids.includes(id)))}>None</button>
          <small style={{ color: 'var(--mu)', whiteSpace: 'nowrap' }}>{value.filter((id) => users.some((u) => u.id === id)).length} picked</small>
        </div>
      )}
      <div className="pick">
        {shown.map((u) => (
          <label key={u.id}>
            <input type="checkbox" checked={value.includes(u.id)} onChange={() => toggle(u.id)} />
            {u.name}
          </label>
        ))}
        {!shown.length && <p className="sub" style={{ margin: 0 }}>No match.</p>}
      </div>
    </>
  );
}
