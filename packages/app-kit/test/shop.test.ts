import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import express from 'express';
import mongoose from 'mongoose';
import type { MongoMemoryServer } from 'mongodb-memory-server';
import { ShopApiError, ShopClient, priceFromCost, pricingRules, pricingSettings, smtailor, type Kit, type ShopEvent, type ShopProduct, type ShopProductInput } from '../src';
import { clearDb, serve, startDb, stopDb, type TestClient } from './helpers';

// Udawany SMTailor: klucze publiczne przepustek i API sklepu (/api/shop-api/v1) z zapisem zapytań.
const PROJECT = 'app_sklep_pc';
const SHOP_KEY = `sk_shop_${'ab'.repeat(24)}`;
const signing = generateKeyPairSync('ed25519');
let db: MongoMemoryServer;
let platform: TestClient;
let api: TestClient;
let kit: Kit;
const calls: { method: string; path: string; headers: Record<string, string | undefined>; body: any; query: any }[] = [];
let priceStatus = 200;
const handled: ShopEvent[] = [];
let failNext = false;

const b64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
function eventToken(body: string, overrides: Record<string, unknown> = {}) {
  const now = Math.floor(Date.now() / 1000);
  const claims = {
    iss: platform.url,
    aud: PROJECT,
    sub: 'smtailor:shop',
    typ: 'shop-event',
    iat: now,
    exp: now + 60,
    htm: 'POST',
    htu: '/shop/events',
    bh: createHash('sha256').update(body).digest('base64url'),
    jti: JSON.parse(body).id,
    ...overrides,
  };
  const head = b64({ alg: 'EdDSA', typ: 'JWT', kid: 'k1' });
  const payload = b64(claims);
  return `${head}.${payload}.${sign(null, Buffer.from(`${head}.${payload}`), signing.privateKey).toString('base64url')}`;
}

const event = (id: string, type = 'order.paid') => JSON.stringify({ id, type, createdAt: new Date().toISOString(), shopId: 's1', data: { orderId: 7, token: '7-abc', order: { number: 7, total: 89900 } } });

before(async () => {
  db = await startDb();
  const fake = express();
  fake.use(express.json());
  fake.get('/api/custom-apps/keys', (_req, res) => res.json({ keys: [{ ...(signing.publicKey.export({ format: 'jwk' }) as object), kid: 'k1', use: 'sig', alg: 'EdDSA' }] }));
  fake.use('/api/shop-api/v1', (req, res) => {
    calls.push({ method: req.method, path: req.path, headers: { authorization: req.get('authorization'), ip: req.get('x-shop-client-ip'), idem: req.get('idempotency-key') }, body: req.body, query: req.query });
    if (req.get('authorization') !== `Bearer ${SHOP_KEY}`) return res.status(401).json({ code: 'SHOP_API_KEY_INVALID', message: 'Klucz API sklepu jest nieprawidłowy albo wyłączony.' });
    if (req.method === 'PATCH' && req.path === '/prices') {
      if (priceStatus !== 200) return res.status(priceStatus).json({ code: 'BOOM', message: 'Sklep nie przyjął cen.' });
      const items = req.body.items as any[];
      return res.json({ id: 'job1', kind: 'prices', status: 'done', total: items.length, done: items.length, counts: { updated: items.length - 1, unchanged: 1 }, results: items.map((item, index) => ({ index, externalId: item.externalId, status: index === 0 ? 'unchanged' : 'updated' })), error: '' });
    }
    if (req.method === 'GET' && req.path === '/products/ext/brak') return res.status(404).json({ code: 'PRODUCT_MISSING', message: 'Nie ma takiego produktu.' });
    if (req.method === 'GET' && req.path === '/storefront/catalog') return res.json({ catalog: { products: [{ id: 1, name: 'CPU', params: { 'pc.socket': 'AM5' } }] } });
    if (req.method === 'POST' && req.path === '/storefront/orders') {
      if (!req.body.returnUrl?.startsWith('https://pc.example.com')) return res.status(400).json({ code: 'RETURN_URL_NOT_ALLOWED', message: 'Adres powrotu spoza listy.', field: 'returnUrl' });
      return res.status(201).json({ order: { token: '7-abc', status: 'booked' } });
    }
    if (req.method === 'GET' && req.path === '/storefront/orders/zly') return res.status(403).json({ code: 'SHOP_API_SCOPE', message: 'Ten klucz nie ma uprawnienia sales.' });
    return res.json({ ok: true, path: req.path, query: req.query });
  });
  platform = await serve(fake);

  kit = smtailor({ name: 'Sklep PC', mongoose, express, accounts: false, smtailor: { apiUrl: platform.url, projectId: PROJECT }, shop: { apiUrl: platform.url, key: SHOP_KEY }, logger: { info() {}, warn() {}, error() {} } });
  kit.defineSettings('pricing', pricingSettings({ categories: [{ key: 'gpu', label: 'Karty graficzne' }] }));
  kit.shop.pricing({
    costs: () => [
      { externalId: 'cpu-1', cost: 80000, category: 'cpu', stock: 5 },
      { externalId: 'gpu-1', cost: 0, category: 'gpu', variants: [{ externalId: 'gpu-1-8', cost: 120000, stock: 2 }, { externalId: 'gpu-1-16', cost: 150000 }] },
    ],
  });
  kit.shop.on('order.paid', async (incoming) => {
    if (failNext) {
      failNext = false;
      throw new Error('baza niedostępna');
    }
    handled.push(incoming);
  });
  const app = express();
  app.set('trust proxy', 'loopback');
  app.use('/smtailor', kit.router());
  app.use('/api/shop', kit.shop.storefrontRouter());
  app.use('/api/konfigurator', kit.shop.storefrontRouter({ unlisted: true }));
  api = await serve(app);
});

