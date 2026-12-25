import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { usePanel } from '../context';
import { displayText, isEmptyValue } from '../format';
import { Link } from '../router';
import type { Field, Refs } from '../types';
import { Button, Icon } from './ui';

export type FormRow = Record<string, string | boolean>;
export type FormValue = string | boolean | FormRow[];
export type FormState = Record<string, FormValue>;

function pad(n: number) {
  return String(n).padStart(2, '0');
}

function isoToLocalInput(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** Wartość z API → wartość pola formularza. */
export function toForm(field: Field, value: unknown): FormValue {
  if (field.type === 'toggle') return Boolean(value);
  if (field.type === 'tags') return Array.isArray(value) ? value.map(String).join('\n') : '';
  if (field.type === 'list') return Array.isArray(value) ? value.map((row) => listRowToForm(field, row)) : [];
  if (value === null || value === undefined) return '';
  if (field.type === 'datetime') return isoToLocalInput(String(value));
  if (field.type === 'json') return JSON.stringify(value, null, 2);
  return String(value);
}

/** Wartość pola formularza → wartość do wysłania. */
export function fromForm(field: Field, value: FormValue | undefined): unknown {
  if (field.type === 'toggle') return Boolean(value);
  if (field.type === 'tags') {
    const text = typeof value === 'string' ? value : '';
    return text.split('\n').map((line) => line.trim()).filter(Boolean);
  }
  if (field.type === 'list') {
    const rows = Array.isArray(value) ? value : [];
    const editable = (field.fields ?? []).filter((sub) => !sub.readOnly);
    return rows.map((row) => Object.fromEntries(editable.map((sub) => [sub.key, fromForm(sub, row[sub.key])])));
  }
  const text = typeof value === 'string' ? value : '';
  if (['number', 'date', 'datetime', 'ref', 'select'].includes(field.type) && text.trim() === '') return null;
  if (field.type === 'datetime') {
    const d = new Date(text);
    return Number.isNaN(d.getTime()) ? text : d.toISOString();
  }
  return text;
}

/** Wiersz listy z API → wiersz formularza (pola wiersza to zwykłe pola, bez zagnieżdżeń). */
function listRowToForm(field: Field, row: unknown): FormRow {
  const values = row && typeof row === 'object' ? (row as Record<string, unknown>) : {};
  return Object.fromEntries((field.fields ?? []).map((sub) => [sub.key, toForm(sub, values[sub.key]) as string | boolean]));
}

/** Nowy, pusty wiersz listy (z wartościami startowymi pól). */
export function newListRow(field: Field): FormRow {
  return Object.fromEntries((field.fields ?? []).map((sub) => [sub.key, toForm(sub, sub.default ?? null) as string | boolean]));
}

export function initialForm(fields: Field[], values: Record<string, unknown> = {}): FormState {
  return Object.fromEntries(fields.map((f) => [f.key, toForm(f, values[f.key])]));
}

/** Wartości startowe pól z `default` (formularz akcji i nowego rekordu). */
export function fieldDefaults(fields: Field[]): Record<string, unknown> {
  return Object.fromEntries(fields.filter((f) => f.default !== undefined).map((f) => [f.key, f.default]));
}

/** Czy pole widać przy obecnych wartościach (warunek `visibleIf`). Wartości z API albo z formularza. */
export function isFieldVisible(field: Field, values: Record<string, unknown>): boolean {
  if (!field.visibleIf) return true;
  return Object.entries(field.visibleIf).every(([key, allowed]) => {
    const current = values[key];
    return allowed.some((value) => String(value) === String(current ?? ''));
  });
}

/** Zmienione pola (do PATCH). */
export function changedValues(fields: Field[], form: FormState, original: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const field of fields) {
    const next = fromForm(field, form[field.key]);
    const before = fromForm(field, toForm(field, original[field.key]));
    if (JSON.stringify(next ?? null) !== JSON.stringify(before ?? null)) out[field.key] = next;
  }
  return out;
}

/** Szkic formularza dla podpowiedzi na żywo: wszystkie pola, puste też (żeby było widać, co wyczyszczono). */
export function draftValues(fields: Field[], form: FormState): Record<string, unknown> {
  return Object.fromEntries(fields.map((field) => [field.key, fromForm(field, form[field.key])]));
}

export function formPayload(fields: Field[], form: FormState): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const field of fields) {
    const value = fromForm(field, form[field.key]);
    if (field.type !== 'toggle' && (value === null || value === '' || (Array.isArray(value) && !value.length)) && !field.required) continue;
    out[field.key] = value;
  }
  return out;
}

