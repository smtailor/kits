import { escapeRegex, humanize, idString, isPlainObject } from './util';

export type FieldType =
  | 'text'
  | 'textarea'
  | 'email'
  | 'url'
  | 'phone'
  | 'number'
  | 'date'
  | 'datetime'
  | 'select'
  | 'toggle'
  | 'ref'
  | 'json';

export const FIELD_TYPES: readonly FieldType[] = ['text', 'textarea', 'email', 'url', 'phone', 'number', 'date', 'datetime', 'select', 'toggle', 'ref', 'json'];

export type SelectOptions = Record<string, string> | ReadonlyArray<string | { value: string; label: string }>;

export interface FieldDef {
  type: FieldType;
  label?: string;
  help?: string;
  placeholder?: string;
  required?: boolean;
  /** Pole widoczne, ale nie do zmiany w panelu. */
  readOnly?: boolean;
  /** Pole do wypełnienia tylko przy dodawaniu rekordu. */
  createOnly?: boolean;
  /** Nagłówek grupy pól w formularzu. */
  section?: string;
  /** Wartość ukrywana w dzienniku zmian. */
  sensitive?: boolean;
  min?: number;
  max?: number;
  integer?: boolean;
  /** Jednostka pokazywana przy liczbie, np. `kg`. */
  unit?: string;
  minLength?: number;
  maxLength?: number;
  pattern?: RegExp | string;
  /** Komunikat, gdy wartość nie pasuje do `pattern`. */
  patternMessage?: string;
  options?: SelectOptions;
  /** Dla `ref`: nazwa zasobu, na który wskazuje pole. */
  resource?: string;
}

export interface NormalizedField {
  key: string;
  type: FieldType;
  label: string;
  help?: string;
  placeholder?: string;
  required: boolean;
  readOnly: boolean;
  createOnly: boolean;
  section?: string;
  sensitive: boolean;
  min?: number;
  max?: number;
  integer: boolean;
  unit?: string;
  minLength?: number;
  maxLength?: number;
  pattern?: RegExp;
  patternMessage?: string;
  options?: { value: string; label: string }[];
  resource?: string;
  /** Jak wartość jest zapisana w bazie (z modelu Mongoose): wpływa na rzutowanie id. */
  storage?: 'objectId' | 'string' | 'number' | 'other';
}

export function normalizeOptions(options: SelectOptions | undefined): { value: string; label: string }[] | undefined {
  if (!options) return undefined;
  if (Array.isArray(options)) {
    return options.map((o) => (typeof o === 'string' ? { value: o, label: o } : { value: String(o.value), label: String(o.label) }));
  }
  return Object.entries(options as Record<string, string>).map(([value, label]) => ({ value, label: String(label) }));
}

export function normalizeField(key: string, def: FieldDef): NormalizedField {
  const pattern = def.pattern === undefined ? undefined : def.pattern instanceof RegExp ? def.pattern : new RegExp(def.pattern);
  return {
    key,
    type: def.type,
    label: def.label ?? humanize(key),
    ...(def.help ? { help: def.help } : {}),
    ...(def.placeholder ? { placeholder: def.placeholder } : {}),
    required: Boolean(def.required),
    readOnly: Boolean(def.readOnly),
    createOnly: Boolean(def.createOnly),
    ...(def.section ? { section: def.section } : {}),
    sensitive: Boolean(def.sensitive),
    ...(def.min !== undefined ? { min: def.min } : {}),
    ...(def.max !== undefined ? { max: def.max } : {}),
    integer: Boolean(def.integer),
    ...(def.unit ? { unit: def.unit } : {}),
    ...(def.minLength !== undefined ? { minLength: def.minLength } : {}),
    ...(def.maxLength !== undefined ? { maxLength: def.maxLength } : {}),
    ...(pattern ? { pattern } : {}),
    ...(def.patternMessage ? { patternMessage: def.patternMessage } : {}),
    ...(def.options ? { options: normalizeOptions(def.options) } : {}),
    ...(def.resource ? { resource: def.resource } : {}),
  };
}

