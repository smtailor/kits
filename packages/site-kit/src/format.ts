import { safeColor } from './fields.js';

/** Wstawia wartości w miejsca `{nazwa}`: `fill('Dzień dobry, {name}', { name: 'Anna' })`. Brak wartości — pusto. */
export function fill(template: unknown, vars: Record<string, unknown> = {}): string {
  return String(template ?? '').replace(/\{([a-zA-Z][a-zA-Z0-9_]*)\}/g, (_, key: string) => {
    const value = vars[key];
    return value === undefined || value === null ? '' : String(value);
  });
}

/** Akapity tekstu rozdzielone pustą linią. */
export function paragraphs(text: unknown): string[] {
  return String(text ?? '')
    .split(/\n\s*\n/)
    .map((part) => part.trim())
    .filter(Boolean);
}

/** Niepuste linie tekstu (np. lista punktów wpisana linia po linii). */
export function lines(text: unknown): string[] {
  return String(text ?? '')
    .split('\n')
    .map((part) => part.trim())
    .filter(Boolean);
}

/**
 * Własne kolory przycisku ustawione w SMTailor („Kolory przycisku” przy polu `link`) jako styl elementu:
 * `<a href={link.href} className="button" style={buttonStyle(link)}>{link.label}</a>`.
 * Bez własnych kolorów zwraca `undefined` — przycisk zostaje przy wyglądzie strony.
 */
export function buttonStyle(link: { bg?: unknown; fg?: unknown } | null | undefined): { backgroundColor?: string; borderColor?: string; color?: string } | undefined {
  const bg = safeColor(link?.bg);
  const fg = safeColor(link?.fg);
  if (!bg && !fg) return undefined;
  return { ...(bg ? { backgroundColor: bg, borderColor: bg } : {}), ...(fg ? { color: fg } : {}) };
}
