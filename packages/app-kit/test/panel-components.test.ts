import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import mongoose from 'mongoose';
import type { MongoMemoryServer } from 'mongodb-memory-server';
import { pricingRules, pricingSettings, priceFromCost, smtailor } from '../src';
import { normalizeField, publicField } from '../src/fields';
import { asEdit, asView, clearDb, serve, startDb, stopDb, testAuth, type TestClient } from './helpers';

// Części z podwariantami, oferty powiązane z częścią — jak w aplikacji z wyszukiwaniem cen.
const VariantSchema = new mongoose.Schema(
  { key: String, label: String, enabled: { type: Boolean, default: true }, searchQueries: [String], tdp: Number, pricing: { safe: Number, offers: Number } },
  { _id: false },
);
const Part = mongoose.models.TPart || mongoose.model('TPart', new mongoose.Schema({ name: String, image: String, queries: [String], variants: [VariantSchema] }, { collection: 'parts' }));
const Offer = mongoose.models.TOffer || mongoose.model('TOffer', new mongoose.Schema({ title: String, price: Number, part: { type: mongoose.Schema.Types.ObjectId } }, { collection: 'offers' }));

let db: MongoMemoryServer;
let api: TestClient;
let kit: ReturnType<typeof smtailor>;
let release: (() => void) | null = null;
let gate: Promise<void> = Promise.resolve();

before(async () => {
  db = await startDb();
  kit = smtailor({ name: 'Test', mongoose, express, accounts: false, authenticate: testAuth, logger: { info() {}, warn() {}, error() {} } });
  kit.defineResource('parts', {
    model: Part,
    label: { one: 'Część', many: 'Części' },
    fields: {
      name: { type: 'text', required: true },
      image: { type: 'image' },
      queries: { type: 'tags', label: 'Frazy', maxItems: 5, maxLength: 40 },
      variants: {
        type: 'list',
        label: 'Podwarianty',
        itemKey: 'key',
        itemLabel: 'label',
        fields: {
          key: { type: 'text', required: true },
          label: { type: 'text', required: true },
          enabled: { type: 'toggle' },
          searchQueries: { type: 'tags' },
          tdp: { type: 'number', unit: 'W', min: 0 },
          safe: { type: 'number', readOnly: true },
        },
      },
    },
    views: {
      offers: { type: 'related', label: 'Oferty', resource: 'offers', field: 'part', columns: ['title', 'price'] },
      history: {
        type: 'chart',
        label: 'Historia cen',
        format: 'currency',
        data: () => ({
          series: [{ key: 'safe', label: 'Cena bezpieczna' }],
          points: [
            { at: '2026-12-02T10:00:00Z', values: { safe: 120, other: 5 } },
            { at: new Date('2026-12-01T10:00:00Z'), values: { safe: Number.NaN } },
          ],
        }),
      },
      prices: {
        type: 'table',
        label: 'Ceny podwariantów',
        data: (part: any) => ({
          columns: [{ key: 'key', label: 'Wariant' }, { key: 'at', label: 'Kiedy', format: 'datetime' }],
          rows: [
            ...part.variants.map((v: any) => ({ key: v.key, at: new Date('2026-12-03T00:00:00Z'), $link: { resource: 'offers', filter: { part: part._id, nie: 'x', title: v.key } } })),
            { key: 'rekord', at: null, $link: { resource: 'offers', id: part._id } },
            { key: 'brak', at: null, $link: { resource: 'nie-ma' } },
          ],
        }),
      },
    },
    actions: {
      search: {
        label: 'Wyszukaj oferty',
        background: true,
        bulk: true,
        run: async (part: any) => {
          await gate;
          part.name = `${part.name} ✓`;
          await part.save();
          return 'Znaleziono.';
        },
      },
      searchAll: {
        label: 'Wyszukaj wszystkie',
        background: true,
        global: true,
        run: async (_r, _input, ctx) => {
          for (let i = 1; i <= 3; i++) {
            if (await ctx.job!.cancelled()) return 'Przerwano.';
            await ctx.job!.progress(i, 3, `Część ${i}`);
            await gate;
          }
          return 'Gotowe: 3 części.';
        },
      },
      broken: { label: 'Zepsuta', background: true, run: async () => { throw new Error('tajny szczegół'); } },
      // Błąd ze wskazówką „gdzie to naprawić” (w tle i od razu).
      noKey: { label: 'Bez klucza', background: true, run: async () => { throw kit.userError('Brak klucza eBay.', { fix: { target: 'env', label: 'Dodaj klucz' } }); } },
      noKeyNow: { label: 'Bez klucza (od razu)', run: async () => { throw kit.userError('Brak klucza eBay.', { fix: { link: { resource: 'parts', filter: { title: 'A' } } } }); } },
      noKeyBulk: { label: 'Bez klucza (zbiorcza)', bulk: true, run: async () => { throw kit.userError('Brak klucza eBay.', { fix: { target: 'env' } }); } },
      // Postęp liczony od zera (przed krokiem): po udanym końcu i tak „4 z 4”.
      countFromZero: {
        label: 'Od zera',
        background: true,
        global: true,
        run: async (_r, _input, ctx) => {
          await ctx.job!.progress(0, 4, 'Start');
          return 'Koniec.';
        },
      },
    },
  });
  kit.defineResource('offers', {
    model: Offer,
    fields: { title: { type: 'text' }, price: { type: 'number' }, part: { type: 'ref', resource: 'parts' } },
    filters: { part: true, title: true },
  });
  const app = express();
  app.use('/smtailor', kit.router());
  api = await serve(app);
});

