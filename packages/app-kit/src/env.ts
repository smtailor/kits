import { inspect } from 'node:util';
import { randomBytes } from 'node:crypto';

/**
 * Zmienne środowiskowe projektu.
 *
 * Projekt opisuje w jednym pliku, czego potrzebuje (nazwy, typy, opisy — nigdy wartości),
 * a `defineEnv` przy starcie sprawdza `process.env` i zwraca obiekt z gotowymi wartościami.
 * Brakujące lub błędne zmienne zatrzymują start z listą nazw (bez wartości).
 */

/** Kto dostarcza wartość: SMTailor (ustawia sam), klient (formularz w SMTailor) albo programista. */
export type EnvSource = 'smtailor' | 'client' | 'developer';
export type EnvironmentName = 'development' | 'staging' | 'production' | 'test';

interface BaseSpec<T> {
  /** Krótka nazwa do formularza w SMTailor. */
  label?: string;
  /** Podpowiedź, skąd wziąć wartość. */
  help?: string;
  from?: EnvSource;
  /** Brak wartości nie zatrzymuje startu; wynik to `undefined` (albo `default`). */
  optional?: boolean;
  default?: T;
  /** Wartości domyślne zależne od środowiska (SMTAILOR_ENV, a bez niego NODE_ENV). */
  byEnvironment?: Partial<Record<EnvironmentName, T>>;
}

export interface EnvVarSpec<T = unknown> extends BaseSpec<T> {
  readonly kind: 'secret' | 'text' | 'url' | 'number' | 'bool' | 'oneOf' | 'list';
  readonly secret: boolean;
  /** Przy tworzeniu projektu SMTailor wygeneruje losową wartość (np. klucz sesji). */
  readonly generate?: boolean;
  readonly values?: readonly string[];
  readonly parse: (raw: string) => T;
  /** Tylko do typowania. */
  readonly __type?: T;
}

type Opts<T> = BaseSpec<T>;

function spec<T>(kind: EnvVarSpec<T>['kind'], parse: (raw: string) => T, opts: Opts<T> & { secret?: boolean; generate?: boolean; values?: readonly string[] }): EnvVarSpec<T> {
  return Object.freeze({ ...opts, kind, secret: Boolean(opts.secret), parse });
}

/** Sekret: klucz API, hasło, adres bazy z hasłem. W logach zawsze `••••`. */
export function secret(opts: Opts<string> & { generate?: boolean; minLength?: number } = {}): EnvVarSpec<string> {
  const minLength = opts.minLength ?? 0;
  return spec('secret', (raw) => {
    if (raw.length < minLength) throw new Error(`ma mieć co najmniej ${minLength} znaków`);
    return raw;
  }, { ...opts, secret: true });
}

export function text(opts: Opts<string> = {}): EnvVarSpec<string> {
  return spec('text', (raw) => raw, opts);
}

