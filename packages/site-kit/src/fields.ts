// Pola do edycji w SMTailor. Typy i nazwy właściwości są takie same jak w edytorze stron SMTailor,
// więc panel edycji w SMTailor rysuje je swoimi kontrolkami (tekst, zdjęcie z Multimediów, przycisk, kolor…).

export type FieldGroup = 'content' | 'layout';

interface FieldBase {
  label: string;
  help?: string;
  /** „layout” trafia w SMTailor do części „Układ” panelu. Domyślnie „content”. */
  group?: FieldGroup;
}

export interface TextFieldDef extends FieldBase {
  type: 'text' | 'textarea';
  placeholder?: string;
  /** Zalecana długość: SMTailor pokazuje licznik, tekstu nie ucina. */
  maxChars?: number;
  default?: string;
}
export interface ImageFieldDef extends FieldBase {
  type: 'image';
  default?: ImageValue;
}
export interface LinkFieldDef extends FieldBase {
  type: 'link';
  /** Odnośnik tekstowy, bez kolorów przycisku. */
  plain?: boolean;
  default?: LinkValue;
}
export interface HrefFieldDef extends FieldBase {
  type: 'href';
  placeholder?: string;
  default?: string;
}
export interface ToggleFieldDef extends FieldBase {
  type: 'toggle';
  default?: boolean;
}
export interface ColorFieldDef extends FieldBase {
  type: 'color';
  /** #RRGGBB albo pusty („automatycznie”). */
  default?: string;
}
export interface SelectFieldDef extends FieldBase {
  type: 'select';
  options: { value: string; label: string }[];
  default?: string;
}

export type SimpleFieldDef = TextFieldDef | ImageFieldDef | LinkFieldDef | HrefFieldDef | ToggleFieldDef | ColorFieldDef | SelectFieldDef;

export interface ListFieldDef extends FieldBase {
  type: 'list';
  /** Nazwa jednej pozycji, np. „Pozycja”, „Plik”. */
  itemLabel: string;
  /** Pole pozycji pokazywane jako jej tytuł na zwiniętej karcie. */
  titleKey: string;
  fields: Record<string, SimpleFieldDef>;
  min?: number;
  max?: number;
  default?: Record<string, unknown>[];
}

export type FieldDef = SimpleFieldDef | ListFieldDef;
export type FieldMap = Record<string, FieldDef>;

export type ImageValue = { url: string; alt: string };
export type LinkValue = { label: string; href: string; bg?: string; fg?: string };

/** Pole w opisie dla SMTailor (bez funkcji, z kluczem). */
export type FieldJson = {
  key: string;
  type: FieldDef['type'];
  label: string;
  help?: string;
  group?: FieldGroup;
  placeholder?: string;
  maxChars?: number;
  plain?: boolean;
  options?: { value: string; label: string }[];
  itemLabel?: string;
  titleKey?: string;
  min?: number;
  max?: number;
  fields?: FieldJson[];
  /** Wartości nowej pozycji listy. */
  itemDefaults?: Record<string, unknown>;
};

type Opts<T> = Omit<T, 'type' | 'label'>;
type SelectOption = string | [string, string] | { value: string; label: string };

/**
 * Pola do edycji:
 *
 * ```js
 * fields: {
 *   title: field.text('Tytuł', { default: 'Doradztwo' }),
 *   body: field.textarea('Treść', { default: 'Pierwszy akapit.\n\nDrugi akapit.' }),
 *   button: field.link('Przycisk', { default: { label: 'Kontakt', href: '/kontakt' } }),
 * }
 * ```
 */
export const field = {
  text: (label: string, opts: Opts<TextFieldDef> = {}): TextFieldDef => ({ type: 'text', label, ...opts }),
  textarea: (label: string, opts: Opts<TextFieldDef> = {}): TextFieldDef => ({ type: 'textarea', label, ...opts }),
  image: (label: string, opts: Opts<ImageFieldDef> = {}): ImageFieldDef => ({ type: 'image', label, ...opts }),
  link: (label: string, opts: Opts<LinkFieldDef> = {}): LinkFieldDef => ({ type: 'link', label, ...opts }),
  href: (label: string, opts: Opts<HrefFieldDef> = {}): HrefFieldDef => ({ type: 'href', label, ...opts }),
  toggle: (label: string, opts: Opts<ToggleFieldDef> = {}): ToggleFieldDef => ({ type: 'toggle', label, ...opts }),
  color: (label: string, opts: Opts<ColorFieldDef> = {}): ColorFieldDef => ({ type: 'color', label, ...opts }),
  select: (label: string, options: SelectOption[], opts: Opts<Omit<SelectFieldDef, 'options'>> = {}): SelectFieldDef => ({
    type: 'select',
    label,
    options: options.map((o) => (typeof o === 'string' ? { value: o, label: o } : Array.isArray(o) ? { value: o[0], label: o[1] } : o)),
    ...opts,
  }),
  list: (label: string, opts: Opts<ListFieldDef>): ListFieldDef => ({ type: 'list', label, ...opts }),
};

