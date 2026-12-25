import { randomUUID } from 'node:crypto';
import type { Request, Response, Router } from 'express';
import { safeSmtailorUrl } from './smtailor';
import type { Logger } from './types';

/**
 * Sklep SMTailor z aplikacji.
 *
 * Produkty, ceny, stany i zamówienia są w sklepie SMTailor — właściciel widzi je w zakładce
 * Sklep, a aplikacja (np. konfigurator) tylko z nich korzysta. Przepływ:
 *
 *   serwer aplikacji (ceny dostawców + ustawienia cen z panelu)
 *     → API zarządzania sklepem (import, ceny, stany)
 *     → sklep SMTailor (podgląd i zamówienia dla właściciela)
 *     → API sprzedaży (katalog, koszyk, zamówienie, płatność) → strona aplikacji.
 *
 * Klucz sklepu (`sk_shop_…`) jest w zmiennej `SMTAILOR_SHOP_KEY` — wpisuje go SMTailor
 * przyciskiem „Połącz ze sklepem”. Przeglądarka nigdy go nie dostaje: strona woła pośrednika
 * z `kit.shop.storefrontRouter()` na serwerze aplikacji.
 *
 * Ceny są w groszach (liczby całkowite), stan `null` oznacza „bez limitu”.
 */

export const SHOP_API_PATH = '/api/shop-api/v1';

export type Grosze = number;
export type ParamValue = string | number | boolean | (string | number)[];
export type ProductParams = Record<string, ParamValue>;

export interface ShopVariantInput {
  /** Numer wariantu w systemie aplikacji. */
  externalId: string;
  /** Opcje wariantu, np. `{ Pamięć: '16 GB' }`. */
  options?: Record<string, string>;
  price?: Grosze | null;
  stock?: number | null;
  sku?: string;
  ean?: string;
}

/** Część zestawu: produkt sklepu po numerze z aplikacji (albo numerze w sklepie) i — gdy ma warianty — jego wariant. */
export interface ShopSetComponentInput {
  externalId?: string;
  /** Albo numer produktu w sklepie (część spoza importu). */
  id?: number;
  /** Wariant części: numer z aplikacji albo numer w sklepie. Zbędne, gdy część nie ma wariantów. */
  variantExternalId?: string;
  variantId?: number;
  /** Ile sztuk tej części wchodzi do jednego zestawu (domyślnie 1, najwyżej 99). */
  quantity?: number;
}

/**
 * Zestaw — produkt złożony z innych produktów sklepu (np. gotowy komputer z części).
 * `live`: cena w sklepie to suma aktualnych cen części, a `price` produktu to dopłata (może być 0);
 * `fixed`: `price` produktu to cena zestawu, niezależna od cen części.
 * Zestaw nie ma wariantów ani własnego stanu: sprzedaje się, dopóki wystarcza części, a sprzedaż
 * zdejmuje ich stan. Części muszą już być w sklepie — w jednym imporcie wysyłaj je przed zestawem.
 */
export interface ShopSetInput {
  /** Bez wartości: nowy zestaw liczy cenę z części (`live`), istniejący zachowuje swoje ustawienie. */
  pricing?: 'live' | 'fixed';
  components: ShopSetComponentInput[];
}

