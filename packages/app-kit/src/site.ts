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
  ) {}

  private async doc(): Promise<any> {
    return this.models().Site.findById(DOC_ID).lean();
  }

  private publishLevel(): Level {
    return this.options.publish === 'owner' ? 'owner' : 'edit';
  }

  /** Opublikowana treść dla strony (bez logowania). */
  async publicContent() {
    const doc = await this.doc();
    return {
      contract: SITE_CONTRACT,
      content: doc?.published ?? null,
      version: doc?.version ?? 0,
      publishedAt: doc?.publishedAt ?? null,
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
        { new: true, lean: true },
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
      { new: true, lean: true },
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
      { new: true, lean: true },
    );
    await this.audit().write({ ctx, resource: '_site', recordId: DOC_ID, recordTitle: 'Strona', op: 'discard' });
    return { revision: updated.revision, dirty: false };
  }
}
