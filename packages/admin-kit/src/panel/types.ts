export type Level = 'view' | 'edit' | 'owner';

export interface Actor {
  id: string;
  name: string;
  email?: string;
  level: Level;
  via: 'local' | 'smtailor' | 'system';
  mustChangePassword?: boolean;
}

export interface Option {
  value: string;
  label: string;
}

export type FieldType = 'text' | 'textarea' | 'email' | 'url' | 'phone' | 'number' | 'date' | 'datetime' | 'select' | 'toggle' | 'ref' | 'json' | 'tags' | 'image' | 'list';

export interface Field {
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
  integer?: boolean;
  unit?: string;
  minLength?: number;
  maxLength?: number;
  pattern?: { source: string; flags: string };
  patternMessage?: string;
  options?: Option[];
  resource?: string;
  /** `list`: pola jednego wiersza. */
  fields?: Field[];
  itemKey?: string;
  itemLabel?: string;
  maxItems?: number;
  /** Wartość startowa: w nowym wierszu listy i w formularzu akcji. */
  default?: unknown;
  /** Pole widać tylko przy tych wartościach innych pól (np. `{ type: ['CPU'] }`). */
  visibleIf?: Record<string, unknown[]>;
}

export interface ActionMeta {
  name: string;
  label: string;
  description?: string;
  input: Field[];
  confirm: string | null;
  bulk: boolean;
  global: boolean;
  danger: boolean;
  /** Długa akcja: wynik przychodzi jako zadanie z postępem. */
  background?: boolean;
}

export type ViewMeta =
  | { name: string; type: 'related'; label: string; resource: string; field: string; columns?: string[]; sort?: string; pageSize: number }
  | { name: string; type: 'chart'; label: string; description?: string; format: 'number' | 'currency' | 'percent'; unit?: string }
  | { name: string; type: 'table'; label: string; description?: string };

export interface ChartData {
  type: 'chart';
  series: { key: string; label: string }[];
  points: { at: string; values: Record<string, number | null> }[];
}

/** Link do listy zasobu z filtrami albo do jednego rekordu. */
export type PanelLink = { resource: string; filter?: Record<string, string>; id?: string };

export interface TableData {
  type: 'table';
  columns: { key: string; label: string; format?: 'number' | 'currency' | 'percent' | 'text' | 'date' | 'datetime'; unit?: string }[];
  rows: (Record<string, unknown> & { $link?: PanelLink })[];
}

export type JobStatus = 'running' | 'done' | 'failed' | 'cancelled' | 'interrupted';

export interface Job {
  id: string;
  resource: string;
  action: string;
  label: string;
  recordId: string | null;
  recordTitle: string | null;
  count: number | null;
  status: JobStatus;
  done: number;
  total: number | null;
  message: string;
  cancelRequested: boolean;
  actor: { id: string; name: string };
  startedAt: string;
  finishedAt: string | null;
}

export interface FilterMeta {
  name: string;
  label: string;
  kind: 'field' | 'named';
  type?: FieldType;
  options?: Option[];
  resource?: string;
}

export interface ResourceMeta {
  name: string;
  label: { one: string; many: string };
  description?: string;
  fields: Field[];
  columns: string[];
  search: boolean;
  filters: FilterMeta[];
  sort?: string;
  pageSize: number;
  trash: boolean;
  actions: ActionMeta[];
  /** Zakładki na stronie rekordu (starsze app-kit ich nie podają). */
  views?: ViewMeta[];
  /** Zasób liczy podpowiedzi na żywo do formularza (`POST …/_hints`). */
  hints?: boolean;
  can: { create: boolean; update: boolean; delete: boolean };
  menu: { group?: string; order: number; hidden: boolean };
}

export interface Manifest {
  contract: string;
  kit: { name: string; version: string };
  app: { name: string };
  project: string | null;
  auth: { accounts: boolean; smtailor: boolean };
  actor: Actor;
  resources: ResourceMeta[];
  settings: { group: string; label: string; canEdit: boolean }[];
  metrics: { id: string; label: string }[];
}

export interface Capabilities {
  contract: string;
  app: { name: string };
  auth: { accounts: boolean; smtailor: boolean };
}

export type Refs = Record<string, Record<string, string>>;

export interface RecordItem {
  id: string;
  title: string;
  values: Record<string, unknown>;
  deleted: boolean;
}

export interface ListResponse {
  items: RecordItem[];
  total: number;
  page: number;
  pageSize: number;
  view: 'active' | 'trash';
  refs: Refs;
}

export interface Detail {
  item: RecordItem;
  refs: Refs;
  actions: string[];
  can: { update: boolean; delete: boolean };
}

export interface ActionOutput {
  message?: string;
  secret?: { label: string; value: string };
  item?: Detail | null;
  done?: number;
  failed?: { id: string; message: string }[];
  /** Akcja w tle: zadanie do śledzenia. */
  job?: Job;
}

export interface Metric {
  id: string;
  label: string;
  description?: string;
  format: 'number' | 'percent' | 'currency';
  unit?: string;
  link?: { resource: string; filter?: Record<string, string> };
  attention: boolean;
  value: number | null;
  hint?: string;
  error?: string;
}

export interface SettingsGroup {
  group: string;
  label: string;
  description?: string;
  fields: Field[];
  values: Record<string, unknown>;
  canEdit: boolean;
}

export interface AuditEntry {
  id: string;
  at: string;
  actor: { id: string; name: string; email?: string; via: string };
  resource?: string;
  recordId?: string;
  recordTitle?: string;
  op: string;
  changes: { field: string; label: string; before: unknown; after: unknown }[];
  message?: string;
}

export interface Page<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}

export interface PanelConfig {
  api: string;
  base: string;
  title: string;
  /**
   * Panel osadzony w ramce, np. w SMTailor: adres API i token podaje strona nadrzędna
   * przez `postMessage`, a panel nie ma ekranu logowania.
   */
  embedded?: boolean;
  /** Adres strony nadrzędnej, od której panel przyjmuje wiadomości. Domyślnie ta sama domena. */
  parentOrigin?: string;
}