after(async () => {
  await api.close();
  await platform.close();
  await stopDb(db);
});

beforeEach(async () => {
  await clearDb();
  calls.length = 0;
  handled.length = 0;
  priceStatus = 200;
});

test('cena z kosztu: marża ogólna i kategorii, minimalny zysk, zaokrąglenia', () => {
  assert.equal(priceFromCost(80000, { margin: 15 }), 92000);
  assert.equal(priceFromCost(80000, { margin: 15, categories: { gpu: 8 } }, 'gpu'), 86400);
  assert.equal(priceFromCost(80000, { margin: 15, categories: { gpu: 8 } }, 'cpu'), 92000);
  assert.equal(priceFromCost(5000, { margin: 10, minProfit: 2000 }), 7000);
  assert.equal(priceFromCost(123401, { margin: 0, rounding: 'zl' }), 123500);
  assert.equal(priceFromCost(123401, { margin: 0, rounding: '99' }), 123499);
  assert.equal(priceFromCost(123500, { margin: 0, rounding: '99' }), 123599);
  assert.equal(priceFromCost(123401, { margin: 0, rounding: '9' }), 123900);
  assert.equal(priceFromCost(123401, { margin: 0, rounding: '10' }), 124000);
  assert.throws(() => priceFromCost(-1, { margin: 1 }));
  const rules = pricingRules({ margin: 12, minProfit: 25, rounding: 'zl', margin_gpu: 7, margin_cpu: null });
  assert.deepEqual(rules, { margin: 12, basis: 'cost', minProfit: 2500, rounding: 'zl', categories: { gpu: 7 } });
});

test('zestaw: skład i sposób wyceny idą do importu bez zmian, odczyt ma skład z cenami części', async () => {
  const client = new ShopClient({ apiUrl: platform.url, key: SHOP_KEY });
  const products: ShopProductInput[] = [
    { externalId: 'cpu-1', name: 'Procesor', price: 92000, stock: 5 },
    { externalId: 'gpu-1', name: 'Karta', price: 150000, variants: [{ externalId: 'gpu-1-8', options: { Pamięć: '8 GB' }, stock: 2 }] },
    { externalId: 'pc-1', name: 'Komputer do gier', price: 20000, marketing: true, set: { pricing: 'live', components: [{ externalId: 'cpu-1' }, { externalId: 'gpu-1', variantExternalId: 'gpu-1-8', quantity: 1 }] } },
  ];
  await client.importProducts(products, { wait: false });
  const call = calls.at(-1)!;
  assert.equal(`${call.method} ${call.path}`, 'POST /products');
  assert.deepEqual(call.body.products[2].set, { pricing: 'live', components: [{ externalId: 'cpu-1' }, { externalId: 'gpu-1', variantExternalId: 'gpu-1-8', quantity: 1 }] });
  // Odczyt: `price` to dopłata, `currentPrice` — cena w sklepie z częściami, `stock` — ile zestawów da się złożyć.
  const read: ShopProduct = {
    id: 9, externalId: 'pc-1', name: 'Komputer do gier', price: 20000, currentPrice: 262000, stock: 2, description: '', images: [], categories: [], hasVariants: false, variants: [], params: {}, managedBy: null, priceSyncedAt: null,
    set: { pricing: 'live', partsPrice: 242000, makeable: 2, components: [{ productId: 1, externalId: 'cpu-1', variantId: 11, variantExternalId: null, name: 'Procesor', quantity: 1, price: 92000, stock: 5 }] },
    inSets: [],
  };
  assert.equal(read.currentPrice, read.price + read.set!.partsPrice);
});