export interface ShopProductInput {
  /** Numer produktu w systemie aplikacji — po nim import rozpoznaje produkt przy kolejnych wysyłkach. */
  externalId: string;
  name?: string;
  /** Cena. Przy zestawie: dopłata do sumy części (`live`) albo cena zestawu (`fixed`). */
  price?: Grosze;
  /** Stan produktu bez wariantów; `null` — bez limitu. */
  stock?: number | null;
  description?: string;
  images?: string[];
  /** Kategorie: numery, adresy (slug) albo nazwy. Brakujące zakłada `createCategories: true`. */
  categories?: (number | string)[];
  /** Parametry do filtrowania (np. `{ 'pc.socket': 'AM5', 'pc.tdp': 105 }`). */
  params?: ProductParams;
  /** `merge` — dopisuje i zmienia podane parametry (null usuwa), `replace` (domyślnie) — pełna lista. */
  paramsMode?: 'replace' | 'merge';
  variants?: ShopVariantInput[];
  sku?: string;
  ean?: string;
  /** Waga w gramach. */
  weight?: number | null;
  /** Wymiary w milimetrach [dł., szer., wys.]. */
  dimensions?: [number, number, number] | null;
  /**
   * Czy produkt trafia do materiałów marketingowych biznesu (posty, rolki, harmonogram w SMTailor).
   * `false` — domyślnie poza nimi (np. części, materiały eksploatacyjne); `null` — decyduje właściciel.
   * To ustawienie domyślne: właściciel może je zmienić przy produkcie w Ofercie, a jego wybór zostaje,
   * dopóki aplikacja nie wyśle innej wartości.
   */
  marketing?: boolean | null;
  /**
   * Czy produkt widać na stronach sklepu (listy, wyszukiwarka, karta produktu). `false` — domyślnie ukryty,
   * np. część sprzedawana tylko w zestawie albo w konfiguratorze; `null` — decyduje właściciel.
   * Ukryty produkt dalej może być częścią zestawu i da się go zamówić przez API.
   * To ustawienie domyślne, jak `marketing`: przełącznik właściciela w Sklepie wygrywa, dopóki aplikacja nie wyśle innej wartości.
   */
  listed?: boolean | null;
  /** Skład zestawu — produkt staje się zestawem (bez `variants` i `stock`). Zwykłego produktu nie da się zamienić w zestaw. */
  set?: ShopSetInput;
}

export interface ShopPriceItem {
  externalId?: string;
  /** Albo numer produktu w sklepie (produkty spoza importu). */
  id?: number;
  price?: Grosze;
  stock?: number | null;
  variants?: { externalId?: string; id?: number; price?: Grosze | null; stock?: number | null }[];
}

export type ShopJobStatus = 'queued' | 'running' | 'done' | 'failed';
export interface ShopJobResult {
  index: number;
  externalId?: string | null;
  productId?: number | null;
  status: 'created' | 'updated' | 'unchanged' | 'removed' | 'failed';
  message?: string;
  code?: string;
  field?: string;
}
export interface ShopJob {
  id: string;
  kind: 'products' | 'prices';
  status: ShopJobStatus;
  actor: string;
  total: number;
  done: number;
  counts: Partial<Record<'created' | 'updated' | 'unchanged' | 'removed' | 'failed', number>>;
  results?: ShopJobResult[];
  error: string;
  createdAt: string | null;
  startedAt: string | null;
  finishedAt: string | null;
}

export interface ShopVariant {
  id: number;
  externalId: string | null;
  name: string;
  options: Record<string, string>;
  price: Grosze;
  ownPrice: Grosze | null;
  stock: number | null;
  sku?: string;
  ean?: string;
}
/** Część zestawu w odczycie: który produkt i wariant, ile sztuk, jego cena i stan teraz. */
export interface ShopSetComponent {
  productId: number;
  externalId: string | null;
  variantId: number;
  variantExternalId: string | null;
  name: string;
  quantity: number;
  price: Grosze;
  stock: number | null;
}
export interface ShopSet {
  pricing: 'live' | 'fixed';
  /** Suma cen części doliczanych do ceny (0 przy stałej cenie). */
  partsPrice: Grosze;
  /** Ile zestawów da się teraz złożyć z części; `null` — bez limitu. */
  makeable: number | null;
  components: ShopSetComponent[];
}

