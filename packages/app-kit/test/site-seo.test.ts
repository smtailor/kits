import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import mongoose from 'mongoose';
import type { MongoMemoryServer } from 'mongodb-memory-server';
import { cleanSiteRecord, smtailor } from '../src';
import { serve, startDb, stopDb, testAuth, type TestClient } from './helpers';

let db: MongoMemoryServer;
let api: TestClient;
const errors: string[] = [];
const quiet = { info() {}, warn() {}, error: (...args: unknown[]) => errors.push(args.map(String).join(' ')) };
let frontendUrl = 'https://projekt.projects.example.com/';
let posts = 0;
const kitShopless: { kit?: ReturnType<typeof smtailor> } = {};

before(async () => {
  db = await startDb();
  const kit = smtailor({
    mongoose,
    express,
    accounts: false,
    authenticate: testAuth,
    logger: quiet,
    shop: { apiUrl: 'https://smtailor.example.com', key: '' },
    site: {
      origin: () => frontendUrl,
      recordsTtlSeconds: 0.05,
      records: {
        wpis: async () => {
          posts += 1;
          return [
            { params: { slug: 'pierwszy' }, title: '  Pierwszy\n wpis ', description: 'Opis', image: '/zdjecia/1.jpg', updatedAt: new Date('2026-12-01T10:00:00Z') },
            { params: { slug: 'cena' }, title: 'Z ceną', product: { price: 12999.4, currency: 'eur', available: false, sku: 'A1' } },
            { params: {}, title: 'Bez adresu' },
            { params: { slug: 'zly obraz' }, image: 'javascript:alert(1)', updatedAt: 'nie-data', obce: 1 } as any,
            null as any,
          ];
        },
        zepsuta: () => {
          throw new Error('baza nie odpowiada');
        },
        produkt: () => kitShopless.kit!.shop.productRecords(),
      },
    },
  });
  kitShopless.kit = kit;
  const app = express();
  app.use('/smtailor', kit.router());
  api = await serve(app);
});

after(async () => {
  await api.close();
  await stopDb(db);
});

test('adres główny strony w treści publicznej: z opcji origin, tylko poprawny adres', async () => {
  const pub = await api.request('GET', '/smtailor/site');
  assert.deepEqual(pub.body, { contract: 'smtailor.site/1', content: null, version: 0, publishedAt: null, origin: 'https://projekt.projects.example.com' });
  // Własna domena: SMTailor zmienia FRONTEND_URL — strona od razu podaje nowy adres.
  frontendUrl = 'https://sklep.example';
  assert.equal((await api.request('GET', '/smtailor/site')).body.origin, 'https://sklep.example');
  for (const bad of ['', 'sklep.example', 'ftp://sklep.example', 'https://sklep.example/podstrona', 'javascript:alert(1)']) {
    frontendUrl = bad;
    assert.equal('origin' in (await api.request('GET', '/smtailor/site')).body, false, bad);
  }
  frontendUrl = 'https://sklep.example';
});

test('rekordy podstron: publiczne, sprawdzone, pamiętane; błąd jednej listy nie psuje pozostałych', async () => {
  errors.length = 0;
  const first = await api.request('GET', '/smtailor/site/records');
  assert.equal(first.status, 200);
  assert.equal(first.headers.get('access-control-allow-origin'), '*');
  assert.deepEqual(first.body.records.wpis, [
    { params: { slug: 'pierwszy' }, title: 'Pierwszy wpis', description: 'Opis', image: '/zdjecia/1.jpg', updatedAt: '2026-12-01T10:00:00.000Z' },
    { params: { slug: 'cena' }, title: 'Z ceną', product: { price: 12999, currency: 'EUR', available: false, sku: 'A1' } },
    { params: { slug: 'zly obraz' } },
  ]);
  // Lista, której funkcja rzuciła błąd, nie istnieje (adresy tej podstrony działają dalej); błąd jest w logu.
  assert.equal('zepsuta' in first.body.records, false);
  assert.ok(errors.some((line) => line.includes('site.records.zepsuta') && line.includes('baza nie odpowiada')));
  // Sklep bez klucza: pusta lista produktów.
  assert.deepEqual(first.body.records.produkt, []);
  // Pamięć: drugie pytanie od razu nie woła funkcji; po czasie — woła.
  await api.request('GET', '/smtailor/site/records');
  assert.equal(posts, 1);
  await new Promise((done) => setTimeout(done, 80));
  await api.request('GET', '/smtailor/site/records');
  assert.equal(posts, 2);
});

test('rekord podstrony: tylko znane pola w bezpiecznej postaci', () => {
  assert.equal(cleanSiteRecord(null), null);
  assert.equal(cleanSiteRecord({ params: { 'zły klucz': 'x' } }), null);
  assert.equal(cleanSiteRecord({ params: { slug: '' } }), null);
  assert.deepEqual(cleanSiteRecord({ params: { id: 15 } }), { params: { id: '15' } });
  assert.deepEqual(cleanSiteRecord({ params: { slug: 'a' }, image: '//obca.example/x.png', product: { price: -1 } }), { params: { slug: 'a' } });
  assert.deepEqual(cleanSiteRecord({ params: { slug: 'a' }, image: 'https://cdn.example.com/x.png', product: { price: 100 } }), {
    params: { slug: 'a' },
    image: 'https://cdn.example.com/x.png',
    product: { price: 100, currency: 'PLN', available: true },
  });
});