test('klient: klucz w nagłówku, filtr parametrów w adresie, 404 → null, błąd z kodem', async () => {
  const client = new ShopClient({ apiUrl: platform.url, key: SHOP_KEY });
  await client.listProducts({ managed: true, params: { 'pc.socket': ['AM5', 'AM4'], 'pc.tdp': { min: 60, max: 120 } } });
  const call = calls.at(-1)!;
  assert.equal(call.headers.authorization, `Bearer ${SHOP_KEY}`);
  assert.deepEqual({ ...call.query }, { managed: '1', 'param.pc.socket': 'AM5,AM4', 'param.pc.tdp': '60..120' });
  assert.equal(await client.getProduct('brak'), null);
  const bad = new ShopClient({ apiUrl: platform.url, key: `sk_shop_${'cd'.repeat(24)}` });
  await assert.rejects(bad.info(), (error: unknown) => error instanceof ShopApiError && error.status === 401 && error.code === 'SHOP_API_KEY_INVALID');
  assert.throws(() => new ShopClient({ apiUrl: 'http://sklep.example.com', key: SHOP_KEY }), /https/);
  assert.throws(() => new ShopClient({ apiUrl: platform.url, key: 'zly' }), /sk_shop_/);
});

test('ustawienia cen: zapis przelicza i wysyła ceny do sklepu, wynik w odpowiedzi i dzienniku', async () => {
  // Bez konta panelu (accounts: false) i bez przepustki zapis z zewnątrz jest odrzucony.
  const save = await api.request('PATCH', '/smtailor/admin/_settings/pricing', { margin: 20 });
  assert.equal(save.status, 401);
  const ctx = kit.context({ id: 'u1', name: 'Właściciel', level: 'owner', via: 'smtailor' });
  const view: any = await kit.internals().settings.update('pricing', { margin: 20, rounding: '99', margin_gpu: 10 }, ctx);
  const patch = calls.find((item) => item.method === 'PATCH' && item.path === '/prices')!;
  assert.deepEqual(patch.body.items, [
    { externalId: 'cpu-1', price: 96099, stock: 5 },
    { externalId: 'gpu-1', variants: [{ externalId: 'gpu-1-8', price: 132099, stock: 2 }, { externalId: 'gpu-1-16', price: 165099 }] },
  ]);
  assert.match(view.notice, /zmienione: 1, bez zmian: 1/);
  const audit: any[] = await kit.internals().models.Audit.find({ resource: '_settings' }).lean();
  assert.ok(audit.some((entry) => /Ceny w sklepie/.test(entry.message || '')));
  // Ta sama wartość — nic się nie zmienia, ceny nie lecą drugi raz.
  calls.length = 0;
  await kit.internals().settings.update('pricing', { margin: 20 }, ctx);
  assert.equal(calls.length, 0);
  // Sklep odmawia — ustawienia zostają, uwaga w odpowiedzi.
  priceStatus = 502;
  const failed: any = await kit.internals().settings.update('pricing', { margin: 25 }, ctx);
  assert.match(failed.notice, /Ustawienia zapisane, ale/);
  assert.equal((await kit.settings<any>('pricing')).margin, 25);
});

