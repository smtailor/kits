import type { PanelLink } from './resource';
/**
 * Błąd, który trafia do panelu jako czytelny komunikat.
 * `fields` wiąże komunikaty z konkretnymi polami formularza.
 */
/**
 * Gdzie naprawić przyczynę błędu. SMTailor pokazuje to jako przycisk przy komunikacie (także przy
 * zadaniu w tle, które się nie udało):
 * - `{ target: 'shop' }` — połączenie aplikacji ze sklepem SMTailor (panel admina SMTailor),
 * - `{ target: 'env' }` — „Zmienne i klucze” aplikacji (np. brak klucza API),
 * - `{ link: { resource: 'ustawienia' … } }` — widok panelu tej aplikacji (lista z filtrami albo rekord).
 * `label` zmienia napis na przycisku.
 */
export type ErrorFix = ({ target: 'shop' | 'env' } | { link: PanelLink }) & { label?: string };

export class KitError extends Error {
  readonly status: number;
  readonly code: string;
  readonly fields?: Record<string, string>;
  readonly fix?: ErrorFix;

  constructor(status: number, code: string, message: string, fields?: Record<string, string>, fix?: ErrorFix) {
    super(message);
    this.name = 'KitError';
    this.status = status;
    this.code = code;
    if (fields && Object.keys(fields).length) this.fields = fields;
    if (fix) this.fix = fix;
  }

  toJSON() {
    return { code: this.code, message: this.message, ...(this.fields ? { fields: this.fields } : {}), ...(this.fix ? { fix: this.fix } : {}) };
  }
}

export interface UserErrorOptions {
  /** Komunikaty przy polach formularza. */
  fields?: Record<string, string>;
  /** Gdzie naprawić przyczynę (przycisk przy komunikacie w SMTailor). */
  fix?: ErrorFix;
}

/**
 * Błąd do rzucenia z hooków i akcji: panel pokaże `message` (i komunikaty przy polach).
 * Drugi argument to komunikaty przy polach (`{ email: '…' }`) albo `{ fields, fix }`, np.
 * `kit.userError('Brak klucza eBay.', { fix: { target: 'env' } })`.
 */
export function userError(message: string, extra?: Record<string, string> | UserErrorOptions): KitError {
  // Komunikaty przy polach to same teksty; obiekt w wartości oznacza { fields, fix }.
  const options: UserErrorOptions = extra && Object.values(extra).some((value) => typeof value !== 'string') ? (extra as UserErrorOptions) : { fields: extra as Record<string, string> | undefined };
  return new KitError(400, 'USER_ERROR', message, options.fields, options.fix);
}

export function validationError(fields: Record<string, string>, message = 'Popraw zaznaczone pola.'): KitError {
  return new KitError(400, 'VALIDATION', message, fields);
}

export const notFound = (message = 'Nie znaleziono.') => new KitError(404, 'NOT_FOUND', message);
export const forbidden = (message = 'Brak uprawnień do tej operacji.') => new KitError(403, 'FORBIDDEN', message);
export const unauthenticated = (message = 'Zaloguj się ponownie.') => new KitError(401, 'UNAUTHENTICATED', message);
export const conflict = (message: string, fields?: Record<string, string>) => new KitError(409, 'CONFLICT', message, fields);

/** Błędy w opisie zasobów, ustawień lub zmiennych, wykryte przy starcie aplikacji. */
export class DefinitionError extends Error {
  readonly problems: string[];

  constructor(problems: string[], title = 'Opis panelu SMTailor zawiera błędy') {
    super(`${title}:\n${problems.map((p) => `  ✖ ${p}`).join('\n')}`);
    this.name = 'DefinitionError';
    this.problems = problems;
  }
}
