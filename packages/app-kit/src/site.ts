import type { AuditLog } from './audit';
import { KitError, forbidden, userError } from './errors';
import type { InternalModels } from './internal-models';
import { levelRank, type Ctx, type Level } from './types';
import { isPlainObject } from './util';

export const SITE_CONTRACT = 'smtailor.site/1';

export interface SiteOptions {
  /** Od jakiego poziomu można publikować. Domyślnie „edit” (ci sami, którzy edytują szkic). */
  publish?: Exclude<Level, 'view'>;
  /**
   * Wywoływane po każdej publikacji (0.7.2), np. żeby strona rysowana na serwerze odświeżyła gotowe podstrony.
   * Publikacja nie czeka na wynik i nie psuje się, gdy funkcja rzuci błąd (błąd trafia do logu).
   */
  onPublish?: (info: { version: number; publishedAt: Date }) => void | Promise<void>;
  /**
   * Adres główny strony (0.8), np. `https://sklep.pl` — zwykle zmienna `FRONTEND_URL` (SMTailor zmienia ją, gdy
   * strona dostaje własną domenę). Serwer strony (site-kit 0.10) bierze z niego adresy kanoniczne i mapę strony,
   * więc adres tymczasowy projektu nie konkuruje w wyszukiwarce z domeną.
   */
  origin?: string | (() => string | undefined);
  /**
   * Rekordy podstron z fragmentem `:nazwa` w adresie (0.8): id strony z opisu strony → funkcja z listą rekordów.
   * Z listy serwer strony robi adresy w mapie strony, tytuł, opis i zdjęcie w HTML, dane produktu dla wyszukiwarki
   * i status 404 dla rekordu, którego nie ma.
   *
   * ```js
   * site: { records: { produkt: () => kit.shop.productRecords(), wpis: async () => (await Post.find().lean()).map((post) => ({ params: { slug: post.slug }, title: post.title, updatedAt: post.updatedAt })) } }
   * ```
   */
  records?: Record<string, SiteRecordsLoader>;
  /** Jak długo lista rekordów jest pamiętana (sekundy). Domyślnie 60. */
  recordsTtlSeconds?: number;
}

/** Rekord podstrony z fragmentem `:nazwa` w adresie (produkt, wpis, realizacja). */
export interface SiteRecord {
  /** Wartości fragmentów adresu, np. `{ slug: 'komputer-x' }` dla `/komputery/:slug`. */
  params: Record<string, string>;
  title?: string;
  description?: string;
  /** Adres zdjęcia (http(s) albo ścieżka na stronie). */
  image?: string;
  /** Data ostatniej zmiany — `lastmod` w mapie strony. */
  updatedAt?: string | Date;
  /** Produkt na sprzedaż: cena w groszach — wyszukiwarka pokaże cenę i dostępność. */
  product?: { price: number; currency?: string; available?: boolean; sku?: string; brand?: string };
}

export type SiteRecordsLoader = () => SiteRecord[] | Promise<SiteRecord[]>;

const MAX_RECORDS = 50000;
const line = (value: unknown, max: number) => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : '');