test('pośrednik sprzedaży: klucz zostaje na serwerze, IP kupującego, idempotencja, błędy uprawnień jako 503', async () => {
  const catalog = await api.request('GET', '/api/shop/catalog');
  assert.equal(catalog.status, 200);
  assert.deepEqual(catalog.body.catalog.products[0].params, { 'pc.socket': 'AM5' });
  assert.equal(calls.at(-1)!.headers.ip, '127.0.0.1');
  // Produkty ukryte na stronach sklepu: tylko gdy aplikacja włączy to na serwerze — przeglądarka sama nie może.
  // (Express 5 podaje parametry jako obiekt bez prototypu — porównujemy zwykłą kopię.)
  assert.deepEqual({ ...calls.at(-1)!.query }, {});
  await api.request('GET', '/api/shop/catalog?unlisted=1');
  assert.deepEqual({ ...calls.at(-1)!.query }, {});
  await api.request('GET', '/api/konfigurator/catalog');
  assert.deepEqual({ ...calls.at(-1)!.query }, { unlisted: '1' });
  const denied = await api.request('POST', '/api/shop/orders', { returnUrl: 'https://obca.example.com' });
  assert.equal(denied.status, 400);
  assert.deepEqual(denied.body, { code: 'RETURN_URL_NOT_ALLOWED', message: 'Adres powrotu spoza listy.', field: 'returnUrl' });
  const placed = await api.request('POST', '/api/shop/orders', { returnUrl: 'https://pc.example.com/zamowienie', lines: [{ variantId: 1, quantity: 1 }] }, { 'idempotency-key': 'k-1' });
  assert.equal(placed.status, 201);
  assert.equal(calls.at(-1)!.headers.idem, 'k-1');
  const scope = await api.request('GET', '/api/shop/orders/zly');
  assert.equal(scope.status, 503);
  assert.equal(scope.body.code, 'SHOP_UNAVAILABLE');
  assert.ok(!JSON.stringify([catalog.body, placed.body, scope.body]).includes(SHOP_KEY));
});

test('powiadomienia: podpis platformy i suma treści, jedno wywołanie na zdarzenie, błąd → ponowienie', async () => {
  const body = event('ev1');
  const send = (payload: string, token: string) => fetch(`${api.url}/smtailor/shop/events`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: payload });
  assert.equal((await send(body, eventToken(body))).status, 200);
  assert.equal(handled.length, 1);
  assert.equal(handled[0].data.order.total, 89900);
  // Powtórka tego samego zdarzenia — bez drugiego wywołania.
  const again = await send(body, eventToken(body));
  assert.deepEqual(await again.json(), { ok: true, duplicate: true });
  assert.equal(handled.length, 1);
  // Podmieniona treść, obcy projekt, przepustka osoby, inna ścieżka — 401.
  const forged = body.replace('89900', '1');
  assert.equal((await send(forged, eventToken(body))).status, 401);
  assert.equal((await send(body, eventToken(body, { aud: 'inny' }))).status, 401);
  assert.equal((await send(body, eventToken(body, { typ: undefined }))).status, 401);
  assert.equal((await send(body, eventToken(body, { htu: '/admin/x' }))).status, 401);
  // Przepustka zdarzenia nie wpuszcza do panelu.
  const panel = await fetch(`${api.url}/smtailor/admin/_manifest`, { headers: { authorization: `Bearer ${eventToken(body, { htm: 'GET', htu: '/admin/_manifest' })}` } });
  assert.equal(panel.status, 401);
  // Błąd w obsłudze: 500, a ponowienie z SMTailor przechodzi.
  failNext = true;
  const second = event('ev2');
  assert.equal((await send(second, eventToken(second))).status, 500);
  assert.equal((await send(second, eventToken(second))).status, 200);
  assert.deepEqual(handled.map((item) => item.id), ['ev1', 'ev2']);
  assert.deepEqual(kit.capabilities().shop, { connected: true, events: true });
});

test('bez klucza sklepu: kit.shop.client wyjaśnia, co zrobić; ceny nie lecą', async () => {
  const lonely = smtailor({ name: 'Bez sklepu', mongoose, express, accounts: false, smtailor: false, shop: { apiUrl: platform.url, key: '' }, logger: { info() {}, warn() {}, error() {} } });
  assert.equal(lonely.shop.configured, false);
  assert.throws(() => lonely.shop.client, /Połącz ze sklepem/);
  // Wskazówka dla SMTailor: przycisk do „Połącz ze sklepem” przy komunikacie.
  assert.throws(() => lonely.shop.assertConnected(), (error: any) => error.code === 'SHOP_NOT_CONNECTED' && error.status === 503 && error.fix?.target === 'shop');
  assert.deepEqual(lonely.capabilities().shop, { connected: false, events: false });
  const app = express();
  app.use('/api/shop', lonely.shop.storefrontRouter());
  const site = await serve(app);
  const res = await site.request('GET', '/api/shop/catalog');
  await site.close();
  assert.equal(res.status, 503);
  assert.deepEqual(res.body, { code: 'SHOP_UNAVAILABLE', message: 'Sklep jest chwilowo niedostępny.' });
  assert.equal(mongoose.connection.readyState, 1);
});
