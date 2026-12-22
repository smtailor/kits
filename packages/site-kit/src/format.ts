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
