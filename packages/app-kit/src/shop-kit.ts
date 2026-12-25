import type { Request, Router } from 'express';
import { KitError } from './errors';
import type { InternalModels } from './internal-models';
import type { SettingsStore } from './settings';
import type { SiteRecord } from './site';
import type { SmtailorPasses } from './smtailor';
import type { Logger } from './types';
import {
  SHOP_EVENT_TYPES,
  ShopApiError,
  ShopClient,
  pricingRules,
  priceFromCost,
  storefrontRouter,
  type Grosze,
  type ShopEvent,
  type ShopEventHandler,
  type ShopEventType,
  type ShopJob,
  type ShopPriceItem,
  type StorefrontRouterOptions,
} from './shop';

export interface KitShopOptions {
  /** Adres SMTailor; domyślnie SMTAILOR_API_URL. */
  apiUrl?: string;
  /** Klucz sklepu; domyślnie SMTAILOR_SHOP_KEY (wpisuje go SMTailor przyciskiem „Połącz ze sklepem”). */
  key?: string;
  fetch?: typeof fetch;
}

/** Koszt zakupu produktu (z hurtowni, od dostawcy) — z niego liczy się cena w sklepie. */
export interface CostItem {
  externalId: string;
  cost: Grosze;
  /** Kategoria aplikacji (klucz z `pricingSettings({ categories })`). */
  category?: string | null;
  /** Stan do wysłania razem z ceną (pominięty — bez zmiany stanu). */
  stock?: number | null;
  variants?: { externalId: string; cost: Grosze; stock?: number | null }[];
}

export interface PricingOptions {
  /** Grupa ustawień z `pricingSettings()`; domyślnie `pricing`. */
  group?: string;
  /** Koszty zakupu wszystkich produktów, których ceny ustala aplikacja. */
  costs: () => CostItem[] | Promise<CostItem[]>;
  /** Po zapisaniu ustawień cen od razu wyślij nowe ceny do sklepu. Domyślnie tak. */
  pushOnChange?: boolean;
}

export interface PushResult {
  total: number;
  counts: ShopJob['counts'];
  failed: { externalId: string | null; message: string }[];
}

const PRICE_CHUNK = 2000;
const PROCESSING_STALE_MS = 5 * 60 * 1000;

const isDuplicate = (error: any) => error?.code === 11000 || /E11000/.test(String(error?.message || ''));

/**
 * `kit.shop`: klient sklepu SMTailor, pośrednik sprzedaży dla strony, powiadomienia o zamówieniach
 * (`kit.shop.on('order.paid', …)`) i ceny liczone z kosztów według ustawień z panelu.
 */
export class KitShop {
  private clientInstance: ShopClient | null = null;
  private readonly handlers = new Map<ShopEventType | '*', ShopEventHandler[]>();
  private pricingOptions: PricingOptions | null = null;

  constructor(
    private readonly options: KitShopOptions | false,
    private readonly platform: { apiUrl?: string; shopKey?: string },
    private readonly models: () => InternalModels,
    private readonly settings: SettingsStore,
    private readonly passes: () => SmtailorPasses | null,
    private readonly express: () => any,
    private readonly logger: Logger,
  ) {}

  private config() {
    if (this.options === false) return null;
    const apiUrl = this.options.apiUrl ?? this.platform.apiUrl;
    const key = this.options.key ?? this.platform.shopKey;
    return apiUrl && key ? { apiUrl, key, fetch: this.options.fetch } : null;
  }

  /** Czy aplikacja ma klucz sklepu (jest połączona ze sklepem SMTailor). */
  get configured(): boolean {
    return Boolean(this.config());
  }

  /**
   * Błąd, gdy aplikacja nie ma klucza sklepu: 503 SHOP_NOT_CONNECTED ze wskazówką `fix: { target: 'shop' }`
   * (SMTailor pokaże przy komunikacie przycisk do „Połącz ze sklepem”). Bez klucza nic nie robi.
   */
  assertConnected(): void {
    if (!this.config()) {
      throw new KitError(
        503,
        'SHOP_NOT_CONNECTED',
        'Aplikacja nie jest połączona ze sklepem SMTailor (brak SMTAILOR_SHOP_KEY). Łączy ją administrator SMTailor przyciskiem „Połącz ze sklepem”.',
        undefined,
        { target: 'shop' },
      );
    }
  }

  /** Klient API sklepu. Bez klucza — błąd jak w `assertConnected()`. */
  get client(): ShopClient {
    if (this.clientInstance) return this.clientInstance;
    this.assertConnected();
    this.clientInstance = new ShopClient(this.config()!);
    return this.clientInstance;
  }

