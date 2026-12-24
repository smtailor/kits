/**
 * Sklep SMTailor na stronie aplikacji (przeglądarka).
 *
 * Strona woła pośrednika na serwerze aplikacji (`kit.shop.storefrontRouter()` z app-kit,
 * domyślnie pod `/api/shop`) — klucz sklepu zostaje na serwerze. Ceny są w groszach.
 *
 * ```ts
 * const shop = createShopApi('/api/shop');
 * const { catalog } = await shop.catalog();
 * const cpus = filterByParams(catalog.products, { 'pc.socket': 'AM5' });
 * ```
 */

export type Grosze = number;
export type ParamValue = string | number | boolean | (string | number)[];
export type ParamCondition = string | number | boolean | (string | number)[] | { min?: number | null; max?: number | null };

export interface CatalogVariant {
  id: number;
  options: Record<string, string>;
  price: Grosze;
  regularPrice?: Grosze | null;
  available?: number | null;
  unlimited?: boolean;
  inStock: boolean;
}

export interface CatalogProduct {
  id: number;
  slug: string;
  name: string;
  description?: string;
  images: string[];
  price: Grosze;
  minPrice?: Grosze;
  maxPrice?: Grosze;
  hasVariants: boolean;
  options?: { name: string; values: string[] }[];
  variants: CatalogVariant[];
  inStock: boolean;
  stock: number | null;
  categories?: number[];
  params: Record<string, ParamValue>;
  /**
   * Zestaw — z czego się składa. `price` i `stock` zestawu to cena z częściami i liczba zestawów
   * do złożenia; `slug` części to adres jej karty ('' — część nie ma własnej strony).
   */
  set?: { pricing: 'live' | 'fixed'; components: { variantId: number; productId: number; slug: string; name: string; quantity: number; image: string }[] };
}

export interface ShopCatalog {
  status: string;
  name?: string;
  currency?: string;
  ordersEnabled?: boolean;
  paymentMethods?: string[];
  required?: string[];
  products: CatalogProduct[];
  delivery: { id: number; name: string; price: Grosze; type: string }[];
  categories?: { id: number; name: string; slug: string; parent?: number | null }[];
  [key: string]: unknown;
}

export interface CartLine {
  variantId: number;
  quantity: number;
}

/** Błąd sklepu z komunikatem do pokazania kupującemu. */
export class ShopError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly field?: string,
  ) {
    super(message);
    this.name = 'ShopError';
  }
}

/** „1234,99 zł”, „12 345 zł” (polska typografia, pełne złote bez groszy). */
export function formatPrice(grosze: Grosze | null | undefined, currency = 'PLN'): string {
  if (grosze === null || grosze === undefined || !Number.isFinite(grosze)) return '';
  return new Intl.NumberFormat('pl-PL', { style: 'currency', currency, minimumFractionDigits: grosze % 100 ? 2 : 0, maximumFractionDigits: 2 }).format(grosze / 100);
}

const MAX_QUANTITY = 99;

// ─── Parametry ──────────────────────────────────────────────────────────────

const lower = (value: unknown) => String(value).trim().toLocaleLowerCase('pl');

/** Czy wartość parametru spełnia warunek: wartość, jedna z listy albo zakres liczb. */
export function matchesParam(value: ParamValue | undefined, condition: ParamCondition): boolean {
  if (value === undefined) return false;
  const values = Array.isArray(value) ? value : [value];
  if (condition && typeof condition === 'object' && !Array.isArray(condition)) {
    return values.some((item) => typeof item === 'number' && (condition.min == null || item >= condition.min) && (condition.max == null || item <= condition.max));
  }
  const wanted = (Array.isArray(condition) ? condition : [condition]).map(lower);
  return values.some((item) => wanted.includes(lower(item)));
}

/** Produkty, których parametry spełniają wszystkie warunki (np. zgodne gniazdo i moc). */
export function filterByParams<T extends { params?: Record<string, ParamValue> }>(products: T[], filter: Record<string, ParamCondition>): T[] {
  const entries = Object.entries(filter || {});
  return products.filter((product) => entries.every(([key, condition]) => matchesParam(product.params?.[key], condition)));
}

// ─── Koszyk ─────────────────────────────────────────────────────────────────

const clampQuantity = (value: number) => Math.max(0, Math.min(MAX_QUANTITY, Math.floor(Number(value) || 0)));

/** Dodaje wariant do koszyka (te same warianty się sumują). */
export function addToCart(lines: CartLine[], variantId: number, quantity = 1): CartLine[] {
  const current = lines.find((line) => line.variantId === variantId);
  if (current) return lines.map((line) => (line.variantId === variantId ? { ...line, quantity: clampQuantity(line.quantity + quantity) } : line)).filter((line) => line.quantity > 0);
  const next = clampQuantity(quantity);
  return next > 0 ? [...lines, { variantId, quantity: next }] : lines;
}

/** Ustawia liczbę sztuk (0 usuwa pozycję). */
export function setCartQuantity(lines: CartLine[], variantId: number, quantity: number): CartLine[] {
  const next = clampQuantity(quantity);
  return next > 0 ? lines.map((line) => (line.variantId === variantId ? { ...line, quantity: next } : line)) : lines.filter((line) => line.variantId !== variantId);
}

export interface CartItem {
  variantId: number;
  quantity: number;
  product: CatalogProduct | null;
  variant: CatalogVariant | null;
  price: Grosze;
  total: Grosze;
  /** `missing` — produktu już nie ma, `stock` — za mało sztuk. */
  problem: null | 'missing' | 'stock';
}