/** Opis pola dla panelu (bez funkcji, RegExp jako tekst). */
export function publicField(field: NormalizedField) {
  const { pattern, storage: _storage, ...rest } = field;
  return { ...rest, ...(pattern ? { pattern: { source: pattern.source, flags: pattern.flags } } : {}) };
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE = /^\+?[0-9(][0-9 ()\-]{4,18}[0-9]$/;
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

export class FieldProblem extends Error {}

function isEmpty(value: unknown): boolean {
  return value === undefined || value === null || (typeof value === 'string' && value.trim() === '');
}

/**
 * Zamienia wartość z panelu na wartość do zapisu w bazie.
 * Rzuca `FieldProblem` z komunikatem dla użytkownika.
 */
export function coerceValue(field: NormalizedField, raw: unknown): unknown {
  if (field.type === 'toggle') {
    if (raw === undefined || raw === null || raw === '') {
      if (field.required) throw new FieldProblem('To pole jest wymagane.');
      return false;
    }
    if (typeof raw === 'boolean') return raw;
    if (raw === 'true' || raw === 1 || raw === '1') return true;
    if (raw === 'false' || raw === 0 || raw === '0') return false;
    throw new FieldProblem('Wybierz tak albo nie.');
  }

  if (isEmpty(raw)) {
    if (field.required) throw new FieldProblem('To pole jest wymagane.');
    if (['text', 'textarea', 'phone'].includes(field.type) && typeof raw === 'string') return '';
    return null;
  }

  switch (field.type) {
    case 'text':
    case 'textarea':
    case 'phone':
    case 'email':
    case 'url': {
      if (typeof raw !== 'string' && typeof raw !== 'number') throw new FieldProblem('Wpisz tekst.');
      const value = field.type === 'textarea' ? String(raw).replace(/\r\n/g, '\n').trimEnd() : String(raw).trim();
      if (field.minLength !== undefined && value.length < field.minLength) throw new FieldProblem(`Wpisz co najmniej ${field.minLength} znaków.`);
      if (field.maxLength !== undefined && value.length > field.maxLength) throw new FieldProblem(`Wpisz co najwyżej ${field.maxLength} znaków.`);
      if (field.type === 'email' && !EMAIL.test(value)) throw new FieldProblem('To nie wygląda na adres e-mail.');
      if (field.type === 'phone' && !PHONE.test(value)) throw new FieldProblem('Wpisz numer telefonu, np. +48 600 100 200.');
      if (field.type === 'url') {
        let ok = false;
        try {
          ok = ['http:', 'https:'].includes(new URL(value).protocol);
        } catch {
          ok = false;
        }
        if (!ok) throw new FieldProblem('Podaj pełny adres zaczynający się od https://');
      }
      if (field.pattern) {
        field.pattern.lastIndex = 0;
        if (!field.pattern.test(value)) throw new FieldProblem(field.patternMessage ?? 'Niepoprawny format.');
      }
      return value;
    }
    case 'number': {
      const value = typeof raw === 'number' ? raw : typeof raw === 'string' ? Number(raw.replace(',', '.').trim()) : NaN;
      if (!Number.isFinite(value)) throw new FieldProblem('Wpisz liczbę.');
      if (field.integer && !Number.isInteger(value)) throw new FieldProblem('Wpisz liczbę całkowitą.');
      if (field.min !== undefined && value < field.min) throw new FieldProblem(`Najmniejsza wartość to ${field.min}.`);
      if (field.max !== undefined && value > field.max) throw new FieldProblem(`Największa wartość to ${field.max}.`);
      return value;
    }
    case 'date':
    case 'datetime': {
      const value = raw instanceof Date ? raw : typeof raw === 'string' ? new Date(DATE_ONLY.test(raw.trim()) ? `${raw.trim()}T00:00:00.000Z` : raw.trim()) : new Date(NaN);
      if (Number.isNaN(value.getTime())) throw new FieldProblem('Podaj poprawną datę.');
      return value;
    }
    case 'select': {
      const value = String(raw);
      if (field.options && !field.options.some((o) => o.value === value)) throw new FieldProblem('Wybierz jedną z dostępnych wartości.');
      return value;
    }
    case 'ref': {
      if (typeof raw !== 'string' && typeof raw !== 'number' && !(typeof raw === 'object' && raw && 'toHexString' in raw)) throw new FieldProblem('Wybierz rekord z listy.');
      return idString(raw);
    }
    case 'json':
      throw new FieldProblem('To pole można tylko oglądać.');
    default:
      throw new FieldProblem('Nieznany typ pola.');
  }
}

/** Wartość z bazy w postaci do JSON. */
export function serializeValue(field: NormalizedField | undefined, value: unknown): unknown {
  if (value === undefined) return null;
  if (value === null) return null;
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return null;
    return field?.type === 'date' ? value.toISOString().slice(0, 10) : value.toISOString();
  }
  if (typeof value === 'object' && value !== null && 'toHexString' in value) return idString(value);
  if (field?.type === 'json') return toPlainJson(value);
  if (Array.isArray(value)) return value.map((v) => serializeValue(undefined, v));
  if (isPlainObject(value)) return toPlainJson(value);
  return value;
}

function toPlainJson(value: unknown): unknown {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'object' && 'toHexString' in (value as object)) return idString(value);
  if (Array.isArray(value)) return value.map(toPlainJson);
  if (typeof value === 'object') {
    return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, toPlainJson(v)]));
  }
  return value;
}

