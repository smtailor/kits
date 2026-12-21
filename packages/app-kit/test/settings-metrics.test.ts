import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import mongoose from 'mongoose';
import type { MongoMemoryServer } from 'mongodb-memory-server';
import { smtailor, type Kit } from '../src';
import { asEdit, asOwner, asView, clearDb, models, serve, startDb, stopDb, testAuth, type TestClient } from './helpers';

const { User } = models();
let db: MongoMemoryServer;
let api: TestClient;
let kit: Kit;
let computed = 0;

before(async () => {
  db = await startDb();
  kit = smtailor({ mongoose, express, accounts: false, authenticate: testAuth, logger: { info() {}, warn() {}, error() {} } });
  kit.defineResource('users', {
    model: User,
    fields: { nazwa: { type: 'text' }, status: { type: 'select', options: ['active', 'blocked'] } },
    filters: { status: true },
  });
  kit.defineSettings('firma', {
    label: 'Dane firmy',
    fields: {
      nazwa: { type: 'text', required: true },
      telefon: { type: 'phone' },
      dniWaznosci: { type: 'number', integer: true, min: 1, max: 3650 },
      zapisyOtwarte: { type: 'toggle' },
      kluczPartnera: { type: 'text', sensitive: true },
    },
    defaults: { nazwa: 'Ekomis', dniWaznosci: 365 },
    public: ['nazwa', 'telefon'],
  });
  kit.defineSettings('system', { label: 'System', fields: { tryb: { type: 'select', options: ['normalny', 'serwis'] } }, access: { read: 'owner' } });
  kit.defineMetric('blocked', {
    label: 'Zablokowani',
    value: async () => {
      computed++;
      return User.countDocuments({ status: 'blocked' });
    },
    link: { resource: 'users', filter: { status: 'blocked' } },
    attention: true,
  });
  kit.defineMetric('broken', { label: 'Zepsuta', value: () => { throw new Error('ups'); } });
  kit.defineMetric('ownerOnly', { label: 'Tylko owner', value: () => ({ value: 7, hint: 'z ostatnich 30 dni' }), access: 'owner' });
  const app = express();
  app.use('/smtailor', kit.router());
  api = await serve(app);
});

after(async () => {
  await api.close();
  await stopDb(db);
});

beforeEach(clearDb);

test('ustawienia: wartości domyślne, zapis, walidacja, dostęp, dziennik', async () => {
  assert.deepEqual(await kit.settings('firma'), { nazwa: 'Ekomis', telefon: null, dniWaznosci: 365, zapisyOtwarte: false, kluczPartnera: null });

  const list = await api.request('GET', '/smtailor/admin/_settings', undefined, asView);
  assert.deepEqual(list.body.items.map((s: any) => s.group), ['firma']);
  assert.equal(list.body.items[0].canEdit, false);

  assert.equal((await api.request('PATCH', '/smtailor/admin/_settings/firma', { nazwa: 'X' }, asView)).status, 403);
  assert.equal((await api.request('PATCH', '/smtailor/admin/_settings/system', { tryb: 'serwis' }, asEdit)).status, 404, 'grupa niewidoczna = nie istnieje');

  const invalid = await api.request('PATCH', '/smtailor/admin/_settings/firma', { dniWaznosci: 0, nieMa: 1, telefon: 'abc' }, asEdit);
  assert.equal(invalid.status, 400);
  assert.ok(invalid.body.error.fields.dniWaznosci);
  assert.ok(invalid.body.error.fields.telefon);
  assert.equal(invalid.body.error.fields.nieMa, 'Nie ma takiego ustawienia.');

  const saved = await api.request('PATCH', '/smtailor/admin/_settings/firma', { telefon: '+48 600 100 200', dniWaznosci: '30', kluczPartnera: 'tajne' }, asEdit);
  assert.equal(saved.status, 200);
  assert.equal(saved.body.item.values.dniWaznosci, 30);
  assert.equal((await kit.settings<any>('firma')).telefon, '+48 600 100 200');

  const audit = await api.request('GET', '/smtailor/admin/_audit?resource=_settings', undefined, asEdit);
  const entry = audit.body.items[0];
  assert.equal(entry.op, 'settings');
  assert.equal(entry.recordId, 'firma');
  assert.ok(!JSON.stringify(entry).includes('tajne'), 'wartość wrażliwa zamaskowana');

  const pub = await api.request('GET', '/smtailor/public/settings');
  assert.deepEqual(pub.body, { firma: { nazwa: 'Ekomis', telefon: '+48 600 100 200' } });

  const owner = await api.request('GET', '/smtailor/admin/_manifest', undefined, asOwner);
  assert.deepEqual(owner.body.settings.map((s: any) => s.group), ['firma', 'system']);
});

test('liczby na stronie startowej: wynik, pamięć podręczna, błędy, dostęp', async () => {
  await User.create([{ nazwa: 'A', mail: 'a@example.com', status: 'blocked' }, { nazwa: 'B', mail: 'b@example.com' }]);
  const first = await api.request('GET', '/smtailor/admin/_metrics', undefined, asView);
  const byId = Object.fromEntries(first.body.items.map((m: any) => [m.id, m]));
  assert.equal(byId.blocked.value, 1);
  assert.equal(byId.blocked.attention, true);
  assert.deepEqual(byId.blocked.link, { resource: 'users', filter: { status: 'blocked' } });
  assert.equal(byId.broken.value, null);
  assert.equal(byId.broken.error, 'Nie udało się policzyć.');
  assert.equal(byId.ownerOnly, undefined);

  await User.create({ nazwa: 'C', mail: 'c@example.com', status: 'blocked' });
  const again = await api.request('GET', '/smtailor/admin/_metrics', undefined, asView);
  assert.equal(again.body.items.find((m: any) => m.id === 'blocked').value, 1, 'wynik z pamięci (ttl 60 s)');
  assert.equal(computed, 1);

  const owner = await api.request('GET', '/smtailor/admin/_metrics', undefined, asOwner);
  const ownerOnly = owner.body.items.find((m: any) => m.id === 'ownerOnly');
  assert.deepEqual([ownerOnly.value, ownerOnly.hint], [7, 'z ostatnich 30 dni']);
});

test('błędne definicje ustawień i liczb', () => {
  const bad = smtailor({ mongoose, express, accounts: false, logger: { info() {}, warn() {}, error() {} } });
  bad.defineSettings('zła nazwa', { label: 'X', fields: { a: { type: 'ref', resource: 'users' } }, public: ['b'], defaults: { a: 1, c: 2 } });
  bad.defineSettings('ok', { label: 'Ok', fields: { n: { type: 'number', min: 5 } }, defaults: { n: 1 } });
  bad.defineMetric('m', { label: 'M', value: () => 1, link: { resource: 'nieMa' } });
  const text = bad.check().errors.join('\n');
  assert.match(text, /settings\.zła nazwa: nazwa grupy/);
  assert.match(text, /settings\.zła nazwa\.a: w ustawieniach nie ma pól typu ref/);
  assert.match(text, /settings\.zła nazwa\.public: nie ma pola „b”/);
  assert.match(text, /settings\.zła nazwa\.defaults: nie ma pola „c”/);
  assert.match(text, /settings\.ok\.defaults\.n: /);
  assert.match(text, /metrics\.m\.link: nie ma zasobu „nieMa”/);
});