/** Rekord podstrony po sprawdzeniu: tylko znane pola w bezpiecznej postaci; `null` — rekord bez poprawnych `params`. */
export function cleanSiteRecord(raw: unknown): Record<string, unknown> | null {
  if (!isPlainObject(raw) || !isPlainObject(raw.params)) return null;
  const params: Record<string, string> = {};
  for (const [key, value] of Object.entries(raw.params)) {
    const text = typeof value === 'number' ? String(value) : typeof value === 'string' ? value.trim() : '';
    if (!KEY.test(key) || !text || text.length > 200) return null;
    params[key] = text;
  }
  if (!Object.keys(params).length) return null;
  const out: Record<string, unknown> = { params };
  const title = line(raw.title, 300);
  const description = line(raw.description, 1000);
  const image = typeof raw.image === 'string' ? raw.image.trim().slice(0, 2000) : '';
  if (title) out.title = title;
  if (description) out.description = description;
  if (/^https?:\/\//i.test(image) || (image.startsWith('/') && !image.startsWith('//'))) out.image = image;
  const updated = raw.updatedAt instanceof Date || typeof raw.updatedAt === 'string' ? new Date(raw.updatedAt) : null;
  if (updated && !Number.isNaN(updated.getTime())) out.updatedAt = updated.toISOString();
  if (isPlainObject(raw.product) && typeof raw.product.price === 'number' && Number.isFinite(raw.product.price) && raw.product.price >= 0) {
    const currency = typeof raw.product.currency === 'string' && /^[A-Za-z]{3}$/.test(raw.product.currency) ? raw.product.currency.toUpperCase() : 'PLN';
    const sku = line(raw.product.sku, 100);
    const brand = line(raw.product.brand, 100);
    out.product = { price: Math.round(raw.product.price), currency, available: raw.product.available !== false, ...(sku ? { sku } : {}), ...(brand ? { brand } : {}) };
  }
  return out;
}

const DOC_ID = 'site';
// Strona z wersjami językowymi trzyma treść każdego języka osobno (`languages.<kod>`), stąd zapas rozmiaru i głębokości.
const MAX_BYTES = 2 * 1024 * 1024;
const MAX_DEPTH = 16;
const MAX_ARRAY = 200;
const MAX_STRING = 20000;
const KEY = /^[A-Za-z0-9_-]{1,60}$/;

/**
 * Treść strony z edytora SMTailor to zwykły JSON: obiekty, listy, teksty, liczby, prawda/fałsz.
 * Tu tylko granice (rozmiar, głębokość, nazwy kluczy). Typy pól sprawdza site-kit przy wyświetlaniu.
 */
export function checkSiteContent(value: unknown): Record<string, unknown> {
  if (!isPlainObject(value)) throw userError('Treść strony ma być obiektem.');
  const walk = (node: unknown, depth: number, at: string): void => {
    if (depth > MAX_DEPTH) throw userError(`Treść strony jest zbyt zagnieżdżona (${at}).`);
    if (node === null || typeof node === 'boolean') return;
    if (typeof node === 'number') {
      if (!Number.isFinite(node)) throw userError(`Niepoprawna liczba w treści strony (${at}).`);
      return;
    }
    if (typeof node === 'string') {
      if (node.length > MAX_STRING) throw userError(`Za długi tekst w treści strony (${at}).`);
      return;
    }
    if (Array.isArray(node)) {
      if (node.length > MAX_ARRAY) throw userError(`Za długa lista w treści strony (${at}).`);
      node.forEach((item, index) => walk(item, depth + 1, `${at}[${index}]`));
      return;
    }
    if (isPlainObject(node)) {
      for (const [key, item] of Object.entries(node)) {
        if (!KEY.test(key)) throw userError(`Niepoprawny klucz „${key.slice(0, 40)}” w treści strony.`);
        walk(item, depth + 1, at ? `${at}.${key}` : key);
      }
      return;
    }
    throw userError(`Niepoprawna wartość w treści strony (${at}).`);
  };
  walk(value, 0, '');
  const size = Buffer.byteLength(JSON.stringify(value), 'utf8');
  if (size > MAX_BYTES) throw userError(`Treść strony jest za duża (${Math.round(size / 1024)} KB, najwięcej ${MAX_BYTES / 1024} KB).`);
  return value as Record<string, unknown>;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** Treść strony (site-kit): szkic z edytora SMTailor i wersja opublikowana, w kolekcji `smtailor_site`. */
export class SiteStore {
  constructor(
    private readonly models: () => InternalModels,
    private readonly audit: () => AuditLog,
    private readonly options: SiteOptions = {},
    private readonly logger: { error: (...args: unknown[]) => void } = console,
  ) {}

  private recordsCache: { at: number; value: Record<string, Record<string, unknown>[]> } | null = null;
  private recordsLoading: Promise<Record<string, Record<string, unknown>[]>> | null = null;

  /** Adres główny strony z opcji (`origin`) albo pusty. */
  origin(): string {
    const raw = typeof this.options.origin === 'function' ? this.options.origin() : this.options.origin;
    const value = typeof raw === 'string' ? raw.trim().replace(/\/+$/, '') : '';
    return /^https?:\/\/[^/\s]+$/i.test(value) ? value : '';
  }

  /**
   * Rekordy podstron dla serwera strony (bez logowania): id strony → lista. Lista jest pamiętana przez
   * `recordsTtlSeconds`. Strona, której funkcja rzuciła błąd, nie ma listy (jej adresy działają dalej).
   */
  async publicRecords() {
    const loaders = this.options.records || {};
    const ttl = (this.options.recordsTtlSeconds ?? 60) * 1000;
    if (this.recordsCache && Date.now() - this.recordsCache.at < ttl) return { records: this.recordsCache.value };
    this.recordsLoading ||= (async () => {
      const value: Record<string, Record<string, unknown>[]> = {};
      await Promise.all(
        Object.entries(loaders).map(async ([page, loader]) => {
          try {
            const list = await loader();
            if (!Array.isArray(list)) throw new Error('funkcja ma zwrócić listę rekordów');
            value[page] = list.slice(0, MAX_RECORDS).map(cleanSiteRecord).filter((item): item is Record<string, unknown> => item !== null);
          } catch (error) {
            this.logger.error(`[smtailor] site.records.${page}:`, error instanceof Error ? error.message : error);
          }
        }),
      );
      this.recordsCache = { at: Date.now(), value };
      return value;
    })().finally(() => {
      this.recordsLoading = null;
    });
    return { records: await this.recordsLoading };
  }

  private async doc(): Promise<any> {
    return this.models().Site.findById(DOC_ID).lean();
  }

  private publishLevel(): Level {
    return this.options.publish === 'owner' ? 'owner' : 'edit';
  }

  /** Opublikowana treść dla strony (bez logowania). */
  async publicContent() {
    const doc = await this.doc();
    const origin = this.origin();
    return {
      contract: SITE_CONTRACT,
      content: doc?.published ?? null,
      version: doc?.version ?? 0,
      publishedAt: doc?.publishedAt ?? null,
      ...(origin ? { origin } : {}),
    };
  }

  /** Szkic i wersja opublikowana dla edytora. */
  async state(ctx: Ctx) {
    const doc = await this.doc();
    const draft = doc?.draft ?? doc?.published ?? null;
    return {
      contract: SITE_CONTRACT,
      draft,
      published: doc?.published ?? null,
      revision: doc?.revision ?? 0,
      version: doc?.version ?? 0,
      draftUpdatedAt: doc?.draftUpdatedAt ?? null,
      draftUpdatedBy: doc?.draftUpdatedBy?.name ? doc.draftUpdatedBy : null,
      publishedAt: doc?.publishedAt ?? null,
      publishedBy: doc?.publishedBy?.name ? doc.publishedBy : null,
      dirty: Boolean(doc) && doc.draft !== undefined && doc.draft !== null && !same(doc.draft, doc.published),
      canEdit: levelRank(ctx.level) >= levelRank('edit'),
      canPublish: levelRank(ctx.level) >= levelRank(this.publishLevel()),
    };
  }

  /** Zapis szkicu. `revision` z ostatniego odczytu chroni przed nadpisaniem zmian kogoś innego. */
  async saveDraft(body: unknown, ctx: Ctx) {
    if (levelRank(ctx.level) < levelRank('edit')) throw forbidden('Szkic strony zmieniają osoby z poziomem „edycja”.');
    if (!isPlainObject(body)) throw userError('Niepoprawne dane.');
    const content = checkSiteContent(body.content);
    const revision = Number(body.revision);
    const Site = this.models().Site;
    const by = { id: ctx.actor.id, name: ctx.actor.name };
    const now = new Date();
    if (Number.isInteger(revision) && revision > 0) {
      const updated: any = await Site.findOneAndUpdate(
        { _id: DOC_ID, revision },
        { $set: { draft: content, draftUpdatedAt: now, draftUpdatedBy: by }, $inc: { revision: 1 } },
        { returnDocument: 'after', lean: true },
      );
      if (!updated) throw new KitError(409, 'SITE_CONFLICT', 'Ktoś inny zmienił w tym czasie szkic strony. Odśwież edytor, żeby zobaczyć jego zmiany.');
      return { revision: updated.revision, draftUpdatedAt: now, dirty: !same(updated.draft, updated.published) };
    }
    const existing = await this.doc();
    if (existing) throw new KitError(409, 'SITE_CONFLICT', 'Szkic strony już istnieje. Odśwież edytor.');
    try {
      await Site.create({ _id: DOC_ID, draft: content, revision: 1, version: 0, draftUpdatedAt: now, draftUpdatedBy: by });
    } catch (error: any) {
      if (error?.code === 11000) throw new KitError(409, 'SITE_CONFLICT', 'Ktoś inny zapisał w tym czasie szkic strony. Odśwież edytor.');
      throw error;
    }
    return { revision: 1, draftUpdatedAt: now, dirty: true };
  }

  /** Publikacja: szkic staje się treścią strony. */
  async publish(ctx: Ctx) {
    if (levelRank(ctx.level) < levelRank(this.publishLevel())) {
      throw forbidden(this.publishLevel() === 'owner' ? 'Stronę publikuje właściciel.' : 'Stronę publikują osoby z poziomem „edycja”.');
    }
    const doc = await this.doc();
    if (!doc?.draft) throw userError('Nie ma szkicu do opublikowania.');
    const now = new Date();
    const by = { id: ctx.actor.id, name: ctx.actor.name };
    const updated: any = await this.models().Site.findOneAndUpdate(
      { _id: DOC_ID, revision: doc.revision },
      { $set: { published: doc.draft, publishedAt: now, publishedBy: by }, $inc: { version: 1, revision: 1 } },
      { returnDocument: 'after', lean: true },
    );
    if (!updated) throw new KitError(409, 'SITE_CONFLICT', 'Szkic zmienił się w trakcie publikacji. Spróbuj jeszcze raz.');
    await this.audit().write({ ctx, resource: '_site', recordId: DOC_ID, recordTitle: 'Strona', op: 'publish', message: `Wersja ${updated.version}` });
    if (this.options.onPublish) {
      const hook = this.options.onPublish;
      Promise.resolve()
        .then(() => hook({ version: updated.version, publishedAt: now }))
        .catch((error) => console.error('[smtailor] site.onPublish:', error instanceof Error ? error.message : error));
    }
    return { version: updated.version, revision: updated.revision, publishedAt: now };
  }

  /** Odrzucenie szkicu: powrót do treści opublikowanej. */
  async discard(ctx: Ctx) {
    if (levelRank(ctx.level) < levelRank('edit')) throw forbidden('Szkic strony zmieniają osoby z poziomem „edycja”.');
    const doc = await this.doc();
    if (!doc) return { revision: 0, dirty: false };
    const updated: any = await this.models().Site.findOneAndUpdate(
      { _id: DOC_ID },
      { $set: { draft: doc.published ?? null, draftUpdatedAt: new Date(), draftUpdatedBy: { id: ctx.actor.id, name: ctx.actor.name } }, $inc: { revision: 1 } },
      { returnDocument: 'after', lean: true },
    );
    await this.audit().write({ ctx, resource: '_site', recordId: DOC_ID, recordTitle: 'Strona', op: 'discard' });
    return { revision: updated.revision, dirty: false };
  }
}