/**
 * Koszyk z cenami z katalogu (podgląd na stronie). Ostateczną kwotę, promocje i dostawę liczy
 * sklep — `shop.quote()` przed zamówieniem.
 */
export function cartSummary(lines: CartLine[], catalog: Pick<ShopCatalog, 'products'> | null | undefined): { items: CartItem[]; subtotal: Grosze; count: number; ok: boolean } {
  const variants = new Map<number, { product: CatalogProduct; variant: CatalogVariant }>();
  for (const product of catalog?.products || []) for (const variant of product.variants || []) variants.set(variant.id, { product, variant });
  const items: CartItem[] = lines.map((line) => {
    const found = variants.get(line.variantId);
    if (!found) return { ...line, product: null, variant: null, price: 0, total: 0, problem: 'missing' };
    const { product, variant } = found;
    const enough = variant.unlimited || variant.available == null || variant.available >= line.quantity;
    return { ...line, product, variant, price: variant.price, total: variant.price * line.quantity, problem: variant.inStock && enough ? null : 'stock' };
  });
  return {
    items,
    subtotal: items.reduce((sum, item) => sum + item.total, 0),
    count: items.reduce((sum, item) => sum + item.quantity, 0),
    ok: items.length > 0 && items.every((item) => !item.problem),
  };
}

/** Koszyk zapisany w przeglądarce (bez danych kupującego). */
export function readCart(storageKey = 'smtailor-cart'): CartLine[] {
  try {
    const raw = typeof localStorage === 'undefined' ? null : localStorage.getItem(storageKey);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed)
      ? parsed
          .filter((line) => Number.isInteger(line?.variantId) && line.variantId > 0)
          .map((line) => ({ variantId: line.variantId, quantity: clampQuantity(line.quantity) }))
          .filter((line) => line.quantity > 0)
          .slice(0, 100)
      : [];
  } catch {
    return [];
  }
}

export function writeCart(lines: CartLine[], storageKey = 'smtailor-cart') {
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(storageKey, JSON.stringify(lines));
  } catch {
    // Koszyk działa do zamknięcia strony.
  }
}

// ─── Zapytania do pośrednika aplikacji ──────────────────────────────────────

export interface OrderInput {
  lines: CartLine[];
  customer: { name: string; email: string; phone?: string; company?: string; taxId?: string };
  deliveryId: number;
  /** Adres (kurier) albo kod paczkomatu (`point`, paczkomat). */
  delivery?: { line1?: string; postalCode?: string; city?: string; point?: string };
  paymentMethod: string;
  /** Kody rabatowe. */
  codes?: string[];
  note?: string;
  consents: { terms: boolean; marketing?: boolean };
  /** Strona potwierdzenia, na którą bramka wraca po płatności. */
  returnUrl?: string;
  /** Kwota, którą kupujący widział (sklep odrzuci zamówienie, gdy cena się zmieniła). */
  expectedTotal?: Grosze;
}

export interface ShopApi {
  catalog(): Promise<{ catalog: ShopCatalog }>;
  quote(input: { lines: CartLine[]; deliveryId?: number; codes?: string[] }): Promise<{ quote: any }>;
  /** Zamówienie; ponowienie z tym samym kluczem nie złoży drugiego. */
  placeOrder(input: OrderInput, idempotencyKey?: string): Promise<{ order: any }>;
  order(token: string): Promise<{ order: any }>;
  pay(token: string, returnUrl?: string): Promise<any>;
  withdraw(token: string, input: Record<string, unknown>): Promise<any>;
  points(query: Record<string, string | number>): Promise<any>;
}

function newKey() {
  const cryptoApi = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  return cryptoApi?.randomUUID ? cryptoApi.randomUUID() : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

/** Klient pośrednika sprzedaży aplikacji (adres względny albo pełny, np. `https://api.example.com/api/shop`). */
export function createShopApi(base = '/api/shop', fetchFn: typeof fetch = (...args) => fetch(...args)): ShopApi {
  const root = base.replace(/\/+$/, '');
  const call = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
    let res: Response;
    try {
      res = await fetchFn(`${root}${path}`, {
        method,
        headers: { accept: 'application/json', ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    } catch {
      throw new ShopError(0, 'OFFLINE', 'Brak połączenia ze sklepem. Sprawdź internet i spróbuj ponownie.');
    }
    const data = await res.json().catch(() => null);
    if (!res.ok) throw new ShopError(res.status, data?.code || `HTTP_${res.status}`, data?.message || 'Sklep jest chwilowo niedostępny.', data?.field);
    return data;
  };
  return {
    catalog: () => call('GET', '/catalog'),
    quote: (input) => call('POST', '/quote', input),
    placeOrder: (input, idempotencyKey = newKey()) => call('POST', '/orders', input, { 'idempotency-key': idempotencyKey }),
    order: (token) => call('GET', `/orders/${encodeURIComponent(token)}`),
    pay: (token, returnUrl) => call('POST', `/orders/${encodeURIComponent(token)}/pay`, returnUrl ? { returnUrl } : {}),
    withdraw: (token, input) => call('POST', `/orders/${encodeURIComponent(token)}/withdraw`, input),
    points: (query) => call('GET', `/points?${new URLSearchParams(Object.entries(query).map(([key, value]) => [key, String(value)]))}`),
  };
}