interface InputProps {
  field: Field;
  value: FormValue | undefined;
  onChange: (value: FormValue) => void;
  error?: string;
  /** Podpowiedź na żywo od aplikacji (np. cena wybranej pozycji): pod polem, nad tekstem pomocy. */
  hint?: string;
  /** Wszystkie błędy formularza: lista bierze z nich błędy pól wierszy (`pole.numer.podpole`). */
  errors?: Record<string, string>;
  disabled?: boolean;
  autoFocus?: boolean;
  refs?: Refs;
}

export function FieldInput({ field, value, onChange, error, hint, errors, disabled, autoFocus, refs }: InputProps) {
  const id = useId();
  const helpId = `${id}-help`;
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  const described = [hint ? hintId : '', field.help ? helpId : '', error ? errorId : ''].filter(Boolean).join(' ') || undefined;
  const common = {
    id,
    disabled,
    autoFocus,
    'aria-invalid': error ? true : undefined,
    'aria-describedby': described,
    placeholder: field.placeholder,
  } as const;
  const text = typeof value === 'string' ? value : '';

  let control: ReactNode;
  switch (field.type) {
    case 'textarea':
      control = <textarea {...common} rows={4} value={text} maxLength={field.maxLength} onChange={(e) => onChange(e.target.value)} />;
      break;
    case 'json':
      control = <textarea {...common} rows={6} value={text} readOnly className="mono" />;
      break;
    case 'number':
      control = (
        <div className="input-unit">
          <input {...common} type="text" inputMode="decimal" value={text} onChange={(e) => onChange(e.target.value)} />
          {field.unit ? <span className="unit">{field.unit}</span> : null}
        </div>
      );
      break;
    case 'date':
      control = <input {...common} type="date" value={text} onChange={(e) => onChange(e.target.value)} />;
      break;
    case 'datetime':
      control = <input {...common} type="datetime-local" value={text} onChange={(e) => onChange(e.target.value)} />;
      break;
    case 'select':
      control = (
        <select {...common} value={text} onChange={(e) => onChange(e.target.value)}>
          <option value="">{field.required ? 'Wybierz…' : '—'}</option>
          {field.options?.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      );
      break;
    case 'toggle':
      control = (
        <label className="switch">
          <input {...common} type="checkbox" checked={Boolean(value)} onChange={(e) => onChange(e.target.checked)} />
          <span className="switch-track" aria-hidden />
          <span>{value ? 'Tak' : 'Nie'}</span>
        </label>
      );
      break;
    case 'ref':
      control = <RefInput {...common} resource={field.resource!} value={text} onChange={onChange} knownTitle={refs?.[field.resource!]?.[text]} />;
      break;
    case 'tags':
      control = <textarea {...common} rows={Math.min(8, Math.max(3, text.split('\n').length + 1))} value={text} onChange={(e) => onChange(e.target.value)} placeholder={field.placeholder ?? 'Każda pozycja w osobnej linii'} />;
      break;
    case 'image':
      control = (
        <div className="image-input">
          <input {...common} type="url" autoComplete="off" value={text} onChange={(e) => onChange(e.target.value)} placeholder={field.placeholder ?? 'https://…'} />
          {/^https?:\/\//.test(text) ? <img src={text} alt="" className="thumb" loading="lazy" /> : null}
        </div>
      );
      break;
    case 'list':
      control = <ListInput field={field} rows={Array.isArray(value) ? value : []} onChange={onChange} disabled={disabled} id={id} errors={errors} />;
      break;
    default:
      control = (
        <input
          {...common}
          type={field.type === 'email' ? 'email' : field.type === 'url' ? 'url' : field.type === 'phone' ? 'tel' : 'text'}
          autoComplete="off"
          value={text}
          maxLength={field.maxLength}
          onChange={(e) => onChange(e.target.value)}
        />
      );
  }

  return (
    <div className={`field${error && field.type !== 'list' ? ' field-error' : ''}`}>
      {field.type === 'toggle' ? (
        <span className="field-label" id={`${id}-label`}>
          {field.label}
        </span>
      ) : (
        <label className="field-label" htmlFor={id}>
          {field.label}
          {field.required ? <span className="required" aria-label="wymagane"> *</span> : null}
        </label>
      )}
      {control}
      {hint ? (
        <p className="field-hint" id={hintId} aria-live="polite">
          {hint}
        </p>
      ) : null}
      {field.help || field.type === 'tags' ? (
        <p className="field-help" id={helpId}>
          {field.help ?? 'Każda pozycja w osobnej linii.'}
        </p>
      ) : null}
      {error ? (
        <p className="field-message" id={errorId}>
          {error}
        </p>
      ) : null}
    </div>
  );
}

/** Wiersze listy (np. podwarianty): każdy wiersz to zestaw pól; dodawanie, usuwanie i kolejność. */
function ListInput({
  field,
  rows,
  onChange,
  disabled,
  id,
  errors,
}: {
  field: Field;
  rows: FormRow[];
  onChange: (value: FormValue) => void;
  disabled?: boolean;
  id: string;
  errors?: Record<string, string>;
}) {
  const sub = field.fields ?? [];
  const update = (index: number, key: string, value: FormValue) => onChange(rows.map((row, i) => (i === index ? { ...row, [key]: value as string | boolean } : row)));
  const move = (index: number, delta: number) => {
    const next = [...rows];
    const [row] = next.splice(index, 1);
    next.splice(index + delta, 0, row);
    onChange(next);
  };
  const full = field.maxItems !== undefined && rows.length >= field.maxItems;
  return (
    <div className="list-input" id={id}>
      {rows.length === 0 ? <p className="muted small">Brak pozycji.</p> : null}
      {rows.map((row, index) => {
        const title = (field.itemLabel && String(row[field.itemLabel] || '')) || (field.itemKey && String(row[field.itemKey] || '')) || `Pozycja ${index + 1}`;
        return (
          <div className="list-row" key={index}>
            <div className="list-row-head">
              <strong>{title}</strong>
              <div className="list-row-tools">
                <button type="button" className="icon-btn" disabled={disabled || index === 0} onClick={() => move(index, -1)} aria-label={`Przesuń wyżej: ${title}`}>
                  <Icon name="arrow-up" />
                </button>
                <button type="button" className="icon-btn" disabled={disabled || index === rows.length - 1} onClick={() => move(index, 1)} aria-label={`Przesuń niżej: ${title}`}>
                  <Icon name="arrow-down" />
                </button>
                <button type="button" className="icon-btn" disabled={disabled} onClick={() => onChange(rows.filter((_, i) => i !== index))} aria-label={`Usuń: ${title}`}>
                  <Icon name="trash" />
                </button>
              </div>
            </div>
            <div className="form-grid">
              {sub.map((subField) =>
                subField.readOnly ? (
                  <div key={subField.key} className="field field-static">
                    <span className="field-label">{subField.label}</span>
                    <div className="static-value">
                      <FieldValue field={subField} value={fromForm(subField, row[subField.key])} compact />
                    </div>
                  </div>
                ) : (
                  <div key={subField.key} className={subField.type === 'textarea' || subField.type === 'tags' ? 'span-2' : ''}>
                    <FieldInput
                      field={subField}
                      value={row[subField.key]}
                      onChange={(value) => update(index, subField.key, value)}
                      error={errors?.[`${field.key}.${index}.${subField.key}`]}
                      disabled={disabled}
                    />
                  </div>
                ),
              )}
            </div>
          </div>
        );
      })}
      <Button disabled={disabled || full} onClick={() => onChange([...rows, newListRow(field)])}>
        <Icon name="plus" /> Dodaj pozycję
      </Button>
    </div>
  );
}

/** Wybór rekordu innego zasobu z podpowiedziami. */
function RefInput({
  resource,
  value,
  onChange,
  knownTitle,
  id,
  disabled,
  ...rest
}: {
  resource: string;
  value: string;
  onChange: (value: string) => void;
  knownTitle?: string;
  id: string;
  disabled?: boolean;
  autoFocus?: boolean;
  placeholder?: string;
  'aria-invalid'?: boolean;
  'aria-describedby'?: string;
}) {
  const { api } = usePanel();
  const [title, setTitle] = useState(knownTitle ?? '');
  const [query, setQuery] = useState<string | null>(null);
  const [items, setItems] = useState<{ id: string; title: string }[]>([]);
  const [active, setActive] = useState(0);
  const [loading, setLoading] = useState(false);
  const listId = `${id}-list`;
  const blurTimer = useRef<number | undefined>(undefined);

  useEffect(() => {
    if (!value) {
      setTitle('');
      return;
    }
    if (knownTitle) {
      setTitle(knownTitle);
      return;
    }
    let alive = true;
    api.lookup(resource, `?ids=${encodeURIComponent(value)}`).then(
      (res) => alive && setTitle(res.items[0]?.title ?? value),
      () => alive && setTitle(value),
    );
    return () => {
      alive = false;
    };
  }, [api, resource, value, knownTitle]);

  useEffect(() => {
    if (query === null) return;
    setLoading(true);
    const timer = window.setTimeout(() => {
      api.lookup(resource, query ? `?q=${encodeURIComponent(query)}` : '').then(
        (res) => {
          setItems(res.items);
          setActive(0);
          setLoading(false);
        },
        () => setLoading(false),
      );
    }, 200);
    return () => window.clearTimeout(timer);
  }, [api, resource, query]);

  const choose = (item: { id: string; title: string }) => {
    onChange(item.id);
    setTitle(item.title);
    setQuery(null);
  };

  const open = query !== null;
  return (
    <div className="ref-input">
      <input
        {...rest}
        id={id}
        disabled={disabled}
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        autoComplete="off"
        value={open ? query : title}
        placeholder={rest.placeholder ?? 'Zacznij pisać, żeby wyszukać…'}
        onFocus={() => setQuery('')}
        onChange={(e) => setQuery(e.target.value)}
        onBlur={() => {
          blurTimer.current = window.setTimeout(() => setQuery(null), 150);
        }}
        onKeyDown={(e) => {
          if (!open) return;
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            setActive((a) => Math.min(items.length - 1, a + 1));
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setActive((a) => Math.max(0, a - 1));
          } else if (e.key === 'Enter' && items[active]) {
            e.preventDefault();
            choose(items[active]);
          } else if (e.key === 'Escape') {
            e.stopPropagation();
            setQuery(null);
          }
        }}
      />
      {value && !disabled ? (
        <button
          type="button"
          className="ref-clear"
          aria-label="Wyczyść"
          onClick={() => {
            onChange('');
            setTitle('');
          }}
        >
          ×
        </button>
      ) : null}
      {open ? (
        <ul className="ref-list" id={listId} role="listbox" onMouseDown={(e) => e.preventDefault()}>
          {loading && !items.length ? <li className="ref-empty">Szukam…</li> : null}
          {!loading && !items.length ? <li className="ref-empty">Nic nie znaleziono</li> : null}
          {items.map((item, index) => (
            <li key={item.id} role="option" aria-selected={index === active} className={index === active ? 'active' : ''} onClick={() => choose(item)}>
              {item.title}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

/** Wartość pola do podglądu (szczegóły, tabela). */
export function FieldValue({ field, value, refs, compact }: { field: Field; value: unknown; refs?: Refs; compact?: boolean }) {
  if (isEmptyValue(value)) return <span className="muted">—</span>;
  const text = displayText(field, value, refs);
  switch (field.type) {
    case 'ref':
      return field.resource ? (
        <Link to={`/r/${field.resource}/${encodeURIComponent(String(value))}`} onClick={(e) => e.stopPropagation()}>
          {text}
        </Link>
      ) : (
        <>{text}</>
      );
    case 'email':
      return compact ? <>{text}</> : <a href={`mailto:${text}`}>{text}</a>;
    case 'url':
      return compact ? (
        <>{text}</>
      ) : (
        <a href={text} target="_blank" rel="noopener noreferrer">
          {text}
        </a>
      );
    case 'toggle':
      return <span className={value ? 'yes' : 'no'}>{text}</span>;
    case 'textarea':
      return compact ? <span className="clip">{text}</span> : <span className="pre">{text}</span>;
    case 'json':
      return compact ? <span className="mono clip">{text}</span> : <pre className="mono json">{JSON.stringify(value, null, 2)}</pre>;
    case 'tags':
      return compact ? (
        <span className="clip">{text}</span>
      ) : (
        <span className="chips">
          {(value as unknown[]).map((tag, i) => (
            <span key={i} className="chip">
              {String(tag)}
            </span>
          ))}
        </span>
      );
    case 'image':
      return <img src={String(value)} alt="" className={compact ? 'thumb thumb-sm' : 'thumb'} loading="lazy" />;
    case 'list':
      return compact ? <>{text}</> : <ListValue field={field} rows={value as Record<string, unknown>[]} />;
    default:
      return <>{text}</>;
  }
}

/** Wiersze listy jako mała tabela (bez długich pól tekstowych). */
function ListValue({ field, rows }: { field: Field; rows: Record<string, unknown>[] }) {
  const columns = (field.fields ?? []).filter((sub) => sub.type !== 'textarea');
  return (
    <div className="table-wrap">
      <table className="table table-compact">
        <thead>
          <tr>
            {columns.map((sub) => (
              <th key={sub.key}>{sub.label}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={i}>
              {columns.map((sub) => (
                <td key={sub.key}>
                  <FieldValue field={sub} value={row?.[sub.key]} compact />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Pola pogrupowane według `section`. */
export function groupBySection(fields: Field[], values?: Record<string, unknown>): { section?: string; fields: Field[] }[] {
  if (values) fields = fields.filter((field) => isFieldVisible(field, values));
  const groups = new Map<string | undefined, Field[]>();
  for (const field of fields) {
    if (!groups.has(field.section)) groups.set(field.section, []);
    groups.get(field.section)!.push(field);
  }
  return [...groups].map(([section, list]) => ({ section, fields: list }));
}
