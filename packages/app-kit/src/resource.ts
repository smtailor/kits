import type { Model } from 'mongoose';
import { FIELD_TYPES, LIST_ITEM_TYPES, normalizeField, type FieldDef, type NormalizedField } from './fields';
import type { AccessRule, Ctx, Level } from './types';
import { humanize, suggestion } from './util';

export type Where = Record<string, unknown> | ((ctx: Ctx) => Record<string, unknown>);

export interface NamedFilterDef {
  label: string;
  where: Where;
}

export interface ActionResult {
  message?: string;
  /** Wartość pokazywana raz, z przyciskiem „Kopiuj” (np. hasło tymczasowe). Nie trafia do dziennika. */
  secret?: { label: string; value: string };
}

export interface ActionDef<R = any> {
  label: string;
  description?: string;
  /** Mini-formularz przed wykonaniem. */
  input?: Record<string, FieldDef>;
  /** Pytanie „Na pewno?”; `true` = pytanie domyślne. */
  confirm?: string | boolean;
  /** Akcja na wielu zaznaczonych rekordach (wykonywana po kolei dla każdego). */
  bulk?: boolean;
  /** Akcja bez rekordu (przycisk nad listą), np. „Zaproś użytkownika”. */
  global?: boolean;
  /** Akcja niszcząca: czerwony przycisk. */
  danger?: boolean;
  /** Akcja dostępna także dla rekordów w koszu. */
  inTrash?: boolean;
  /**
   * Długa akcja: panel dostaje od razu numer zadania i pokazuje pasek postępu.
   * `run` dostaje `ctx.job` (`progress`, `cancelled`). Wynik i błąd trafiają do zadania i dziennika.
   */
  background?: boolean;
  /** Minimalny poziom; domyślnie `edit`. */
  level?: AccessRule<R>;
  visible?: (record: any, ctx: Ctx) => boolean;
  run: (record: R, input: Record<string, any>, ctx: Ctx) => unknown;
}

/** Dane wykresu: punkty w czasie, kilka serii. */
export interface ChartData {
  series: { key: string; label: string }[];
  points: { at: string | Date; values: Record<string, number | null | undefined> }[];
}

/**
 * Link do panelu: lista zasobu z filtrami (nazwy filtrów zasobu, np. `{ currentPartId: id }`)
 * albo jeden rekord (`id`).
 */
export type PanelLink = { resource: string; filter?: Record<string, string> } | { resource: string; id: string };

/**
 * Dane tabeli: kolumny i wiersze. Wiersz z `$link` jest klikalny, np.
 * `{ label: 'Ryzen 5 5600', $link: { resource: 'oferty', filter: { currentPartId: id, variantKey: '5600' } } }`.
 */
export interface TableData {
  columns: { key: string; label: string; format?: 'number' | 'currency' | 'percent' | 'text' | 'date' | 'datetime'; unit?: string }[];
  rows: (Record<string, unknown> & { $link?: PanelLink | null })[];
}

/** Zakładka na stronie rekordu. */
export type ViewDef<R = any> =
  | {
      type: 'related';
      label: string;
      /** Zasób z rekordami powiązanymi (np. oferty części). */
      resource: string;
      /** Pole `ref` w tamtym zasobie, które wskazuje na ten rekord. */
      field: string;
      columns?: string[];
      sort?: string;
      pageSize?: number;
    }
  | {
      type: 'chart';
      label: string;
      description?: string;
      /** Jak pokazywać liczby; `currency` = złote. */
      format?: 'number' | 'currency' | 'percent';
      unit?: string;
      data: (record: R, ctx: Ctx) => ChartData | Promise<ChartData>;
    }
  | {
      type: 'table';
      label: string;
      description?: string;
      data: (record: R, ctx: Ctx) => TableData | Promise<TableData>;
    };

/** Podpowiedzi formularza: tekst pod polem o danej ścieżce. */
export type FormHints = Record<string, string | null | undefined> | null | undefined | void;

export interface ResourceHooks<R = any> {
  /** Przed zapisem (edycja i dodawanie). Można zmienić `changes` albo rzucić `userError`. */
  beforeSave?: (changes: Record<string, unknown>, ctx: Ctx, record: R | null) => void | Promise<void>;
  afterSave?: (record: R, ctx: Ctx, info: { created: boolean; changes: Record<string, unknown> }) => void | Promise<void>;
  beforeDelete?: (record: R, ctx: Ctx) => void | Promise<void>;
  afterDelete?: (record: R, ctx: Ctx) => void | Promise<void>;
}

