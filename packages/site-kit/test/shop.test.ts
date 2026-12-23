import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addToCart, cartSummary, createShopApi, filterByParams, formatPrice, matchesParam, setCartQuantity, ShopError, type ShopCatalog } from '../src/index.js';

const catalog: Pick<ShopCatalog, 'products'> = {
  products: [
    {
      id: 1,
      slug: 'procesor-r5',
      name: 'Procesor R5',
      images: [],
      price: 89900,
      hasVariants: false,
      variants: [{ id: 11, options: {}, price: 89900, available: 3, unlimited: false, inStock: true }],
      inStock: true,
      stock: 3,
      params: { 'pc.socket': 'AM5', 'pc.tdp': 105, 'pc.ddr': ['DDR5'] },
    },
    {
      id: 2,
      slug: 'plyta-b650',
      name: 'Płyta B650',
      images: [],
      price: 69900,
      hasVariants: false,
      variants: [{ id: 21, options: {}, price: 69900, available: 0, unlimited: false, inStock: false }],
      inStock: false,
      stock: 0,
      params: { 'pc.socket': 'AM5', 'pc.ddr': ['DDR4', 'DDR5'] },
    },
    { id: 3, slug: 'zasilacz', name: 'Zasilacz', images: [], price: 39900, hasVariants: false, variants: [{ id: 31, options: {}, price: 39900, unlimited: true, available: null, inStock: true }], inStock: true, stock: null, params: { 'pc.watts': 750 } },
  ],
};

test('ceny po polsku', () => {
  // Polska typografia: liczby czterocyfrowe bez odstępu, od pięciu cyfr — z odstępem.
  assert.equal(formatPrice(123499).replace(/\s/g, ' '), '1234,99 zł');
  assert.equal(formatPrice(1234599).replace(/\s/g, ' '), '12 345,99 zł');
  assert.equal(formatPrice(89900).replace(/\s/g, ' '), '899 zł');
  assert.equal(formatPrice(null), '');
});

test('filtr parametrów: wartość (bez wielkości liter), lista, zakres, lista wartości produktu', () => {
  assert.deepEqual(filterByParams(catalog.products, { 'pc.socket': 'am5' }).map((p) => p.id), [1, 2]);
  assert.deepEqual(filterByParams(catalog.products, { 'pc.ddr': 'DDR4' }).map((p) => p.id), [2]);
  assert.deepEqual(filterByParams(catalog.products, { 'pc.socket': 'AM5', 'pc.tdp': { max: 120 } }).map((p) => p.id), [1]);
  assert.deepEqual(filterByParams(catalog.products, { 'pc.watts': { min: 650 } }).map((p) => p.id), [3]);
  assert.equal(matchesParam(undefined, 'AM5'), false);
  assert.equal(matchesParam(true, true), true);
});

test('koszyk: dodawanie, łączenie, ilości 0–99, braki i suma', () => {
  let lines = addToCart([], 11, 2);
  lines = addToCart(lines, 11, 1);
  lines = addToCart(lines, 31, 500);
  lines = addToCart(lines, 21);
  lines = addToCart(lines, 999);
  assert.deepEqual(lines, [{ variantId: 11, quantity: 3 }, { variantId: 31, quantity: 99 }, { variantId: 21, quantity: 1 }, { variantId: 999, quantity: 1 }]);
  const summary = cartSummary(lines, catalog);
  assert.deepEqual(summary.items.map((item) => [item.variantId, item.problem]), [[11, null], [31, null], [21, 'stock'], [999, 'missing']]);
  assert.equal(summary.subtotal, 3 * 89900 + 99 * 39900 + 69900);
  assert.equal(summary.ok, false);
  assert.deepEqual(setCartQuantity(lines, 999, 0).map((line) => line.variantId), [11, 31, 21]);
  assert.equal(cartSummary(addToCart([], 11, 4), catalog).items[0].problem, 'stock');
});

test('klient pośrednika: klucz idempotencji, błąd z komunikatem sklepu, brak sieci', async () => {
  const seen: { url: string; init: RequestInit }[] = [];
  const fake = (async (url: string, init: RequestInit) => {
    seen.push({ url, init });
    if (url.endsWith('/orders')) return new Response(JSON.stringify({ code: 'PRICE_CHANGED', message: 'Ceny się zmieniły.' }), { status: 409 });
    return new Response(JSON.stringify({ catalog }), { status: 200 });
  }) as unknown as typeof fetch;
  const shop = createShopApi('https://api.example.com/api/shop/', fake);
  assert.equal((await shop.catalog()).catalog.products.length, 3);
  assert.equal(seen[0].url, 'https://api.example.com/api/shop/catalog');
  await assert.rejects(shop.placeOrder({ lines: [{ variantId: 11, quantity: 1 }], customer: { name: 'Anna Testowa', email: 'kupujaca@example.com' }, deliveryId: 1, paymentMethod: 'cod', consents: { terms: true } }, 'klucz-1'), (error: unknown) => error instanceof ShopError && error.code === 'PRICE_CHANGED' && error.message === 'Ceny się zmieniły.');
  assert.equal((seen[1].init.headers as Record<string, string>)['idempotency-key'], 'klucz-1');
  const offline = createShopApi('/api/shop', (async () => {
    throw new TypeError('fetch failed');
  }) as unknown as typeof fetch);
  await assert.rejects(offline.catalog(), (error: unknown) => error instanceof ShopError && error.code === 'OFFLINE');
});