export function url(opts: Opts<string> & { protocols?: string[] } = {}): EnvVarSpec<string> {
  const protocols = opts.protocols ?? ['http:', 'https:'];
  return spec('url', (raw) => {
    let parsed: URL;
    try {
      parsed = new URL(raw);
    } catch {
      throw new Error('to nie jest poprawny adres URL');
    }
    if (!protocols.includes(parsed.protocol)) throw new Error(`adres ma zaczynać się od ${protocols.map((p) => `${p}//`).join(' albo ')}`);
    return raw.replace(/\/+$/, '');
  }, opts);
}

export function number(opts: Opts<number> & { min?: number; max?: number; integer?: boolean } = {}): EnvVarSpec<number> {
  return spec('number', (raw) => {
    const value = Number(raw);
    if (raw.trim() === '' || !Number.isFinite(value)) throw new Error('to nie jest liczba');
    if (opts.integer && !Number.isInteger(value)) throw new Error('ma być liczbą całkowitą');
    if (opts.min !== undefined && value < opts.min) throw new Error(`ma być co najmniej ${opts.min}`);
    if (opts.max !== undefined && value > opts.max) throw new Error(`ma być co najwyżej ${opts.max}`);
    return value;
  }, opts);
}

export function bool(opts: Opts<boolean> = {}): EnvVarSpec<boolean> {
  return spec('bool', (raw) => {
    const v = raw.trim().toLowerCase();
    if (['1', 'true', 'yes', 'tak', 'on'].includes(v)) return true;
    if (['0', 'false', 'no', 'nie', 'off'].includes(v)) return false;
    throw new Error('ma być true albo false');
  }, opts);
}

export function oneOf<const V extends string>(values: readonly V[], opts: Opts<V> = {}): EnvVarSpec<V> {
  return spec('oneOf', (raw) => {
    if (!(values as readonly string[]).includes(raw)) throw new Error(`dozwolone wartości: ${values.join(', ')}`);
    return raw as V;
  }, { ...opts, values });
}

/** Lista rozdzielona przecinkami, np. `CORS_ORIGINS=https://a.pl,https://b.pl`. */
export function list(opts: Opts<string[]> & { separator?: string } = {}): EnvVarSpec<string[]> {
  const separator = opts.separator ?? ',';
  return spec('list', (raw) => raw.split(separator).map((s) => s.trim()).filter(Boolean), opts);
}

export type EnvSpecMap = Record<string, EnvVarSpec<any>>;

type ValueOf<S> = S extends EnvVarSpec<infer T>
  ? S extends { optional: true }
    ? S extends { default: T } ? T : T | undefined
    : T
  : never;

export type EnvValues<M extends EnvSpecMap> = { readonly [K in keyof M]: ValueOf<M[K]> };

export interface EnvVarDescription {
  name: string;
  kind: EnvVarSpec['kind'];
  secret: boolean;
  from: EnvSource;
  label?: string;
  help?: string;
  optional: boolean;
  generate: boolean;
  values?: readonly string[];
  /** Tylko dla zmiennych jawnych. */
  default?: unknown;
  byEnvironment?: Record<string, unknown>;
}

const MASK = '••••';
const describeSymbol = Symbol.for('smtailor.env.describe');

export class EnvError extends Error {
  readonly problems: { name: string; problem: string }[];

  constructor(problems: { name: string; problem: string }[], environment: string) {
    const missing = problems.filter((p) => p.problem === 'brak wartości').map((p) => p.name);
    const invalid = problems.filter((p) => p.problem !== 'brak wartości');
    const lines: string[] = [];
    if (missing.length) lines.push(`Brakuje: ${missing.join(', ')}`);
    for (const p of invalid) lines.push(`${p.name}: ${p.problem}`);
    super(`Zmienne środowiskowe (${environment}) wymagają poprawy:\n  ${lines.join('\n  ')}`);
    this.name = 'EnvError';
    this.problems = problems;
  }
}

/** Środowisko, w którym działa aplikacja: SMTAILOR_ENV, a bez niego NODE_ENV. */
export function currentEnvironment(source: NodeJS.ProcessEnv = process.env): EnvironmentName {
  const raw = (source.SMTAILOR_ENV || source.NODE_ENV || 'development').toLowerCase();
  if (raw === 'production' || raw === 'prod') return 'production';
  if (raw === 'staging' || raw === 'stage') return 'staging';
  if (raw === 'test') return 'test';
  return 'development';
}

export interface DefineEnvOptions {
  /** Źródło wartości; domyślnie `process.env`. */
  source?: NodeJS.ProcessEnv;
  /** `throw` (domyślnie) albo `exit` — wypisuje błąd i kończy proces kodem 1. */
  onError?: 'throw' | 'exit';
}

/**
 * Sprawdza zmienne i zwraca zamrożony obiekt z wartościami.
 *
 * ```js
 * const { defineEnv, secret, url, oneOf } = require('@smtailor/app-kit/env');
 * const env = defineEnv({
 *   MONGODB_URI: secret({ from: 'smtailor' }),
 *   PAYMENTS_MODE: oneOf(['test', 'live'], { byEnvironment: { production: 'live' }, default: 'test' }),
 * });
 * ```
 */
export function defineEnv<M extends EnvSpecMap>(specs: M, options: DefineEnvOptions = {}): EnvValues<M> {
  const source = options.source ?? process.env;
  const environment = currentEnvironment(source);
  const problems: { name: string; problem: string }[] = [];
  const values: Record<string, unknown> = {};

  for (const [name, s] of Object.entries(specs)) {
    if (!/^[A-Z][A-Z0-9_]*$/.test(name)) {
      problems.push({ name, problem: 'nazwa ma się składać z wielkich liter, cyfr i _' });
      continue;
    }
    if (name.startsWith('SMTAILOR_')) {
      problems.push({ name, problem: 'przedrostek SMTAILOR_ jest zarezerwowany dla platformy' });
      continue;
    }
    const raw = source[name];
    if (raw === undefined || raw === '') {
      const envDefault = s.byEnvironment?.[environment];
      if (envDefault !== undefined) values[name] = envDefault;
      else if (s.default !== undefined) values[name] = s.default;
      else if (s.optional) values[name] = undefined;
      else problems.push({ name, problem: 'brak wartości' });
      continue;
    }
    try {
      values[name] = s.parse(raw);
    } catch (error) {
      problems.push({ name, problem: (error as Error).message });
    }
  }

  if (problems.length) {
    const error = new EnvError(problems, environment);
    if (options.onError === 'exit') {
      console.error(`\n✖ ${error.message}\n`);
      process.exit(1);
    }
    throw error;
  }

  const secrets = new Set(Object.entries(specs).filter(([, s]) => s.secret).map(([name]) => name));
  const masked = () => Object.fromEntries(Object.entries(values).map(([k, v]) => [k, secrets.has(k) && v !== undefined ? MASK : v]));

  Object.defineProperty(values, inspect.custom, { value: () => masked(), enumerable: false });
  Object.defineProperty(values, 'toJSON', { value: () => masked(), enumerable: false });
  Object.defineProperty(values, describeSymbol, { value: () => describeEnv(specs), enumerable: false });
  return Object.freeze(values) as EnvValues<M>;
}

/** Opis zmiennych bez wartości: do `.env.example`, manifestu wydania i formularza w SMTailor. */
export function describeEnv(specs: EnvSpecMap | EnvValues<any>): EnvVarDescription[] {
  const fromValues = (specs as Record<symbol, unknown>)[describeSymbol];
  if (typeof fromValues === 'function') return (fromValues as () => EnvVarDescription[])();
  return Object.entries(specs as EnvSpecMap).map(([name, s]) => ({
    name,
    kind: s.kind,
    secret: s.secret,
    from: s.from ?? 'developer',
    ...(s.label ? { label: s.label } : {}),
    ...(s.help ? { help: s.help } : {}),
    optional: Boolean(s.optional) || s.default !== undefined,
    generate: Boolean(s.generate),
    ...(s.values ? { values: s.values } : {}),
    ...(!s.secret && s.default !== undefined ? { default: s.default } : {}),
    ...(!s.secret && s.byEnvironment ? { byEnvironment: s.byEnvironment as Record<string, unknown> } : {}),
  }));
}

/** Treść pliku `.env.example`. */
export function envExample(specs: EnvSpecMap | EnvValues<any>): string {
  const lines = ['# Wygenerowane z opisu zmiennych (src/env). Wartości trzymamy poza repozytorium.', ''];
  for (const d of describeEnv(specs)) {
    const comment = [d.label, d.help].filter(Boolean).join(' — ');
    const flags = [d.secret ? 'sekret' : null, d.optional ? 'opcjonalna' : 'wymagana', d.from === 'smtailor' ? 'ustawia SMTailor' : d.from === 'client' ? 'podaje klient' : null]
      .filter(Boolean)
      .join(', ');
    lines.push(`# ${comment ? `${comment} ` : ''}(${flags})`);
    if (d.values) lines.push(`# dozwolone: ${d.values.join(', ')}`);
    const example = d.secret ? '' : d.default !== undefined ? String(d.default) : '';
    lines.push(`${d.name}=${example}`, '');
  }
  return lines.join('\n');
}

/** Losowa wartość dla zmiennych z `generate: true`. */
export function generateSecret(bytes = 32): string {
  return randomBytes(bytes).toString('base64url');
}

/** Zmienne platformy, które app-kit czyta sam (projekt ich nie deklaruje). */
export function platformEnv(source: NodeJS.ProcessEnv = process.env) {
  return {
    environment: currentEnvironment(source),
    projectId: source.SMTAILOR_PROJECT_ID || undefined,
    publicUrl: source.SMTAILOR_PUBLIC_URL || undefined,
    apiUrl: source.SMTAILOR_API_URL || undefined,
    /** Klucz sklepu SMTailor (wpisuje go SMTailor przyciskiem „Połącz ze sklepem”). */
    shopKey: source.SMTAILOR_SHOP_KEY || undefined,
  };
}
