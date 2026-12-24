import type { Field, Level, Refs } from './types';

const dateFormat = new Intl.DateTimeFormat('pl-PL', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const dateTimeFormat = new Intl.DateTimeFormat('pl-PL', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const numberFormat = new Intl.NumberFormat('pl-PL', { maximumFractionDigits: 2 });

export const LEVEL_LABELS: Record<Level, string> = { view: 'Podgląd', edit: 'Edycja', owner: 'Właściciel' };

export function levelAtLeast(level: Level, needed: Level): boolean {
  const order: Level[] = ['view', 'edit', 'owner'];
  return order.indexOf(level) >= order.indexOf(needed);
}

export function formatDate(value: string): string {
  const date = new Date(/^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T00:00:00Z` : value);
  return Number.isNaN(date.getTime()) ? value : dateFormat.format(date);
}

export function formatDateTime(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : dateTimeFormat.format(date);
}

export function formatNumber(value: number, unit?: string): string {
  return unit ? `${numberFormat.format(value)} ${unit}` : numberFormat.format(value);
}

export function isEmptyValue(value: unknown): boolean {
  return value === null || value === undefined || value === '' || (Array.isArray(value) && value.length === 0);
}

/** Tekst wartości pola (do tabeli, dziennika i szczegółów). */
export function displayText(field: Field | undefined, value: unknown, refs?: Refs): string {
  if (isEmptyValue(value)) return '';
  if (!field) return typeof value === 'object' ? JSON.stringify(value) : String(value);
  switch (field.type) {
    case 'toggle':
      return value ? 'Tak' : 'Nie';
    case 'date':
      return formatDate(String(value));
    case 'datetime':
      return formatDateTime(String(value));
    case 'number':
      return typeof value === 'number' ? formatNumber(value, field.unit) : String(value);
    case 'select':
      return field.options?.find((o) => o.value === String(value))?.label ?? String(value);
    case 'ref':
      return (field.resource && refs?.[field.resource]?.[String(value)]) || String(value);
    case 'json':
      return JSON.stringify(value);
    case 'tags':
      return Array.isArray(value) ? value.join(', ') : String(value);
    case 'list': {
      const count = Array.isArray(value) ? value.length : 0;
      return `${count} ${plural(count, 'pozycja', 'pozycje', 'pozycji')}`;
    }
    default:
      return String(value);
  }
}

const currencyFormat = new Intl.NumberFormat('pl-PL', { style: 'currency', currency: 'PLN', maximumFractionDigits: 2 });
const currencyWhole = new Intl.NumberFormat('pl-PL', { style: 'currency', currency: 'PLN', maximumFractionDigits: 0 });

/** Liczba na wykresie i w tabeli zakładki: złote, procenty albo zwykła liczba. Na osi kwoty bez groszy, gdy są całe. */
export function formatMeasure(value: number | null | undefined, format?: string, unit?: string, options: { axis?: boolean } = {}): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  if (format === 'currency') return (options.axis && Number.isInteger(value) ? currencyWhole : currencyFormat).format(value);
  if (format === 'percent') return `${numberFormat.format(value)}%`;
  return formatNumber(value, unit);
}

export function plural(count: number, one: string, few: string, many: string): string {
  if (count === 1) return one;
  const mod10 = count % 10;
  const mod100 = count % 100;
  return mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14) ? few : many;
}

export function relativeTime(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  const minutes = Math.round(diff / 60000);
  if (minutes < 1) return 'przed chwilą';
  if (minutes < 60) return `${minutes} min temu`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} godz. temu`;
  return formatDateTime(iso);
}

/** Adres w panelu dla linku z opisu (liczba na kokpicie, wiersz tabeli). */
export function linkPath(link: { resource: string; filter?: Record<string, string>; id?: string }): string {
  const base = `/r/${encodeURIComponent(link.resource)}`;
  if (link.id) return `${base}/${encodeURIComponent(link.id)}`;
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(link.filter ?? {})) params.set(`filter[${key}]`, value);
  const query = params.toString();
  return `${base}${query ? `?${query}` : ''}`;
}