export const FIELD_KEY = /^[a-zA-Z][a-zA-Z0-9_]{0,59}$/;
const ITEM_ID = /^[A-Za-z0-9_-]{1,40}$/;
const COLOR = /^#[0-9a-fA-F]{6}$/;
const MAX_TEXT = 10000;
const MAX_TEXTAREA = 20000;
const MAX_LIST = 100;

/** Bezpieczny adres odnośnika: ścieżka strony, kotwica, http(s), mailto, tel. Inne (np. javascript:) — pusty. */
export function safeHref(value: unknown): string {
  const href = typeof value === 'string' ? value.trim().slice(0, 2000) : '';
  if (!href) return '';
  if (href.startsWith('/') && !href.startsWith('//')) return href;
  if (href.startsWith('#') || href.startsWith('?')) return href;
  if (/^(https?:\/\/|mailto:|tel:)/i.test(href)) return href;
  return '';
}

/** Adres zdjęcia: http(s) albo ścieżka na tej samej stronie. */
export function safeImageUrl(value: unknown): string {
  const url = typeof value === 'string' ? value.trim().slice(0, 2000) : '';
  if (!url) return '';
  if (url.startsWith('/') && !url.startsWith('//')) return url;
  return /^https?:\/\//i.test(url) ? url : '';
}

export function safeColor(value: unknown): string {
  return typeof value === 'string' && COLOR.test(value.trim()) ? value.trim().toLowerCase() : '';
}

const isObject = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

/** Wartość domyślna pola (z `default` albo pusta dla typu). */
export function fieldDefault(def: FieldDef): unknown {
  switch (def.type) {
    case 'text':
    case 'textarea':
    case 'href':
    case 'color':
      return def.default ?? '';
    case 'select':
      return def.default ?? def.options[0]?.value ?? '';
    case 'toggle':
      return def.default ?? false;
    case 'image':
      return { url: '', alt: '', ...(def.default || {}) };
    case 'link':
      return { label: '', href: '', ...(def.default || {}) };
    case 'list':
      return (def.default || []).map((item, index) => sanitizeItem(def, item, `${index + 1}`));
  }
}

export function itemDefaults(def: ListFieldDef): Record<string, unknown> {
  return Object.fromEntries(Object.entries(def.fields).map(([key, f]) => [key, fieldDefault(f)]));
}

function sanitizeItem(def: ListFieldDef, raw: unknown, fallbackId: string): Record<string, unknown> {
  const source = isObject(raw) ? raw : {};
  const id = typeof source.id === 'string' && ITEM_ID.test(source.id) ? source.id : `i${fallbackId}`;
  const out: Record<string, unknown> = { id };
  for (const [key, f] of Object.entries(def.fields)) out[key] = sanitizeValue(f, source[key]);
  return out;
}

/** Wartość pola sprowadzona do jego typu. Zła albo brakująca — domyślna. */
export function sanitizeValue(def: FieldDef, raw: unknown): unknown {
  if (raw === undefined || raw === null) return fieldDefault(def);
  switch (def.type) {
    case 'text':
    case 'textarea':
      return typeof raw === 'string' ? raw.slice(0, def.type === 'text' ? MAX_TEXT : MAX_TEXTAREA) : fieldDefault(def);
    case 'href':
      return safeHref(raw);
    case 'color':
      return safeColor(raw);
    case 'toggle':
      return typeof raw === 'boolean' ? raw : fieldDefault(def);
    case 'select':
      return typeof raw === 'string' && def.options.some((o) => o.value === raw) ? raw : fieldDefault(def);
    case 'image': {
      if (!isObject(raw)) return fieldDefault(def);
      return { url: safeImageUrl(raw.url), alt: typeof raw.alt === 'string' ? raw.alt.slice(0, 300) : '' };
    }
    case 'link': {
      if (!isObject(raw)) return fieldDefault(def);
      const out: LinkValue = { label: typeof raw.label === 'string' ? raw.label.slice(0, 200) : '', href: safeHref(raw.href) };
      const bg = safeColor(raw.bg);
      const fg = safeColor(raw.fg);
      if (bg) out.bg = bg;
      if (fg) out.fg = fg;
      return out;
    }
    case 'list': {
      if (!Array.isArray(raw)) return fieldDefault(def);
      const max = Math.min(def.max ?? MAX_LIST, MAX_LIST);
      const seen = new Set<string>();
      const items = raw.slice(0, max).map((item, index) => {
        const clean = sanitizeItem(def, item, `${index + 1}`);
        let id = String(clean.id);
        while (seen.has(id)) id = `${id}x`;
        seen.add(id);
        return { ...clean, id };
      });
      return items;
    }
  }
}