export interface ResourceDef<R = any> {
  model: Model<any>;
  label?: string | { one: string; many: string };
  description?: string;
  /** Nazwa jednego rekordu: w nagłówku, dzienniku i odnośnikach. */
  title?: (record: any) => string;
  /** Ścieżka daty usunięcia: rekordy trafiają do kosza zamiast być kasowane. */
  softDelete?: string;
  fields: Record<string, FieldDef>;
  list?: { columns?: string[]; sort?: string; pageSize?: number };
  search?: string[];
  filters?: Record<string, true | NamedFilterDef>;
  /** Warunek zawsze dokładany do zapytań (np. tylko rekordy danego typu). */
  scope?: Where;
  access?: { read?: AccessRule<R>; create?: AccessRule<R>; update?: AccessRule<R>; delete?: AccessRule<R> };
  /** Wartości startowe nowego rekordu. */
  defaults?: Record<string, unknown> | ((ctx: Ctx) => Record<string, unknown>);
  hooks?: ResourceHooks<R>;
  /**
   * Podpowiedzi na żywo w formularzu: krótki tekst pod polem, liczony z tego, co jest teraz wpisane
   * (np. cena wybranej części, suma zamówienia). `values` to szkic formularza — jeszcze nie zapisany i nie
   * sprawdzony jak przy zapisie; `record` to zapisany rekord albo `null` przy dodawaniu.
   * Zwraca `{ [pole]: 'tekst' }`; pola bez podpowiedzi pomija. Błąd funkcji nie psuje formularza.
   */
  hints?: (values: Record<string, unknown>, ctx: Ctx, record: R | null) => FormHints | Promise<FormHints>;
  actions?: Record<string, ActionDef<R>>;
  /** Zakładki na stronie rekordu: powiązane rekordy, wykres, tabela. */
  views?: Record<string, ViewDef<R>>;
  menu?: { group?: string; order?: number; hidden?: boolean };
}

export interface NormalizedView {
  name: string;
  def: ViewDef;
}

export interface NormalizedFilter {
  name: string;
  label: string;
  kind: 'field' | 'named';
  field?: NormalizedField;
  where?: Where;
}

export interface NormalizedAction extends Omit<ActionDef, 'input'> {
  name: string;
  input: NormalizedField[];
  builtin?: boolean;
}

export interface NormalizedResource {
  name: string;
  def: ResourceDef;
  model: Model<any>;
  label: { one: string; many: string };
  fields: Map<string, NormalizedField>;
  columns: string[];
  search: string[];
  filters: NormalizedFilter[];
  sort: string;
  pageSize: number;
  softDelete?: string;
  actions: Map<string, NormalizedAction>;
  views: Map<string, NormalizedView>;
  title: (record: any) => string;
  menu: { group?: string; order: number; hidden: boolean };
}

const RESOURCE_NAME = /^[a-z][a-z0-9-]*$/;
const ACTION_NAME = /^[a-zA-Z][a-zA-Z0-9-]*$/;

