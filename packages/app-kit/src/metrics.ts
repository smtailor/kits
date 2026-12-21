import { allowed, type AccessRule, type Ctx, type Logger } from './types';

export interface MetricDef {
  label: string;
  description?: string;
  /** Liczba albo `{ value, hint }`. Funkcja dostaje kontekst (np. ustawienia). */
  value: (ctx: Ctx) => number | { value: number; hint?: string } | Promise<number | { value: number; hint?: string }>;
  format?: 'number' | 'percent' | 'currency';
  unit?: string;
  /** Ile sekund trzymać wynik w pamięci; domyślnie 60. */
  ttl?: number;
  access?: AccessRule;
  /** Kliknięcie kafelka otwiera listę z filtrem. */
  link?: { resource: string; filter?: Record<string, string> };
  /** Kafelek „wymaga uwagi”, gdy liczba jest większa od zera. */
  attention?: boolean;
}

interface Cached {
  at: number;
  value: number;
  hint?: string;
}

const METRIC_NAME = /^[a-zA-Z][a-zA-Z0-9-]*$/;

export class Metrics {
  private readonly defs = new Map<string, MetricDef>();
  private readonly cache = new Map<string, Cached>();

  constructor(private readonly logger: Logger = console) {}

  define(id: string, def: MetricDef, problems: string[], resourceExists: (name: string) => boolean) {
    if (!METRIC_NAME.test(id)) problems.push(`metrics.${id}: nazwa ma składać się z liter, cyfr i myślników`);
    if (this.defs.has(id)) problems.push(`metrics.${id}: liczba jest zdefiniowana dwa razy`);
    if (typeof def?.value !== 'function') problems.push(`metrics.${id}: podaj funkcję \`value\``);
    if (def?.link && !resourceExists(def.link.resource)) problems.push(`metrics.${id}.link: nie ma zasobu „${def.link.resource}”`);
    this.defs.set(id, def);
  }

  async list(ctx: Ctx) {
    const visible = [...this.defs.entries()].filter(([, def]) => allowed(def.access, 'view', ctx));
    return Promise.all(
      visible.map(async ([id, def]) => {
        const base = {
          id,
          label: def.label,
          ...(def.description ? { description: def.description } : {}),
          format: def.format ?? 'number',
          ...(def.unit ? { unit: def.unit } : {}),
          ...(def.link ? { link: def.link } : {}),
          attention: Boolean(def.attention),
        };
        try {
          const cached = this.cache.get(id);
          const ttl = (def.ttl ?? 60) * 1000;
          if (cached && Date.now() - cached.at < ttl) return { ...base, value: cached.value, ...(cached.hint ? { hint: cached.hint } : {}) };
          const raw = await def.value(ctx);
          const value = typeof raw === 'number' ? raw : Number(raw?.value);
          const hint = typeof raw === 'object' && raw ? raw.hint : undefined;
          if (!Number.isFinite(value)) throw new Error('wynik nie jest liczbą');
          this.cache.set(id, { at: Date.now(), value, ...(hint ? { hint } : {}) });
          return { ...base, value, ...(hint ? { hint } : {}) };
        } catch (error) {
          this.logger.error(`[smtailor] liczba „${id}” nie policzyła się: ${error instanceof Error ? error.stack || error.message : String(error)}`);
          return { ...base, value: null, error: 'Nie udało się policzyć.' };
        }
      }),
    );
  }

  manifest(ctx: Ctx) {
    return [...this.defs.entries()].filter(([, def]) => allowed(def.access, 'view', ctx)).map(([id, def]) => ({ id, label: def.label }));
  }
}