/** Wszystkie pola mapy: wartości z `raw` sprowadzone do typów, brakujące — domyślne. */
export function sanitizeValues(fields: FieldMap, raw: unknown): Record<string, unknown> {
  const source = isObject(raw) ? raw : {};
  return Object.fromEntries(Object.entries(fields).map(([key, def]) => [key, sanitizeValue(def, source[key])]));
}

export function defaultValues(fields: FieldMap): Record<string, unknown> {
  return Object.fromEntries(Object.entries(fields).map(([key, def]) => [key, fieldDefault(def)]));
}

/** Opis pól dla SMTailor. */
export function fieldsJson(fields: FieldMap): FieldJson[] {
  return Object.entries(fields).map(([key, def]) => fieldJson(key, def));
}

function fieldJson(key: string, def: FieldDef): FieldJson {
  const out: FieldJson = { key, type: def.type, label: def.label };
  if (def.help) out.help = def.help;
  if (def.group) out.group = def.group;
  if ((def.type === 'text' || def.type === 'textarea' || def.type === 'href') && def.placeholder) out.placeholder = def.placeholder;
  if ((def.type === 'text' || def.type === 'textarea') && def.maxChars) out.maxChars = def.maxChars;
  if (def.type === 'link' && def.plain) out.plain = true;
  if (def.type === 'select') out.options = def.options;
  if (def.type === 'list') {
    out.itemLabel = def.itemLabel;
    out.titleKey = def.titleKey;
    if (def.min !== undefined) out.min = def.min;
    if (def.max !== undefined) out.max = def.max;
    out.fields = Object.entries(def.fields).map(([k, f]) => fieldJson(k, f));
    out.itemDefaults = itemDefaults(def);
  }
  return out;
}

/** Problemy w opisie pól (do komunikatu przy defineSite). */
export function checkFields(where: string, fields: FieldMap, problems: string[], nested = false) {
  if (!isObject(fields)) {
    problems.push(`${where}: fields ma być obiektem { klucz: field.text(…) }`);
    return;
  }
  for (const [key, def] of Object.entries(fields)) {
    const at = `${where}.${key}`;
    if (!FIELD_KEY.test(key)) problems.push(`${at}: klucz pola ma zaczynać się od litery i składać z liter, cyfr i _`);
    if (!def || typeof def !== 'object' || typeof (def as FieldDef).type !== 'string') {
      problems.push(`${at}: użyj field.text(…), field.image(…) itd.`);
      continue;
    }
    if (!def.label) problems.push(`${at}: pole potrzebuje etykiety`);
    if (def.type === 'select') {
      if (!def.options?.length) problems.push(`${at}: lista wyboru potrzebuje opcji`);
      if (def.default !== undefined && !def.options.some((o) => o.value === def.default)) problems.push(`${at}: wartości domyślnej „${def.default}” nie ma wśród opcji`);
    }
    if (def.type === 'list') {
      if (nested) problems.push(`${at}: lista nie może być w liście`);
      else {
        if (!def.itemLabel) problems.push(`${at}: lista potrzebuje itemLabel`);
        checkFields(at, def.fields, problems, true);
        if (def.titleKey && !def.fields?.[def.titleKey]) problems.push(`${at}: titleKey „${def.titleKey}” nie jest polem pozycji`);
      }
    } else if (!['text', 'textarea', 'image', 'link', 'href', 'toggle', 'color', 'select'].includes(def.type)) {
      problems.push(`${at}: nieznany typ pola „${(def as { type: string }).type}”`);
    }
  }
}