/** Normalizuje opis zasobu. Błędy składni zbiera do `problems` (sprawdzanie z modelem jest w check.ts). */
export function normalizeResource(name: string, def: ResourceDef, problems: string[]): NormalizedResource {
  const where = `${name}`;
  if (!RESOURCE_NAME.test(name)) problems.push(`${where}: nazwa zasobu ma składać się z małych liter, cyfr i myślników`);
  if (!def || typeof def !== 'object') {
    problems.push(`${where}: brak opisu zasobu`);
    def = { model: undefined as never, fields: {} };
  }
  if (!def.model || typeof (def.model as { find?: unknown }).find !== 'function') problems.push(`${where}: \`model\` ma być modelem Mongoose`);

  const fields = new Map<string, NormalizedField>();
  for (const [key, fieldDef] of Object.entries(def.fields || {})) {
    if (!fieldDef || !FIELD_TYPES.includes(fieldDef.type)) {
      problems.push(`${where}.fields.${key}: nieznany typ „${fieldDef?.type}” (dozwolone: ${FIELD_TYPES.join(', ')})`);
      continue;
    }
    if (key === '_id' || key === 'id') {
      problems.push(`${where}.fields.${key}: identyfikator jest dodawany automatycznie, nie opisuj go w fields`);
      continue;
    }
    if (fieldDef.type === 'select' && !fieldDef.options) problems.push(`${where}.fields.${key}: pole select wymaga \`options\``);
    if (fieldDef.type === 'ref' && !fieldDef.resource) problems.push(`${where}.fields.${key}: pole ref wymaga \`resource\` (nazwa zasobu)`);
    if (fieldDef.type === 'list') checkListField(`${where}.fields.${key}`, fieldDef, problems);
    try {
      fields.set(key, normalizeField(key, fieldDef));
    } catch (error) {
      problems.push(`${where}.fields.${key}: ${(error as Error).message}`);
    }
  }
  if (!fields.size) problems.push(`${where}: opisz co najmniej jedno pole w \`fields\``);
  const keys = [...fields.keys()];

  const known = (list: string[] | undefined, label: string) =>
    (list || []).filter((key) => {
      if (fields.has(key)) return true;
      problems.push(`${where}.${label}: pole „${key}” nie ma opisu w fields${suggestion(key, keys)}`);
      return false;
    });

  const columns = def.list?.columns ? known(def.list.columns, 'list.columns') : keys.filter((k) => !['textarea', 'json', 'list'].includes(fields.get(k)!.type)).slice(0, 5);
  const search = known(def.search, 'search');
  for (const key of search) {
    const type = fields.get(key)!.type;
    if (!['text', 'textarea', 'email', 'url', 'phone'].includes(type)) problems.push(`${where}.search: pole „${key}” (${type}) nie jest tekstowe`);
  }

  const filters: NormalizedFilter[] = [];
  for (const [filterName, filterDef] of Object.entries(def.filters || {})) {
    if (filterDef === true) {
      const field = fields.get(filterName);
      if (!field) {
        problems.push(`${where}.filters.${filterName}: pole „${filterName}” nie ma opisu w fields${suggestion(filterName, keys)}`);
        continue;
      }
      if (['json', 'textarea', 'list'].includes(field.type)) problems.push(`${where}.filters.${filterName}: po polu typu ${field.type} nie da się filtrować`);
      filters.push({ name: filterName, label: field.label, kind: 'field', field });
    } else if (filterDef && typeof filterDef === 'object' && 'where' in filterDef) {
      if (fields.has(filterName)) problems.push(`${where}.filters.${filterName}: filtr nazwany nie może mieć nazwy pola`);
      filters.push({ name: filterName, label: filterDef.label || humanize(filterName), kind: 'named', where: filterDef.where });
    } else {
      problems.push(`${where}.filters.${filterName}: podaj \`true\` (filtr po polu) albo { label, where }`);
    }
  }

  let sort = def.list?.sort || '-_id';
  const sortKey = sort.replace(/^-/, '');
  if (sortKey !== '_id' && !fields.has(sortKey)) {
    problems.push(`${where}.list.sort: pole „${sortKey}” nie ma opisu w fields${suggestion(sortKey, keys)}`);
    sort = '-_id';
  }

  const actions = new Map<string, NormalizedAction>();
  for (const [actionName, actionDef] of Object.entries(def.actions || {})) {
    if (!ACTION_NAME.test(actionName)) problems.push(`${where}.actions.${actionName}: nazwa akcji ma składać się z liter, cyfr i myślników`);
    if (actionName === 'restore' && def.softDelete) problems.push(`${where}.actions.restore: ta nazwa jest zajęta przez wbudowane przywracanie z kosza`);
    if (!actionDef || typeof actionDef.run !== 'function') {
      problems.push(`${where}.actions.${actionName}: akcja wymaga funkcji \`run\``);
      continue;
    }
    if (actionDef.bulk && actionDef.global) problems.push(`${where}.actions.${actionName}: akcja nie może być jednocześnie bulk i global`);
    const input: NormalizedField[] = [];
    for (const [key, inputDef] of Object.entries(actionDef.input || {})) {
      if (!inputDef || !FIELD_TYPES.includes(inputDef.type)) {
        problems.push(`${where}.actions.${actionName}.input.${key}: nieznany typ „${inputDef?.type}”`);
        continue;
      }
      if (inputDef.type === 'list') checkListField(`${where}.actions.${actionName}.input.${key}`, inputDef, problems);
      input.push(normalizeField(key, inputDef));
    }
    actions.set(actionName, { ...actionDef, name: actionName, input });
  }

  if (def.softDelete) {
    actions.set('restore', {
      name: 'restore',
      label: 'Przywróć z kosza',
      input: [],
      inTrash: true,
      builtin: true,
      level: def.access?.delete ?? 'edit',
      visible: (record: any) => Boolean(getDeleted(record, def.softDelete!)),
      run: async () => undefined,
    });
  }

  if (def.hints !== undefined && typeof def.hints !== 'function') problems.push(`${where}.hints: podaj funkcję (values, ctx, record) => ({ pole: 'tekst' })`);

  const views = new Map<string, NormalizedView>();
  for (const [viewName, viewDef] of Object.entries(def.views || {})) {
    const at = `${where}.views.${viewName}`;
    if (!ACTION_NAME.test(viewName)) problems.push(`${at}: nazwa zakładki ma składać się z liter, cyfr i myślników`);
    if (!viewDef || !['related', 'chart', 'table'].includes((viewDef as ViewDef).type)) {
      problems.push(`${at}: podaj type: 'related', 'chart' albo 'table'`);
      continue;
    }
    if (!viewDef.label) problems.push(`${at}: zakładka wymaga \`label\``);
    if (viewDef.type === 'related') {
      if (!viewDef.resource || !viewDef.field) problems.push(`${at}: zakładka related wymaga \`resource\` i \`field\` (pole ref w tamtym zasobie)`);
    } else if (typeof viewDef.data !== 'function') {
      problems.push(`${at}: zakładka ${viewDef.type} wymaga funkcji \`data\``);
    }
    views.set(viewName, { name: viewName, def: viewDef });
  }

  const label = typeof def.label === 'string' ? { one: def.label, many: def.label } : def.label ?? { one: humanize(name), many: humanize(name) };
  const firstText = keys.find((k) => ['text', 'email'].includes(fields.get(k)!.type));
  const title = def.title ?? ((record: any) => {
    const value = firstText ? getDeleted(record, firstText) : undefined;
    return value ? String(value) : `${label.one} ${String(record?._id ?? '').slice(-6)}`;
  });

  return {
    name,
    def,
    model: def.model,
    label,
    fields,
    columns,
    search,
    filters,
    sort,
    pageSize: Math.min(100, Math.max(1, def.list?.pageSize ?? 25)),
    ...(def.softDelete ? { softDelete: def.softDelete } : {}),
    actions,
    views,
    title,
    menu: { group: def.menu?.group, order: def.menu?.order ?? 100, hidden: Boolean(def.menu?.hidden) },
  };
}