after(async () => {
  await api?.close();
  await stopDb(db);
});

beforeEach(async () => {
  await clearDb();
  gate = Promise.resolve();
});

const hold = () => {
  gate = new Promise((resolve) => {
    release = resolve;
  });
};

async function waitJob(id: string, status = 'done') {
  for (let i = 0; i < 100; i++) {
    const res = await api.request('GET', `/smtailor/admin/_jobs/${id}`, undefined, asEdit);
    if (res.body.job.status !== 'running') {
      assert.equal(res.body.job.status, status, res.body.job.message);
      return res.body.job;
    }
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error('zadanie nie skończyło się');
}

test('manifest: tags, image, list z polami wiersza, zakładki, akcje w tle', async () => {
  const res = await api.request('GET', '/smtailor/admin/_manifest', undefined, asView);
  const parts = res.body.resources.find((r: any) => r.name === 'parts');
  const variants = parts.fields.find((f: any) => f.key === 'variants');
  assert.equal(variants.type, 'list');
  assert.equal(variants.itemKey, 'key');
  assert.deepEqual(variants.fields.map((f: any) => [f.key, f.type, f.readOnly]), [
    ['key', 'text', false], ['label', 'text', false], ['enabled', 'toggle', false], ['searchQueries', 'tags', false], ['tdp', 'number', false], ['safe', 'number', true],
  ]);
  assert.deepEqual(parts.columns, ['name', 'image', 'queries'], 'lista nie trafia do kolumn domyślnie');
  assert.deepEqual(parts.views.map((v: any) => [v.name, v.type]), [['offers', 'related'], ['history', 'chart'], ['prices', 'table']]);
  assert.equal(parts.views[0].resource, 'offers');
  assert.equal(parts.views[1].format, 'currency');
  assert.equal(parts.actions.find((a: any) => a.name === 'search').background, true);
});

test('visibleIf: warunek widoczności w opisie pola, sprawdzanie nazw pól', () => {
  const field = normalizeField('socket', { type: 'text', visibleIf: { type: 'CPU', mode: ['a', 'b'] } });
  assert.deepEqual(publicField(field).visibleIf, { type: ['CPU'], mode: ['a', 'b'] });
  assert.equal(publicField(normalizeField('name', { type: 'text' })).visibleIf, undefined);
  const other = smtailor({ name: 'X', mongoose, express, accounts: false, authenticate: testAuth, logger: { info() {}, warn() {}, error() {} } });
  other.defineResource('things', { model: Part, fields: { name: { type: 'text' }, image: { type: 'image', visibleIf: { nme: ['x'] } } } });
  assert.match(other.check().errors.join('\n'), /things\.image\.visibleIf: nie ma pola „nme” \(chodziło o „name”\?\)/);
});

test('tags: z tablicy albo linii, bez pustych i powtórek, limity', async () => {
  const created = await api.request('POST', '/smtailor/admin/parts', { name: 'RTX 3060', queries: 'rtx 3060\n\nRTX 3060\n rtx 3060 12gb ' }, asEdit);
  assert.equal(created.status, 200, JSON.stringify(created.body));
  assert.deepEqual(created.body.item.values.queries, ['rtx 3060', 'rtx 3060 12gb']);
  const tooMany = await api.request('PATCH', `/smtailor/admin/parts/${created.body.item.id}`, { queries: ['a', 'b', 'c', 'd', 'e', 'f'] }, asEdit);
  assert.equal(tooMany.status, 400);
  assert.match(tooMany.body.error.fields.queries, /Najwięcej 5/);
  const badImage = await api.request('PATCH', `/smtailor/admin/parts/${created.body.item.id}`, { image: 'ftp://x' }, asEdit);
  assert.equal(badImage.status, 400);
});

test('list: walidacja wierszy, klucz bez powtórek, zapis zachowuje dane spoza opisu i pola tylko do odczytu', async () => {
  const part = await Part.create({
    name: 'Ryzen 5',
    variants: [
      { key: '5600', label: 'Ryzen 5 5600', searchQueries: ['ryzen 5 5600'], tdp: 65, pricing: { safe: 300, offers: 7 } },
      { key: '5600x', label: 'Ryzen 5 5600X', tdp: 65, pricing: { safe: 340, offers: 4 } },
    ],
  });
  const read = await api.request('GET', `/smtailor/admin/parts/${part._id}`, undefined, asView);
  assert.deepEqual(read.body.item.values.variants[0], { key: '5600', label: 'Ryzen 5 5600', enabled: true, searchQueries: ['ryzen 5 5600'], tdp: 65, safe: null });

  const dup = await api.request('PATCH', `/smtailor/admin/parts/${part._id}`, { variants: [{ key: 'a', label: 'A' }, { key: 'A', label: 'B' }] }, asEdit);
  assert.equal(dup.status, 400);
  assert.match(dup.body.error.fields.variants, /Pozycja 2, Key: Ta wartość powtarza się/);
  const bad = await api.request('PATCH', `/smtailor/admin/parts/${part._id}`, { variants: [{ key: 'x', label: '', tdp: -1 }] }, asEdit);
  assert.match(bad.body.error.fields.variants, /Pozycja 1, Label: To pole jest wymagane/);

  // Edycja: zmiana etykiety 5600, usunięcie 5600x, nowy 5500; panel podsyła „safe” — ignorowane.
  const saved = await api.request(
    'PATCH',
    `/smtailor/admin/parts/${part._id}`,
    { variants: [{ key: '5600', label: 'Ryzen 5 5600 (box)', enabled: false, searchQueries: 'ryzen 5600\nr5 5600', tdp: 65, safe: 1 }, { key: '5500', label: 'Ryzen 5 5500', tdp: 65 }] },
    asEdit,
  );
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  const stored: any = await Part.findById(part._id).lean();
  assert.equal(stored.variants.length, 2);
  assert.equal(stored.variants[0].label, 'Ryzen 5 5600 (box)');
  assert.equal(stored.variants[0].enabled, false);
  assert.deepEqual(stored.variants[0].searchQueries, ['ryzen 5600', 'r5 5600']);
  assert.deepEqual(stored.variants[0].pricing, { safe: 300, offers: 7 }, 'ceny wariantu zostały');
  assert.equal(stored.variants[1].key, '5500');
  assert.equal(stored.variants[1].pricing, undefined);
});

test('zakładki: powiązane przez parent[pole], wykres posortowany i oczyszczony, tabela, nieznana zakładka', async () => {
  const part = await Part.create({ name: 'GPU', variants: [{ key: '8', label: '8 GB' }] });
  const other = await Part.create({ name: 'CPU' });
  await Offer.create([{ title: 'A', price: 10, part: part._id }, { title: 'B', price: 20, part: part._id }, { title: 'C', price: 30, part: other._id }]);
  const related = await api.request('GET', `/smtailor/admin/offers?parent[part]=${part._id}`, undefined, asView);
  assert.deepEqual(related.body.items.map((i: any) => i.values.title).sort(), ['A', 'B']);
  const wrong = await api.request('GET', `/smtailor/admin/offers?parent[title]=x`, undefined, asView);
  assert.equal(wrong.status, 400);

  const chart = await api.request('GET', `/smtailor/admin/parts/${part._id}/views/history`, undefined, asView);
  assert.deepEqual(chart.body, {
    type: 'chart',
    series: [{ key: 'safe', label: 'Cena bezpieczna' }],
    points: [
      { at: '2026-12-01T10:00:00.000Z', values: { safe: null } },
      { at: '2026-12-02T10:00:00.000Z', values: { safe: 120 } },
    ],
  });
  const table = await api.request('GET', `/smtailor/admin/parts/${part._id}/views/prices`, undefined, asView);
  // Wiersz z linkiem: tylko znane filtry zasobu, identyfikatory jako tekst; link do nieznanego zasobu znika.
  assert.deepEqual(table.body.rows, [
    { key: '8', at: '2026-12-03T00:00:00.000Z', $link: { resource: 'offers', filter: { part: String(part._id), title: '8' } } },
    { key: 'rekord', at: null, $link: { resource: 'offers', id: String(part._id) } },
    { key: 'brak', at: null },
  ]);
  assert.equal((await api.request('GET', `/smtailor/admin/parts/${part._id}/views/nie`, undefined, asView)).status, 404);
  assert.equal((await api.request('GET', `/smtailor/admin/parts/${part._id}/views/offers`, undefined, asView)).status, 400);
});

test('akcje w tle: od razu numer zadania, postęp, wynik, przerwanie, błąd bez szczegółów, lista trwających', async () => {
  const [a, b] = await Part.create([{ name: 'A' }, { name: 'B' }]);
  hold();
  const started = await api.request('POST', '/smtailor/admin/parts/_actions/search', { ids: [String(a._id), String(b._id)] }, asEdit);
  assert.equal(started.status, 200);
  assert.equal(started.body.job.status, 'running');
  assert.equal(started.body.job.count, 2);
  const active = await api.request('GET', '/smtailor/admin/parts/_jobs?active=1', undefined, asView);
  assert.equal(active.body.items.length, 1);
  release!();
  const job = await waitJob(started.body.job.id);
  assert.equal(job.done, 2);
  assert.equal(job.total, 2);
  assert.match(job.message, /Wykonano dla 2 z 2/);
  assert.deepEqual((await Part.find().sort({ name: 1 }).lean()).map((p: any) => p.name), ['A ✓', 'B ✓']);
  const fromZero = await api.request('POST', '/smtailor/admin/parts/_actions/countFromZero', {}, asEdit);
  const counted = await waitJob(fromZero.body.job.id);
  assert.equal(counted.status, 'done');
  assert.equal(counted.done, 4, 'po udanym końcu licznik pokazuje wszystkie pozycje');

  hold();
  const global = await api.request('POST', '/smtailor/admin/parts/_actions/searchAll', {}, asEdit);
  await new Promise((r) => setTimeout(r, 30));
  const cancel = await api.request('POST', `/smtailor/admin/_jobs/${global.body.job.id}/cancel`, {}, asEdit);
  assert.equal(cancel.body.job.cancelRequested, true);
  release!();
  const cancelled = await waitJob(global.body.job.id, 'cancelled');
  assert.ok(cancelled.done >= 1);

  const one = await api.request('POST', `/smtailor/admin/parts/${a._id}/actions/broken`, {}, asEdit);
  const failed = await waitJob(one.body.job.id, 'failed');
  assert.doesNotMatch(failed.message, /tajny/);
  assert.equal(failed.recordTitle, 'A ✓');
  assert.deepEqual([failed.code, failed.fix], ['SERVER_ERROR', null]);
  const noKey = await api.request('POST', `/smtailor/admin/parts/${a._id}/actions/noKey`, {}, asEdit);
  const withFix = await waitJob(noKey.body.job.id, 'failed');
  assert.equal(withFix.message, 'Brak klucza eBay.');
  assert.deepEqual([withFix.code, withFix.fix], ['USER_ERROR', { target: 'env', label: 'Dodaj klucz' }]);
  const now = await api.request('POST', `/smtailor/admin/parts/${a._id}/actions/noKeyNow`, {}, asEdit);
  assert.equal(now.status, 400);
  assert.deepEqual(now.body.error, { code: 'USER_ERROR', message: 'Brak klucza eBay.', fix: { link: { resource: 'parts', filter: { title: 'A' } } } });
  // Akcja zbiorcza: wskazówka przy pierwszym rekordzie przerywa całą akcję.
  const bulkNoKey = await api.request('POST', '/smtailor/admin/parts/_actions/noKeyBulk', { ids: [String(a._id), String(b._id)] }, asEdit);
  assert.equal(bulkNoKey.status, 400);
  assert.deepEqual(bulkNoKey.body.error.fix, { target: 'env' });
  // Komunikaty przy polach działają jak wcześniej (same teksty = pola).
  assert.deepEqual(kit.userError('Popraw.', { email: 'Zły e-mail' }).toJSON(), { code: 'USER_ERROR', message: 'Popraw.', fields: { email: 'Zły e-mail' } });

  const forbidden = await api.request('POST', `/smtailor/admin/_jobs/${global.body.job.id}/cancel`, {}, asView);
  assert.equal(forbidden.status, 403);
  const audit = await api.request('GET', '/smtailor/admin/_audit?resource=parts', undefined, asEdit);
  assert.ok(audit.body.items.some((e: any) => e.op === 'action:searchAll'));
});

test('zadanie z kodu (harmonogram): widać je w panelu, postęp, przerwanie, lista trwających', async () => {
  await assert.rejects(kit.startJob('brak', { label: 'X' }, async () => {}), /nie ma zasobu/);
  let stop!: () => void;
  const gate = new Promise<void>((resolve) => (stop = resolve));
  let sawCancel = false;
  const job = await kit.startJob('parts', { label: 'Odświeżanie cen', action: 'refresh' }, async (handle, ctx) => {
    assert.equal(ctx.actor.via, 'system');
    await handle.progress(1, 3, 'Pierwsza');
    await gate;
    sawCancel = await handle.cancelled();
    return 'Gotowe.';
  });
  assert.equal(job.status, 'running');
  assert.equal(job.actor.name, 'Harmonogram');
  await new Promise((r) => setTimeout(r, 30));
  assert.deepEqual((await kit.runningJobs('parts')).map((j) => j.id), [job.id]);
  const seen = await api.request('GET', '/smtailor/admin/parts/_jobs?active=1', undefined, asView);
  assert.ok(seen.body.items.some((j: any) => j.id === job.id && j.label === 'Odświeżanie cen'));
  const denied = await api.request('POST', `/smtailor/admin/_jobs/${job.id}/cancel`, {}, asView);
  assert.equal(denied.status, 403);
  const cancel = await api.request('POST', `/smtailor/admin/_jobs/${job.id}/cancel`, {}, asEdit);
  assert.equal(cancel.body.job.cancelRequested, true);
  stop();
  const finished = await waitJob(job.id, 'cancelled');
  assert.equal(sawCancel, true);
  assert.equal(finished.action, 'refresh');
  assert.deepEqual(await kit.runningJobs('parts'), []);
});

test('marża od ceny sprzedaży: 15% z 85 zł = 100 zł; ustawienia z polem „Marża liczona”', () => {
  assert.equal(priceFromCost(8500, { margin: 15, basis: 'price' }), 10000);
  assert.equal(priceFromCost(8500, { margin: 15 }), 9775);
  assert.equal(priceFromCost(1000, { margin: 99, basis: 'price' }), 20000, 'marża od ceny najwyżej 95%');
  const def = pricingSettings({ defaults: { basis: 'price' } });
  assert.equal(def.defaults.basis, 'price');
  assert.ok(def.fields.basis.options.some((o: any) => o.value === 'price'));
  assert.equal(pricingRules({ margin: 15, basis: 'price', rounding: 'zl' }).basis, 'price');
  assert.equal(pricingRules({ margin: 15 }).basis, 'cost');
});
