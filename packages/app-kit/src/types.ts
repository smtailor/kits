import type { Request } from 'express';

/** Poziomy jak w zespole biznesu w SMTailor, plus `owner` do zarządzania kontami panelu. */
export type Level = 'view' | 'edit' | 'owner';

export const LEVELS: readonly Level[] = ['view', 'edit', 'owner'];

export function levelRank(level: Level | undefined): number {
  return level ? LEVELS.indexOf(level) + 1 : 0;
}

export interface Actor {
  id: string;
  name: string;
  email?: string;
  level: Level;
  /** `local` — konto panelu w aplikacji; `smtailor` — osoba z zespołu w SMTailor (etap 2). */
  via: 'local' | 'smtailor' | 'system';
  mustChangePassword?: boolean;
}

export interface Ctx {
  actor: Actor;
  level: Level;
  req?: Request;
  /** Wpis do dziennika zmian bieżącej operacji. */
  log(message: string): void;
  /** Ustawienia aplikacji (z `defineSettings`). */
  settings<T = Record<string, unknown>>(group: string): Promise<T>;
  /** Postęp zadania — tylko w akcjach z `background: true`. */
  job?: JobHandle;
}

/** Postęp akcji w tle (`ctx.job`). */
export interface JobHandle {
  id: string;
  /** Ile zrobiono z ilu; `message` widać pod paskiem postępu. */
  progress(done: number, total?: number | null, message?: string): Promise<void>;
  /** Czy admin poprosił o przerwanie (sprawdzaj między krokami). */
  cancelled(): Promise<boolean>;
}

/** Reguła dostępu: minimalny poziom, `false` (nikt), `true` (każdy zalogowany) albo funkcja. */
export type AccessRule<R = any> = Level | boolean | ((ctx: Ctx, record?: R) => boolean);

export function allowed<R>(rule: AccessRule<R> | undefined, fallback: Level | false, ctx: Ctx, record?: R): boolean {
  const effective = rule === undefined ? fallback : rule;
  if (effective === false) return false;
  if (effective === true) return true;
  if (typeof effective === 'function') return Boolean(effective(ctx, record));
  return levelRank(ctx.level) >= levelRank(effective);
}

export interface Logger {
  info(...args: unknown[]): void;
  warn(...args: unknown[]): void;
  error(...args: unknown[]): void;
}