export interface ShopProduct {
  id: number;
  externalId: string | null;
  name: string;
  /** Cena ustawiona przy produkcie. Przy zestawie: dopłata (`live`) albo cena zestawu (`fixed`). */
  price: Grosze;
  /** Cena w sklepie teraz: z promocją, a przy zestawie — z częściami. */
  currentPrice?: Grosze | null;
  /** Stan; przy zestawie — ile zestawów da się złożyć. */
  stock: number | null;
  description: string;
  images: string[];
  categories: number[];
  hasVariants: boolean;
  variants: ShopVariant[];
  params: ProductParams;
  managedBy: { name: string; app: boolean } | null;
  priceSyncedAt: string | null;
  /** Domyślne „w materiałach marketingowych” podane przez aplikację (null — bez zdania). */
  marketing?: boolean | null;
  /** Czy produkt widać teraz na stronach sklepu. */
  listed?: boolean;
  /** Domyślne „widoczny na stronie sklepu” podane przez aplikację (null — bez zdania). */
  listedDefault?: boolean | null;
  /** Skład zestawu; `null` — zwykły produkt. */
  set?: ShopSet | null;
  /** Zestawy, w których ten produkt jest częścią (takiego produktu nie da się usunąć). */
  inSets?: { id: number; externalId: string | null; name: string }[];
  sku?: string;
  ean?: string;
}

export interface ShopInfo {
  shop: { id: string; name: string; currency: string; ordersEnabled: boolean };
  key: { name: string; scopes: string[] } | null;
  limits: { nodes: { used: number; max: number }; products: number; newProducts: number; itemsPerRequest: { products: number; prices: number } };
  categories: { id: number; name: string; slug: string; parent: number | null }[];
  delivery: { id: number; name: string; price: Grosze; type: string }[];
}

export interface ProductsQuery {
  externalId?: string;
  category?: number | string;
  /** Tylko produkty z importu (z numerem z zewnątrz). */
  managed?: boolean;
  /** Filtr parametrów: wartość, lista albo zakres `{ min, max }`. */
  params?: Record<string, string | number | (string | number)[] | { min?: number; max?: number }>;
  limit?: number;
  offset?: number;
}

/** Błąd API sklepu: kod HTTP, kod błędu i komunikat do pokazania. */
export class ShopApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly body: any = null,
  ) {
    super(message);
    this.name = 'ShopApiError';
  }
}

export interface ShopClientOptions {
  /** Adres SMTailor (SMTAILOR_API_URL). */
  apiUrl: string;
  /** Klucz sklepu (SMTAILOR_SHOP_KEY). */
  key: string;
  fetch?: typeof fetch;
  /** Czas na odpowiedź; domyślnie 60 s (duży import czeka na wynik do 25 s). */
  timeoutMs?: number;
}

interface RequestOptions {
  query?: Record<string, unknown>;
  body?: unknown;
  headers?: Record<string, string>;
}

const KEY_PATTERN = /^sk_shop_[0-9a-f]{48}$/;
const trimSlash = (value: string) => value.replace(/\/+$/, '');

function paramsQuery(params: ProductsQuery['params'] = {}) {
  const out: Record<string, string> = {};
  for (const [key, condition] of Object.entries(params)) {
    if (Array.isArray(condition)) out[`param.${key}`] = condition.join(',');
    else if (condition && typeof condition === 'object') out[`param.${key}`] = `${condition.min ?? ''}..${condition.max ?? ''}`;
    else out[`param.${key}`] = String(condition);
  }
  return out;
}

/** Klient API sklepu SMTailor (zarządzanie i sprzedaż). Działa tylko na serwerze. */
export class ShopClient {
  readonly baseUrl: string;
  private readonly key: string;
  private readonly fetchFn: typeof fetch;
  private readonly timeoutMs: number;
  /** Sprzedaż: katalog, koszyk, zamówienia i płatności (zakres `sales`). */
  readonly storefront: ShopStorefront;

  constructor(options: ShopClientOptions) {
    if (!options?.apiUrl || !safeSmtailorUrl(options.apiUrl)) throw new Error('Sklep SMTailor: adres SMTailor musi być https (albo http na localhost).');
    if (!KEY_PATTERN.test(String(options.key || ''))) throw new Error('Sklep SMTailor: klucz sklepu ma postać sk_shop_… (SMTAILOR_SHOP_KEY).');
    this.baseUrl = `${trimSlash(options.apiUrl)}${SHOP_API_PATH}`;
    this.key = options.key;
    this.fetchFn = options.fetch ?? fetch;
    this.timeoutMs = options.timeoutMs ?? 60_000;
    this.storefront = new ShopStorefront(this);
  }

