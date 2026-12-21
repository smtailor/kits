/**
 * Błąd, który trafia do panelu jako czytelny komunikat.
 * `fields` wiąże komunikaty z konkretnymi polami formularza.
 */
export class KitError extends Error {
  readonly status: number;
  readonly code: string;
  readonly fields?: Record<string, string>;

  constructor(status: number, code: string, message: string, fields?: Record<string, string>) {
    super(message);
    this.name = 'KitError';
    this.status = status;
    this.code = code;
    if (fields && Object.keys(fields).length) this.fields = fields;
  }

  toJSON() {
    return { code: this.code, message: this.message, ...(this.fields ? { fields: this.fields } : {}) };
  }
}

/** Błąd do rzucenia z hooków i akcji: panel pokaże `message` (i komunikaty przy polach). */
export function userError(message: string, fields?: Record<string, string>): KitError {
  return new KitError(400, 'USER_ERROR', message, fields);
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