  /** Router sprzedaży dla strony aplikacji, np. `app.use('/api/shop', kit.shop.storefrontRouter())`. */
  storefrontRouter(options: Partial<StorefrontRouterOptions> = {}): Router {
    return storefrontRouter(() => this.client, { express: options.express ?? this.express(), logger: options.logger ?? this.logger, ...(options.clientIp ? { clientIp: options.clientIp } : {}), ...(options.unlisted ? { unlisted: true } : {}) });
  }

  /**
   * Produkty sklepu jako rekordy podstron (0.9) — do `site.records`, żeby karty produktów trafiły do mapy strony
   * i miały w HTML nazwę, opis, zdjęcie i cenę: `site: { records: { produkt: () => kit.shop.productRecords() } }`.
   * `param` — nazwa fragmentu adresu karty produktu (`/produkty/:slug` → `slug`). Bez klucza sklepu — pusta lista.
   */
  async productRecords(options: { param?: string } = {}): Promise<SiteRecord[]> {
    if (!this.configured) return [];
    const param = options.param || 'slug';
    const { catalog } = await this.client.storefront.catalog();
    const products: any[] = Array.isArray(catalog?.products) ? catalog.products : [];
    return products
      .filter((product) => product && typeof product.slug === 'string' && product.slug)
      .map((product) => ({
        params: { [param]: product.slug },
        title: product.name,
        description: product.description,
        image: Array.isArray(product.images) ? product.images[0] : undefined,
        product: { price: Number(product.minPrice ?? product.price), currency: catalog?.currency, available: product.inStock !== false },
      }));
  }

  // ─── Powiadomienia ─────────────────────────────────────────────────────────

  /**
   * Obsługa zdarzenia ze sklepu: `order.created`, `order.paid`, `order.expired`, `order.cancelled`,
   * `order.fulfillment` albo `*` (każde). Zdarzenie przychodzi raz — powtórki z SMTailor (po błędzie
   * sieci) są pomijane. Błąd w obsłudze sprawia, że SMTailor spróbuje ponownie później.
   */
  on(type: ShopEventType | '*', handler: ShopEventHandler): this {
    if (type !== '*' && !SHOP_EVENT_TYPES.includes(type)) throw new Error(`kit.shop.on: nieznane zdarzenie „${type}” (${SHOP_EVENT_TYPES.join(', ')}).`);
    this.handlers.set(type, [...(this.handlers.get(type) || []), handler]);
    return this;
  }

  /** POST /shop/events: sprawdza podpis SMTailor i treść, raz uruchamia obsługę. */
  async receive(req: Request): Promise<{ ok: true; duplicate?: boolean }> {
    const passes = this.passes();
    if (!passes) throw new KitError(404, 'NOT_FOUND', 'Ta aplikacja nie odbiera zdarzeń sklepu.');
    const authorization = String(req.get('authorization') || '');
    const raw: Buffer = Buffer.isBuffer(req.body) ? req.body : Buffer.from('');
    const { id } = await passes.verifyEvent(authorization.replace(/^bearer\s+/i, '').trim(), raw, { path: req.path });
    let event: ShopEvent;
    try {
      event = JSON.parse(raw.toString('utf8'));
    } catch {
      throw new KitError(400, 'BAD_JSON', 'Niepoprawne dane (JSON).');
    }
    if (String(event?.id) !== id || !SHOP_EVENT_TYPES.includes(event?.type)) throw new KitError(400, 'BAD_EVENT', 'Niepoprawne zdarzenie.');

    const { ShopEvent: Events } = this.models();
    try {
      await Events.create({ _id: id, type: event.type, status: 'processing', receivedAt: new Date() });
    } catch (error) {
      if (!isDuplicate(error)) throw error;
      const seen: any = await Events.findById(id).lean();
      if (seen?.status === 'done') return { ok: true, duplicate: true };
      // Obsługa trwa w innym zapytaniu — SMTailor spróbuje później; porzucona (np. restart) — przejmij.
      const taken = await Events.updateOne({ _id: id, status: 'processing', receivedAt: { $lt: new Date(Date.now() - PROCESSING_STALE_MS) } }, { $set: { receivedAt: new Date() } });
      if (!taken.modifiedCount) throw new KitError(409, 'EVENT_IN_PROGRESS', 'To zdarzenie jest właśnie obsługiwane.');
    }
    try {
      for (const handler of [...(this.handlers.get(event.type) || []), ...(this.handlers.get('*') || [])]) await handler(event);
    } catch (error) {
      await Events.deleteOne({ _id: id }).catch(() => undefined);
      this.logger.error(`[smtailor] obsługa zdarzenia sklepu ${event.type} (${id}) nie powiodła się:`, error);
      throw new KitError(500, 'EVENT_HANDLER', 'Obsługa zdarzenia nie powiodła się.');
    }
    await Events.updateOne({ _id: id }, { $set: { status: 'done', doneAt: new Date() } });
    return { ok: true };
  }

