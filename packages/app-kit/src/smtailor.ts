import { createHash, createPublicKey, verify, type KeyObject } from 'node:crypto';
import { KitError } from './errors';
import { LEVELS, type Actor, type Level, type Logger } from './types';

/**
 * Wejście z SMTailor: przepustki (krótkie tokeny) podpisane kluczem Ed25519 platformy.
 *
 * SMTailor sprawdza w zespole biznesu, kto działa i z jakim poziomem, i dokleja do każdego
 * zapytania przepustkę ważną około minuty. Aplikacja sprawdza podpis kluczem publicznym
 * pobranym z SMTailor, odbiorcę (identyfikator projektu), czas i to, czy przepustka jest
 * na to konkretne zapytanie (metoda i ścieżka). Nie zna żadnego sekretu SMTailor.
 */

export interface SmtailorOptions {
  /** Adres API SMTailor (SMTAILOR_API_URL), np. `https://api.smtailor.com`. To także wystawca przepustek. */
  apiUrl: string;
  /** Identyfikator projektu w SMTailor (SMTAILOR_PROJECT_ID). Przepustka musi być wystawiona dla niego. */
  projectId: string;
  /** Adres kluczy publicznych; domyślnie `<apiUrl>/api/custom-apps/keys`. */
  keysUrl?: string;
  /** Do testów. */
  fetch?: typeof fetch;
  now?: () => number;
}

/** Treść przepustki. */
export interface SmtailorPass {
  iss: string;
  aud: string;
  sub: string;
  name: string;
  email?: string;
  level: Level;
  iat: number;
  exp: number;
  /** Metoda i ścieżka zapytania (względem routera app-kit), na które wystawiono przepustkę. */
  htm: string;
  htu: string;
  /** Biznes w SMTailor, z którego ktoś działa (informacyjnie, do dziennika). */
  biz?: string;
  jti?: string;
}

const MAX_LIFETIME_S = 300;
const CLOCK_SKEW_S = 30;
const KEYS_TTL_MS = 10 * 60 * 1000;
const REFETCH_AFTER_MS = 30 * 1000;
const FETCH_TIMEOUT_MS = 5000;

function trimSlash(value: string): string {
  return value.replace(/\/+$/, '');
}

/** HTTPS albo HTTP tylko na własnym komputerze (praca lokalna). */
export function safeSmtailorUrl(value: string): boolean {
  try {
    const u = new URL(value);
    if (u.protocol === 'https:') return true;
    return u.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname);
  } catch {
    return false;
  }
}

function rejected(): KitError {
  return new KitError(401, 'SMTAILOR_PASS', 'Przepustka SMTailor jest nieważna. Odśwież stronę w SMTailor.');
}

/** Suma SHA-256 treści (base64url) — porównywana z `bh` w przepustce zdarzenia. */
export function bodyHash(body: Buffer | string): string {
  return createHash('sha256').update(typeof body === 'string' ? Buffer.from(body) : body).digest('base64url');
}

function decodePart(part: string): any {
  return JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));
}

export class SmtailorPasses {
  readonly issuer: string;
  readonly projectId: string;
  private readonly keysUrl: string;
  private readonly fetchFn: typeof fetch;
  private readonly now: () => number;
  private keys = new Map<string, KeyObject>();
  private fetchedAt = 0;
  private pending: Promise<void> | null = null;

  constructor(options: SmtailorOptions, private readonly logger: Logger) {
    this.issuer = trimSlash(options.apiUrl);
    this.projectId = options.projectId;
    this.keysUrl = options.keysUrl ?? `${this.issuer}/api/custom-apps/keys`;
    this.fetchFn = options.fetch ?? fetch;
    this.now = options.now ?? Date.now;
  }