/** Pole `list`: wiersz z dozwolonych typów, klucz i tytuł wiersza wśród jego pól. */
function checkListField(where: string, def: FieldDef, problems: string[]) {
  const sub = Object.entries(def.fields || {});
  if (!sub.length) problems.push(`${where}: pole list wymaga \`fields\` (pola jednego wiersza)`);
  for (const [key, subDef] of sub) {
    if (!subDef || !LIST_ITEM_TYPES.includes(subDef.type)) {
      problems.push(`${where}.fields.${key}: w wierszu listy dozwolone są typy: ${LIST_ITEM_TYPES.join(', ')}`);
    }
    if (subDef?.type === 'select' && !subDef.options) problems.push(`${where}.fields.${key}: pole select wymaga \`options\``);
  }
  const names = sub.map(([key]) => key);
  for (const option of ['itemKey', 'itemLabel'] as const) {
    const value = def[option];
    if (value && !names.includes(value)) problems.push(`${where}.${option}: pola „${value}” nie ma w fields wiersza${suggestion(value, names)}`);
  }
}

function getDeleted(record: any, path: string): unknown {
  return path.split('.').reduce((acc, part) => (acc == null ? acc : acc[part]), record);
}

export const DEFAULT_LEVELS: Record<'read' | 'create' | 'update' | 'delete', Level> = {
  read: 'view',
  create: 'edit',
  update: 'edit',
  delete: 'edit',
};