type FilterSpec = string | Record<string, string>;

/**
 * Warunek Mongo dla filtra z panelu. `__empty` i `__notempty` działają dla każdego typu.
 * Zwraca `undefined`, gdy filtr jest pusty.
 */
export function fieldFilter(field: NormalizedField, spec: FilterSpec, castRef: (id: string) => unknown): Record<string, unknown> | undefined {
  if (spec === '' || spec === undefined) return undefined;
  if (spec === '__empty') return { [field.key]: { $in: [null, ''] } };
  if (spec === '__notempty') return { [field.key]: { $nin: [null, ''] } };

  const range = (cast: (v: string, end: boolean) => unknown) => {
    if (typeof spec === 'string') {
      if (field.type === 'date') {
        const from = cast(spec, false);
        const to = cast(spec, true);
        return { [field.key]: { $gte: from, $lte: to } };
      }
      return { [field.key]: cast(spec, false) };
    }
    const cond: Record<string, unknown> = {};
    if (spec.gte) cond.$gte = cast(spec.gte, false);
    if (spec.lte) cond.$lte = cast(spec.lte, true);
    if (spec.gt) cond.$gt = cast(spec.gt, false);
    if (spec.lt) cond.$lt = cast(spec.lt, false);
    return Object.keys(cond).length ? { [field.key]: cond } : undefined;
  };

  switch (field.type) {
    case 'number':
      return range((v) => {
        const n = Number(v);
        if (!Number.isFinite(n)) throw new FieldProblem('Filtr wymaga liczby.');
        return n;
      });
    case 'date':
    case 'datetime':
      return range((v, end) => {
        const date = DATE_ONLY.test(v) ? new Date(`${v}T${end ? '23:59:59.999' : '00:00:00.000'}Z`) : new Date(v);
        if (Number.isNaN(date.getTime())) throw new FieldProblem('Filtr wymaga daty.');
        return date;
      });
    case 'toggle': {
      const v = typeof spec === 'string' ? spec : '';
      if (v === 'true') return { [field.key]: true };
      if (v === 'false') return { [field.key]: { $ne: true } };
      throw new FieldProblem('Filtr wymaga wartości true albo false.');
    }
    case 'select': {
      const values = (typeof spec === 'string' ? spec : '').split(',').map((s) => s.trim()).filter(Boolean);
      if (!values.length) return undefined;
      return { [field.key]: values.length === 1 ? values[0] : { $in: values } };
    }
    case 'ref': {
      const ids = (typeof spec === 'string' ? spec : '').split(',').map((s) => s.trim()).filter(Boolean);
      if (!ids.length) return undefined;
      const cast = ids.map(castRef);
      return { [field.key]: cast.length === 1 ? cast[0] : { $in: cast } };
    }
    default: {
      if (typeof spec !== 'string') return undefined;
      return { [field.key]: { $regex: `^${escapeRegex(spec.trim())}$`, $options: 'i' } };
    }
  }
}

/** Porównanie wartości po serializacji (do dziennika zmian). */
export function sameValue(a: unknown, b: unknown): boolean {
  return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
}