  // ─── Ceny z kosztów ────────────────────────────────────────────────────────

  /**
   * Ceny w sklepie liczone z kosztów zakupu według ustawień cen z panelu (`pricingSettings`).
   * Po zapisaniu ustawień aplikacja przelicza ceny i wysyła je do sklepu; po imporcie cen
   * od dostawców wywołaj `kit.shop.pushPrices()`.
   */
  pricing(options: PricingOptions): this {
    if (this.pricingOptions) throw new Error('kit.shop.pricing: ceny są już ustawione.');
    if (typeof options?.costs !== 'function') throw new Error('kit.shop.pricing: podaj costs — funkcję zwracającą koszty zakupu.');
    this.pricingOptions = { group: 'pricing', pushOnChange: true, ...options };
    if (this.pricingOptions.pushOnChange) {
      this.settings.onChange(this.pricingOptions.group!, async () => {
        if (!this.configured) return 'Sklep SMTailor nie jest połączony — nowe ceny nie zostały wysłane.';
        const result = await this.pushPrices();
        return pushSummary(result);
      });
    }
    return this;
  }

  /** Cena sprzedaży z kosztu według bieżących ustawień cen. */
  async priceOf(cost: Grosze, category?: string | null): Promise<Grosze> {
    if (!this.pricingOptions) throw new Error('kit.shop.priceOf: najpierw kit.shop.pricing({ costs }).');
    return priceFromCost(cost, pricingRules(await this.settings.values(this.pricingOptions.group!)), category);
  }

  /** Lista cen do wysłania (bez wysyłania) — np. do podglądu w panelu. */
  async priceList(): Promise<ShopPriceItem[]> {
    if (!this.pricingOptions) throw new Error('kit.shop.priceList: najpierw kit.shop.pricing({ costs }).');
    const rules = pricingRules(await this.settings.values(this.pricingOptions.group!));
    const items = await this.pricingOptions.costs();
    return items.map((item) => {
      const out: ShopPriceItem = { externalId: item.externalId, ...(item.variants?.length ? {} : { price: priceFromCost(item.cost, rules, item.category) }) };
      if (item.stock !== undefined && !item.variants?.length) out.stock = item.stock;
      if (item.variants?.length) {
        out.variants = item.variants.map((variant) => ({ externalId: variant.externalId, price: priceFromCost(variant.cost, rules, item.category), ...(variant.stock !== undefined ? { stock: variant.stock } : {}) }));
      }
      return out;
    });
  }

  /** Przelicza ceny z kosztów i wysyła je do sklepu (sklep zmienia tylko to, co się różni). */
  async pushPrices(): Promise<PushResult> {
    const items = await this.priceList();
    const counts: Record<string, number> = {};
    const failed: PushResult['failed'] = [];
    for (let start = 0; start < items.length; start += PRICE_CHUNK) {
      const chunk = items.slice(start, start + PRICE_CHUNK);
      let job = await this.client.updatePrices(chunk);
      if (job.status !== 'done' && job.status !== 'failed') job = await this.client.waitForJob(job.id);
      if (job.status === 'failed') throw new ShopApiError(502, 'SHOP_JOB_FAILED', job.error || 'Sklep przerwał zmianę cen.');
      for (const [name, value] of Object.entries(job.counts || {})) counts[name] = (counts[name] || 0) + (value || 0);
      for (const result of job.results || []) if (result.status === 'failed') failed.push({ externalId: chunk[result.index]?.externalId ?? null, message: result.message || result.code || 'błąd' });
    }
    return { total: items.length, counts, failed };
  }
}

export function pushSummary(result: PushResult): string {
  const parts = [`zmienione: ${result.counts.updated || 0}`, `bez zmian: ${result.counts.unchanged || 0}`];
  if (result.failed.length) parts.push(`błędy: ${result.failed.length} (${result.failed.slice(0, 3).map((item) => `${item.externalId}: ${item.message}`).join('; ')})`);
  return `Ceny w sklepie — ${parts.join(', ')}.`;
}