  private async refresh(): Promise<void> {
    if (this.pending) return this.pending;
    this.pending = (async () => {
      try {
        const res = await this.fetchFn(this.keysUrl, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS), redirect: 'error' });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const body: any = await res.json();
        const next = new Map<string, KeyObject>();
        for (const jwk of Array.isArray(body?.keys) ? body.keys : []) {
          if (jwk?.kty !== 'OKP' || jwk?.crv !== 'Ed25519' || typeof jwk?.kid !== 'string' || typeof jwk?.x !== 'string') continue;
          next.set(jwk.kid, createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: jwk.x }, format: 'jwk' }));
        }
        this.keys = next;
        this.fetchedAt = this.now();
      } catch (error) {
        // Nieudane pobranie też liczy się jako próba, żeby nie zasypywać SMTailor zapytaniami.
        this.fetchedAt = this.now();
        this.logger.warn(`[smtailor] nie udało się pobrać kluczy SMTailor (${this.keysUrl}): ${(error as Error).message}`);
      } finally {
        this.pending = null;
      }
    })();
    return this.pending;
  }

  private async keyFor(kid: string): Promise<KeyObject | null> {
    const age = this.now() - this.fetchedAt;
    if (!this.fetchedAt || age > KEYS_TTL_MS) await this.refresh();
    else if (!this.keys.has(kid) && age > REFETCH_AFTER_MS) await this.refresh();
    return this.keys.get(kid) ?? null;
  }

  /** Podpis, wystawca, odbiorca, czas i zapytanie (metoda, ścieżka) — wspólne dla przepustek i zdarzeń. */
  private async signedClaims(token: string, request: { method: string; path: string }, fail: (reason: string) => never): Promise<any> {
    const parts = String(token || '').split('.');
    if (parts.length !== 3) fail('zły format');
    let header: any;
    let claims: any;
    try {
      header = decodePart(parts[0]);
      claims = decodePart(parts[1]);
    } catch {
      return fail('zły format');
    }
    if (header?.alg !== 'EdDSA' || typeof header?.kid !== 'string') fail('nieobsługiwany podpis');
    const key = await this.keyFor(header.kid);
    if (!key) fail(`nieznany klucz ${header.kid}`);
    const signed = Buffer.from(`${parts[0]}.${parts[1]}`);
    let ok = false;
    try {
      ok = verify(null, signed, key!, Buffer.from(parts[2], 'base64url'));
    } catch {
      ok = false;
    }
    if (!ok) fail('zły podpis');

    const now = Math.floor(this.now() / 1000);
    if (trimSlash(String(claims?.iss || '')) !== this.issuer) fail('inny wystawca');
    if (claims.aud !== this.projectId) fail('przepustka dla innej aplikacji');
    if (typeof claims.exp !== 'number' || typeof claims.iat !== 'number') fail('brak czasu ważności');
    if (claims.exp < now - CLOCK_SKEW_S) fail('wygasła');
    if (claims.iat > now + CLOCK_SKEW_S) fail('wystawiona w przyszłości');
    if (claims.exp - claims.iat > MAX_LIFETIME_S) fail('za długi czas ważności');
    if (String(claims.htm).toUpperCase() !== request.method.toUpperCase() || claims.htu !== request.path) fail('przepustka na inne zapytanie');
    return claims;
  }

  /**
   * Zdarzenie ze sklepu SMTailor (POST /shop/events): podpis platformy, ten projekt, ta ścieżka
   * i suma treści (`bh`) zgodna z treścią zapytania — treści nie da się podmienić po drodze.
   */
  async verifyEvent(token: string, body: Buffer | string, request: { path: string }): Promise<{ id: string; businessId?: string }> {
    const fail = (reason: string): never => {
      this.logger.warn(`[smtailor] odrzucone zdarzenie sklepu: ${reason}`);
      throw new KitError(401, 'SMTAILOR_EVENT', 'Zdarzenie nie pochodzi z SMTailor.');
    };
    const claims = await this.signedClaims(token, { method: 'POST', path: request.path }, fail);
    if (claims.typ !== 'shop-event' || claims.sub !== 'smtailor:shop') fail('to nie jest zdarzenie sklepu');
    if (typeof claims.bh !== 'string' || claims.bh !== bodyHash(body)) fail('treść nie zgadza się z podpisem');
    if (typeof claims.jti !== 'string' || !claims.jti) fail('brak numeru zdarzenia');
    return { id: claims.jti, ...(typeof claims.biz === 'string' ? { businessId: claims.biz } : {}) };
  }

  /** Sprawdza przepustkę dla zapytania i zwraca osobę panelu. Każdy błąd to 401 bez szczegółów. */
  async verify(token: string, request: { method: string; path: string }): Promise<Actor> {
    const fail = (reason: string): never => {
      this.logger.warn(`[smtailor] odrzucona przepustka: ${reason}`);
      throw rejected();
    };
    const pass: SmtailorPass = await this.signedClaims(token, request, fail);
    // Zdarzenia sklepu mają własny typ — nie są przepustką osoby.
    if ((pass as any).typ) fail('to nie jest przepustka osoby');
    if (!LEVELS.includes(pass!.level)) fail('nieznany poziom');
    if (typeof pass!.sub !== 'string' || !pass!.sub || typeof pass!.name !== 'string') fail('brak osoby');

    return {
      id: `smtailor:${pass!.sub}`,
      name: pass!.name,
      ...(typeof pass!.email === 'string' && pass!.email ? { email: pass!.email } : {}),
      level: pass!.level,
      via: 'smtailor',
    };
  }
}