  /** Zapytanie do API sklepu; błąd jako ShopApiError. */
  async request<T = any>(method: string, path: string, { query, body, headers = {} }: RequestOptions = {}): Promise<T> {
    const search = new URLSearchParams();
    for (const [name, value] of Object.entries(query || {})) if (value !== undefined && value !== null && value !== '') search.set(name, String(value));
    const url = `${this.baseUrl}${path}${search.size ? `?${search}` : ''}`;
    let res: globalThis.Response;
    try {
      res = await this.fetchFn(url, {
        method,
        headers: { authorization: `Bearer ${this.key}`, accept: 'application/json', ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        redirect: 'error',
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (error) {
      throw new ShopApiError(503, 'SHOP_UNREACHABLE', `Sklep SMTailor nie odpowiada (${(error as Error).name === 'TimeoutError' ? 'za długo' : 'brak połączenia'}).`);
    }
    const text = await res.text();
    let data: any = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = null;
    }
    if (!res.ok) throw new ShopApiError(res.status, data?.code || `HTTP_${res.status}`, data?.message || `Sklep SMTailor odpowiedział HTTP ${res.status}.`, data);
    return data as T;
  }

  // ─── Zarządzanie (zakresy catalog:*, prices:write, orders:read) ──────────

  /** Sklep, uprawnienia klucza, miejsce na produkty, kategorie i dostawa. */
  info(): Promise<ShopInfo> {
    return this.request('GET', '/');
  }

  /** Produkty sklepu (z numerami z zewnątrz, parametrami i „cenę ustala”). */
  listProducts(query: ProductsQuery = {}): Promise<{ products: ShopProduct[]; total: number }> {
    const { params, managed, ...rest } = query;
    return this.request('GET', '/products', { query: { ...rest, ...(managed ? { managed: 1 } : {}), ...paramsQuery(params) } });
  }

  /** Wszystkie produkty (strona po stronie). */
  async allProducts(query: Omit<ProductsQuery, 'limit' | 'offset'> = {}): Promise<ShopProduct[]> {
    const out: ShopProduct[] = [];
    for (let offset = 0; ; offset += 200) {
      const page = await this.listProducts({ ...query, limit: 200, offset });
      out.push(...page.products);
      if (!page.products.length || out.length >= page.total) return out;
    }
  }

  /** Produkt po numerze z zewnątrz; `null`, gdy go nie ma. */
  async getProduct(externalId: string): Promise<ShopProduct | null> {
    try {
      return (await this.request<{ product: ShopProduct }>('GET', `/products/ext/${encodeURIComponent(externalId)}`)).product;
    } catch (error) {
      if (error instanceof ShopApiError && error.status === 404) return null;
      throw error;
    }
  }

  /**
   * Import produktów (do 500 naraz). Ponowny import zmienia tylko to, co się różni.
   * `removeMissing` usuwa produkty tego klucza (aplikacji), których nie ma na liście.
   * `wait: false` — od razu zwraca zadanie w kolejce (sprawdzaj `job(id)`).
   */
  importProducts(products: ShopProductInput[], options: { createCategories?: boolean; removeMissing?: boolean; wait?: boolean } = {}): Promise<ShopJob> {
    const { wait = true, ...rest } = options;
    return this.request('POST', '/products', { query: wait ? {} : { wait: 0 }, body: { products, ...rest } });
  }

  /** Jeden produkt: nowy albo zmiana (po numerze z zewnątrz). */
  upsertProduct(externalId: string, input: Omit<ShopProductInput, 'externalId'> & { createCategories?: boolean }): Promise<{ result: ShopJobResult; product: ShopProduct }> {
    return this.request('PUT', `/products/ext/${encodeURIComponent(externalId)}`, { body: input });
  }

  removeProduct(externalId: string): Promise<ShopJobResult> {
    return this.request('DELETE', `/products/ext/${encodeURIComponent(externalId)}`);
  }

  /** Ceny i stany (do 2000 pozycji naraz) — sklep zmienia tylko to, co się różni. */
  updatePrices(items: ShopPriceItem[], options: { wait?: boolean } = {}): Promise<ShopJob> {
    return this.request('PATCH', '/prices', { query: options.wait === false ? { wait: 0 } : {}, body: { items } });
  }

  job(id: string): Promise<ShopJob> {
    return this.request('GET', `/jobs/${encodeURIComponent(id)}`);
  }

  /** Czeka, aż zadanie się skończy (gotowe albo przerwane). */
  async waitForJob(id: string, { intervalMs = 2000, timeoutMs = 10 * 60 * 1000 } = {}): Promise<ShopJob> {
    const until = Date.now() + timeoutMs;
    for (;;) {
      const job = await this.job(id);
      if (job.status === 'done' || job.status === 'failed') return job;
      if (Date.now() > until) throw new ShopApiError(504, 'SHOP_JOB_TIMEOUT', 'Zadanie sklepu trwa za długo.');
      await new Promise((resolve) => setTimeout(resolve, intervalMs));
    }
  }

  log(query: { productId?: number; limit?: number } = {}): Promise<{ entries: any[] }> {
    return this.request('GET', '/log', { query });
  }

  orders(query: { status?: string; source?: string; limit?: number } = {}): Promise<{ orders: any[] }> {
    return this.request('GET', '/orders', { query });
  }

  order(id: number): Promise<{ order: any }> {
    return this.request('GET', `/orders/${encodeURIComponent(String(id))}`);
  }
}

/** Zapytanie kupującego: adres IP (limity sklepu liczą się na kupującego, nie na serwer aplikacji). */
export interface BuyerOptions {
  clientIp?: string;
}

/** Katalog: `unlisted` — także produkty ukryte na stronach sklepu (każdy produkt ma wtedy `listed`). */
export interface CatalogOptions extends BuyerOptions {
  unlisted?: boolean;
}

/** Sprzedaż przez aplikację: katalog, wycena koszyka, zamówienie, płatność i odstąpienie. */
export class ShopStorefront {
  constructor(private readonly client: ShopClient) {}

  private buyer(options: BuyerOptions = {}): Record<string, string> {
    return options.clientIp ? { 'x-shop-client-ip': String(options.clientIp).slice(0, 64) } : {};
  }

  /**
   * Katalog jak na stronach sklepu: produkty (z parametrami), dostawa, płatności, zasady.
   * Produkty ukryte na stronach sklepu wracają tylko z `unlisted: true` — dla aplikacji, które składają z nich
   * coś większego (konfigurator). Każdy produkt ma pole `listed`.
   */
  catalog(options: CatalogOptions = {}): Promise<{ catalog: any }> {
    return this.client.request('GET', '/storefront/catalog', { ...(options.unlisted ? { query: { unlisted: 1 } } : {}), headers: this.buyer(options) });
  }

  /** Wycena koszyka po stronie sklepu (ceny, promocje, dostawa). */
  quote(input: { lines: { variantId: number; quantity: number }[]; deliveryId?: number; promoCode?: string }, options: BuyerOptions = {}): Promise<{ quote: any }> {
    return this.client.request('POST', '/storefront/quote', { body: input, headers: this.buyer(options) });
  }

  /**
   * Zamówienie. `returnUrl` — strona aplikacji, na którą bramka wraca po płatności (adres strony
   * aplikacji albo z listy klucza). Ten sam `idempotencyKey` nie złoży zamówienia drugi raz.
   */
  placeOrder(input: Record<string, unknown> & { returnUrl?: string }, options: BuyerOptions & { idempotencyKey?: string } = {}): Promise<{ order: any }> {
    return this.client.request('POST', '/storefront/orders', {
      body: input,
      headers: { ...this.buyer(options), 'idempotency-key': options.idempotencyKey || randomUUID() },
    });
  }

  /** Zamówienie po tokenie kupującego (strona potwierdzenia). */
  order(token: string, options: BuyerOptions = {}): Promise<{ order: any }> {
    return this.client.request('GET', `/storefront/orders/${encodeURIComponent(token)}`, { headers: this.buyer(options) });
  }

  /** Nowy link płatności (po nieudanej). */
  pay(token: string, input: { returnUrl?: string } = {}, options: BuyerOptions = {}): Promise<any> {
    return this.client.request('POST', `/storefront/orders/${encodeURIComponent(token)}/pay`, { body: input, headers: this.buyer(options) });
  }

  /** Odstąpienie od umowy (zwrot w 14 dni). */
  withdraw(token: string, input: Record<string, unknown>, options: BuyerOptions = {}): Promise<any> {
    return this.client.request('POST', `/storefront/orders/${encodeURIComponent(token)}/withdraw`, { body: input, headers: this.buyer(options) });
  }

  /** Paczkomaty w pobliżu (dostawa „locker”). */
  points(query: Record<string, string | number>, options: BuyerOptions = {}): Promise<any> {
    return this.client.request('GET', '/storefront/points', { query, headers: this.buyer(options) });
  }
}

// ─── Pośrednik sprzedaży dla przeglądarki ───────────────────────────────────

export interface StorefrontRouterOptions {
  /** Express aplikacji. */
  express: any;
  logger?: Logger;
  /** IP kupującego; domyślnie `req.ip` (ustaw `app.set('trust proxy', 1)` za Coolify/Traefikiem). */
  clientIp?: (req: Request) => string;
  /**
   * Katalog także z produktami ukrytymi na stronach sklepu (pole `listed: false`). Włącz, gdy strona sama
   * decyduje, co pokazać — np. konfigurator korzysta z części, których nie sprzedaje się osobno.
   */
  unlisted?: boolean;
}

/**
 * Router dla strony aplikacji (np. `app.use('/api/shop', kit.shop.storefrontRouter())`):
 * GET /catalog, POST /quote, POST /orders, GET /orders/:token, POST /orders/:token/pay,
 * POST /orders/:token/withdraw, GET /points. Klucz sklepu zostaje na serwerze.
 */
export function storefrontRouter(client: () => ShopClient, options: StorefrontRouterOptions): Router {
  const router: Router = options.express.Router();
  router.use(options.express.json({ limit: '64kb' }));
  // Adres IPv4 z gniazda IPv6 („::ffff:1.2.3.4”) przekazujemy jako zwykły IPv4.
  const ipOf = options.clientIp ?? ((req: Request) => String(req.ip || '').replace(/^::ffff:(?=\d+\.\d+\.\d+\.\d+$)/, ''));
  let warned = false;
  const send = (res: Response, run: () => Promise<unknown>, status = 200) => {
    Promise.resolve()
      .then(run)
      .then(
      (result) => {
        res.set('Cache-Control', 'no-store');
        res.status(status).json(result);
      },
      (error) => {
        if ((error as { code?: string })?.code === 'SHOP_NOT_CONNECTED') {
          // Kupujący nie musi wiedzieć o kluczach; programista widzi przyczynę w logach (raz).
          if (!warned) (options.logger ?? console).warn(`[smtailor] sklep: ${(error as Error).message}`);
          warned = true;
          res.status(503).json({ code: 'SHOP_UNAVAILABLE', message: 'Sklep jest chwilowo niedostępny.' });
          return;
        }
        if (error instanceof ShopApiError) {
          // Kupujący dostaje komunikat sklepu, ale nie szczegóły klucza ani uprawnień.
          const status = error.status === 401 || error.status === 403 ? 503 : error.status;
          res.status(status).json({ code: status === 503 ? 'SHOP_UNAVAILABLE' : error.code, message: status === 503 && error.status !== 503 ? 'Sklep jest chwilowo niedostępny.' : error.message, ...(error.body?.field ? { field: error.body.field } : {}) });
          return;
        }
        (options.logger ?? console).error('[smtailor] sklep:', error);
        res.status(500).json({ code: 'SERVER', message: 'Błąd serwera. Spróbuj ponownie.' });
      },
    );
  };
  const buyer = (req: Request) => ({ clientIp: ipOf(req) });
  const body = (req: Request) => (req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {});

  router.get('/catalog', (req: Request, res: Response) => send(res, () => client().storefront.catalog({ ...buyer(req), unlisted: options.unlisted === true })));
  router.post('/quote', (req: Request, res: Response) => send(res, () => client().storefront.quote(body(req) as any, buyer(req))));
  router.post('/orders', (req: Request, res: Response) =>
    send(res, () => client().storefront.placeOrder(body(req), { ...buyer(req), idempotencyKey: String(req.get('idempotency-key') || '').slice(0, 100) || undefined }), 201),
  );
  router.get('/orders/:token', (req: Request, res: Response) => send(res, () => client().storefront.order(String(req.params.token), buyer(req))));
  router.post('/orders/:token/pay', (req: Request, res: Response) => send(res, () => client().storefront.pay(String(req.params.token), body(req), buyer(req))));
  router.post('/orders/:token/withdraw', (req: Request, res: Response) => send(res, () => client().storefront.withdraw(String(req.params.token), body(req), buyer(req)), 201));
  router.get('/points', (req: Request, res: Response) => {
    const query: Record<string, string> = {};
    for (const [name, value] of Object.entries(req.query || {})) if (typeof value === 'string') query[name] = value.slice(0, 120);
    send(res, () => client().storefront.points(query, buyer(req)));
  });
  return router;
}

// ─── Powiadomienia ze sklepu ────────────────────────────────────────────────

export type ShopEventType = 'order.created' | 'order.paid' | 'order.expired' | 'order.cancelled' | 'order.fulfillment';
export interface ShopEvent {
  id: string;
  type: ShopEventType;
  createdAt: string;
  shopId: string;
  data: { orderId: number; token: string; order: any };
}
export type ShopEventHandler = (event: ShopEvent) => void | Promise<void>;

export const SHOP_EVENT_TYPES: readonly ShopEventType[] = ['order.created', 'order.paid', 'order.expired', 'order.cancelled', 'order.fulfillment'];


// ─── Ceny ze sklepu: marża, minimalny zysk, zaokrąglenie ────────────────────

export type PriceRounding = 'none' | 'zl' | '99' | '9' | '10';

export interface PricingRules {
  /** Marża w procentach (np. 15): od kosztu (narzut) albo od ceny sprzedaży — zob. `basis`. */
  margin: number;
  /**
   * `cost` (domyślnie): cena = koszt × (1 + marża) — narzut.
   * `price`: marża jest częścią ceny sprzedaży: cena = koszt ÷ (1 − marża), np. 15% → koszt ÷ 0,85.
   */
  basis?: 'cost' | 'price';
  /** Najmniejszy zysk na sztuce w groszach (np. 2000 = 20 zł). */
  minProfit?: number;
  rounding?: PriceRounding;
  /** Marża dla kategorii (klucz kategorii aplikacji → procent). Brak — marża ogólna. */
  categories?: Record<string, number | null | undefined>;
}

/**
 * Cena sprzedaży z kosztu (grosze): koszt + marża (kategorii albo ogólna), co najmniej minimalny
 * zysk, potem zaokrąglenie w górę: `zl` — do pełnych złotych, `99` — do ,99 zł, `9` — do …9 zł,
 * `10` — do pełnych dziesiątek złotych.
 */
export function priceFromCost(cost: Grosze, rules: PricingRules, category?: string | null): Grosze {
  if (!Number.isFinite(cost) || cost < 0) throw new Error(`Koszt musi być liczbą groszy ≥ 0 (jest ${cost}).`);
  const own = category ? rules.categories?.[category] : undefined;
  const margin = Number.isFinite(own as number) ? (own as number) : Number(rules.margin) || 0;
  let price = rules.basis === 'price' ? Math.ceil(cost / (1 - Math.min(margin, 95) / 100)) : Math.ceil(cost * (1 + margin / 100));
  if (rules.minProfit && price - cost < rules.minProfit) price = cost + Math.round(rules.minProfit);
  switch (rules.rounding || 'none') {
    case 'zl':
      return Math.ceil(price / 100) * 100;
    case '99':
      return Math.ceil((price + 1) / 100) * 100 - 1;
    case '9': {
      const zl = Math.ceil(price / 100);
      return (Math.ceil((zl + 1) / 10) * 10 - 1) * 100;
    }
    case '10':
      return Math.ceil(price / 1000) * 1000;
    default:
      return price;
  }
}

export const ROUNDING_OPTIONS: { value: PriceRounding; label: string }[] = [
  { value: 'none', label: 'Bez zaokrąglania' },
  { value: 'zl', label: 'Do pełnych złotych (np. 1 235 zł)' },
  { value: '99', label: 'Na ,99 (np. 1 234,99 zł)' },
  { value: '9', label: 'Na …9 zł (np. 1 239 zł)' },
  { value: '10', label: 'Do dziesiątek złotych (np. 1 240 zł)' },
];

/**
 * Pola grupy ustawień cen do `kit.defineSettings('pricing', pricingSettings({ … }))`: marża, minimalny
 * zysk, zaokrąglenie i (opcjonalnie) marża osobno dla kategorii aplikacji.
 */
export const MARGIN_BASIS_OPTIONS: { value: 'cost' | 'price'; label: string }[] = [
  { value: 'cost', label: 'Od kosztu zakupu (narzut)' },
  { value: 'price', label: 'Od ceny sprzedaży' },
];

export function pricingSettings(
  options: {
    label?: string;
    description?: string;
    categories?: { key: string; label: string }[];
    defaults?: { margin?: number; minProfit?: number; rounding?: PriceRounding; basis?: 'cost' | 'price' };
  } = {},
) {
  const fields: Record<string, any> = {
    margin: { type: 'number', label: 'Marża', unit: '%', min: 0, max: 500, required: true, help: 'Procent od kosztu zakupu albo od ceny sprzedaży (pole niżej).' },
    basis: {
      type: 'select',
      label: 'Marża liczona',
      options: MARGIN_BASIS_OPTIONS,
      required: true,
      help: 'Od ceny sprzedaży: 15% z kosztu 85 zł daje 100 zł. Od kosztu: 15% z 85 zł daje 97,75 zł. Od ceny sprzedaży marża do 95%.',
    },
    minProfit: { type: 'number', label: 'Najmniejszy zysk na sztuce', unit: 'zł', min: 0, max: 100000, help: 'Gdy marża daje mniej, cena rośnie do tego zysku.' },
    rounding: { type: 'select', label: 'Zaokrąglanie cen', options: ROUNDING_OPTIONS, required: true },
  };
  for (const category of options.categories || []) {
    if (!/^[a-zA-Z][a-zA-Z0-9_]*$/.test(category.key)) throw new Error(`pricingSettings: klucz kategorii „${category.key}” — litery, cyfry i _.`);
    fields[`margin_${category.key}`] = { type: 'number', label: `Marża: ${category.label}`, unit: '%', min: 0, max: 500, section: 'Marża dla kategorii', help: 'Puste — marża ogólna.' };
  }
  return {
    label: options.label ?? 'Ceny w sklepie',
    description: options.description ?? 'Ceny w sklepie SMTailor liczą się z kosztu zakupu według tych ustawień. Po zapisaniu sklep dostaje nowe ceny.',
    fields,
    defaults: { margin: options.defaults?.margin ?? 15, basis: options.defaults?.basis ?? 'cost', minProfit: options.defaults?.minProfit ?? 0, rounding: options.defaults?.rounding ?? 'zl' },
  };
}

/** Wartości grupy z `pricingSettings` → zasady dla `priceFromCost` (zysk w złotych → grosze). */
export function pricingRules(values: Record<string, unknown>): PricingRules {
  const categories: Record<string, number> = {};
  for (const [name, value] of Object.entries(values || {})) {
    if (name.startsWith('margin_') && typeof value === 'number' && Number.isFinite(value)) categories[name.slice('margin_'.length)] = value;
  }
  return {
    margin: Number(values?.margin) || 0,
    basis: values?.basis === 'price' ? 'price' : 'cost',
    minProfit: Math.round((Number(values?.minProfit) || 0) * 100),
    rounding: (ROUNDING_OPTIONS.some((option) => option.value === values?.rounding) ? values.rounding : 'none') as PriceRounding,
    categories,
  };
}
