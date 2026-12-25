import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import mongoose from 'mongoose';
import type { MongoMemoryServer } from 'mongodb-memory-server';
import { smtailor } from '../src';
import { asEdit, asOwner, asView, clearDb, models, serve, startDb, stopDb, testAuth, type TestClient } from './helpers';

const { User, Vehicle } = models();
let db: MongoMemoryServer;
let api: TestClient;
let calls: string[] = [];
let hintCalls: { values: Record<string, unknown>; record: string | null }[] = [];

before(async () => {
  db = await startDb();
  const kit = smtailor({ name: 'Test', mongoose, express, accounts: false, authenticate: testAuth, logger: { info() {}, warn() {}, error() {} } });

  kit.defineResource('users', {
    model: User,
    label: { one: 'Użytkownik', many: 'Użytkownicy' },
    title: (u) => u.nazwa || u.mail,
    fields: {
      nazwa: { type: 'text', required: true },
      mail: { type: 'email', required: true, createOnly: true },
      status: { type: 'select', options: { active: 'Aktywny', blocked: 'Zablokowany' }, readOnly: true },
      blockedReason: { type: 'textarea', readOnly: true },
      data_waznosci: { type: 'date' },
    },
    search: ['nazwa', 'mail'],
    filters: { status: true, data_waznosci: true },
    list: { columns: ['nazwa', 'mail', 'status'], sort: 'nazwa' },
    actions: {
      block: {
        label: 'Zablokuj',
        input: { reason: { type: 'text', required: true, label: 'Powód' } },
        bulk: true,
        visible: (u) => u.status !== 'blocked',
        run: async (u: any, input, ctx) => {
          u.status = 'blocked';
          u.blockedReason = input.reason;
          await u.save();
          ctx.log(`powód: ${input.reason}`);
          return 'Zablokowano.';
        },
      },
      sendCode: {
        label: 'Kod jednorazowy',
        run: () => ({ message: 'Kod gotowy.', secret: { label: 'Kod', value: 'ABC-123' } }),
      },
      invite: {
        label: 'Zaproś',
        global: true,
        level: 'owner',
        input: { mail: { type: 'email', required: true } },
        run: async (_r, input) => {
          await User.create({ mail: input.mail, nazwa: 'Zaproszony' });
          return `Zaproszono ${input.mail}.`;
        },
      },
    },
  });

  kit.defineResource('vehicles', {
    model: Vehicle,
    softDelete: 'deletedAt',
    defaults: (ctx) => ({ model: ctx.actor.level === 'owner' ? 'Model właściciela' : 'Nieznany' }),
    title: (v) => `${v.marka} ${v.model}`,
    fields: {
      marka: { type: 'text', required: true },
      model: { type: 'text' },
      rocznik: { type: 'text', pattern: /^\d{4}$/, patternMessage: 'Podaj rok, np. 2019.' },
      numerVin: { type: 'text', sensitive: true },
      'masy.opony': { type: 'number', min: 0, label: 'Opony (kg)' },
      idusera: { type: 'ref', resource: 'users', required: true },
    },
    search: ['marka', 'model', 'numerVin'],
    filters: { idusera: true, 'masy.opony': true, bezVin: { label: 'Bez VIN', where: { numerVin: { $in: [null, ''] } } } },
    access: { delete: 'owner' },
    // Podpowiedzi na żywo: właściciel pojazdu i masa opon z tego, co jest wpisane w formularzu.
    hints: async (values, _ctx, record) => {
      hintCalls.push({ values, record: record ? String(record._id) : null });
      if (values.marka === 'Wybuch') throw new Error('bum');
      const owner = values.idusera ? await User.findById(String(values.idusera)).lean<{ nazwa: string }>() : null;
      return {
        idusera: owner ? `Właściciel: ${owner.nazwa}` : null,
        'masy.opony': typeof values['masy.opony'] === 'number' ? `  ${values['masy.opony']} kg\n opon ` : undefined,
        numerVin: 'x'.repeat(400),
        nieMa: 'pole spoza opisu',
        model: 42 as unknown as string,
      };
    },
    hooks: {
      beforeSave: (changes) => {
        calls.push('beforeSave');
        if (changes.marka === 'Zakazana') throw kit.userError('Tej marki nie przyjmujemy.', { marka: 'Niedozwolona marka.' });
      },
      afterSave: (_r, _c, info) => {
        calls.push(info.created ? 'afterSave:create' : 'afterSave:update');
      },
      afterDelete: () => {
        calls.push('afterDelete');
      },
    },
  });

  const app = express();
  app.use('/smtailor', kit.router());
  api = await serve(app);
});

after(async () => {
  await api.close();
  await stopDb(db);
});

beforeEach(async () => {
  calls = [];
  hintCalls = [];
  await clearDb();
});

async function seed() {
  const anna = await User.create({ nazwa: 'Anna Nowak', mail: 'anna@example.com', data_waznosci: new Date('2027-03-01') });
  const jan = await User.create({ nazwa: 'Jan Kowalski', mail: 'jan@example.com', status: 'blocked', data_waznosci: new Date('2026-01-15') });
  const v1 = await Vehicle.create({ idusera: String(anna._id), marka: 'Skoda', model: 'Octavia', rocznik: '2019', numerVin: 'VIN-1', masy: { opony: 30 } });
  const v2 = await Vehicle.create({ idusera: String(anna._id), marka: 'Fiat', model: 'Panda', rocznik: '2008', masy: { opony: 20 } });
  const v3 = await Vehicle.create({ idusera: String(jan._id), marka: 'Skoda', model: 'Fabia', rocznik: '2012', masy: { opony: 25 }, deletedAt: new Date() });
  return { anna, jan, v1, v2, v3 };
}

test('bez logowania 401, bez nagłówka CSRF 403', async () => {
  assert.equal((await api.request('GET', '/smtailor/admin/users')).status, 401);
  const res = await api.request('POST', '/smtailor/admin/users', { nazwa: 'x' }, { ...asEdit, 'x-smtailor-admin': '0' });
  assert.equal(res.status, 403);
  assert.equal(res.body.error.code, 'CSRF');
});

test('capabilities i manifest', async () => {
  const caps = await api.request('GET', '/smtailor/capabilities');
  assert.equal(caps.body.contract, 'smtailor.admin/1');
  assert.equal(caps.body.app.name, 'Test');

  const view = await api.request('GET', '/smtailor/admin/_manifest', undefined, asView);
  const users = view.body.resources.find((r: any) => r.name === 'users');
  assert.deepEqual(users.columns, ['nazwa', 'mail', 'status']);
  assert.equal(users.can.create, false);
  assert.deepEqual(
    users.actions.map((a: any) => a.name),
    ['block', 'sendCode'],
    'akcja globalna „invite” (owner) jest ukryta dla poziomu view',
  );
  const vehicles = view.body.resources.find((r: any) => r.name === 'vehicles');
  assert.equal(vehicles.trash, true);
  // Znacznik podpowiedzi na żywo ma tylko zasób, który je liczy.
  assert.equal(vehicles.hints, true);
  assert.equal('hints' in users, false);
  assert.deepEqual(vehicles.fields.find((f: any) => f.key === 'rocznik').pattern, { source: '^\\d{4}$', flags: '' });
  // Wartości startowe nowego rekordu idą do panelu przy polach (formularz „Dodaj” je pokazuje).
  assert.equal(vehicles.fields.find((f: any) => f.key === 'model').default, 'Nieznany');
  assert.equal(vehicles.fields.find((f: any) => f.key === 'marka').default, undefined);

  const owner = await api.request('GET', '/smtailor/admin/_manifest', undefined, asOwner);
  assert.ok(owner.body.resources.find((r: any) => r.name === 'users').actions.some((a: any) => a.name === 'invite'));
  assert.equal(owner.body.resources.find((r: any) => r.name === 'vehicles').fields.find((f: any) => f.key === 'model').default, 'Model właściciela');
});

test('lista: sortowanie, stronicowanie, wyszukiwanie, filtry, odnośniki', async () => {
  const { anna, v1, v2 } = await seed();

  const all = await api.request('GET', '/smtailor/admin/users', undefined, asView);
  assert.equal(all.status, 200);
  assert.deepEqual(all.body.items.map((u: any) => u.title), ['Anna Nowak', 'Jan Kowalski']);
  assert.equal(all.body.items[0].values.data_waznosci, '2027-03-01');
  assert.equal('password' in all.body.items[0].values, false);

  const page2 = await api.request('GET', '/smtailor/admin/users?pageSize=1&page=2&sort=-nazwa', undefined, asView);
  assert.equal(page2.body.total, 2);
  assert.deepEqual(page2.body.items.map((u: any) => u.title), ['Anna Nowak']);

  const search = await api.request('GET', '/smtailor/admin/users?q=kowal', undefined, asView);
  assert.deepEqual(search.body.items.map((u: any) => u.title), ['Jan Kowalski']);

  const byId = await api.request('GET', `/smtailor/admin/users?q=${anna._id}`, undefined, asView);
  assert.deepEqual(byId.body.items.map((u: any) => u.title), ['Anna Nowak']);

  const blocked = await api.request('GET', '/smtailor/admin/users?filter[status]=blocked', undefined, asView);
  assert.deepEqual(blocked.body.items.map((u: any) => u.title), ['Jan Kowalski']);

  const valid = await api.request('GET', '/smtailor/admin/users?filter[data_waznosci][gte]=2026-12-01', undefined, asView);
  assert.deepEqual(valid.body.items.map((u: any) => u.title), ['Anna Nowak']);

  const vehicles = await api.request('GET', `/smtailor/admin/vehicles?filter[idusera]=${anna._id}&sort=marka`, undefined, asView);
  assert.deepEqual(vehicles.body.items.map((v: any) => v.id), [String(v2._id), String(v1._id)]);
  assert.equal(vehicles.body.refs.users[String(anna._id)], 'Anna Nowak');
  assert.equal(vehicles.body.items[1].values['masy.opony'], 30);

  const heavy = await api.request('GET', '/smtailor/admin/vehicles?filter[masy.opony][gt]=25', undefined, asView);
  assert.deepEqual(heavy.body.items.map((v: any) => v.title), ['Skoda Octavia']);

  const noVin = await api.request('GET', '/smtailor/admin/vehicles?filter[bezVin]=1', undefined, asView);
  assert.deepEqual(noVin.body.items.map((v: any) => v.title), ['Fiat Panda']);

  const bad = await api.request('GET', '/smtailor/admin/vehicles?filter[nieMa]=1&filter[masy.opony][gt]=dużo', undefined, asView);
  assert.equal(bad.status, 400);
  assert.equal(bad.body.error.fields.nieMa, 'Nieznany filtr.');
  assert.ok(bad.body.error.fields['masy.opony']);
});

test('kosz: lista, przywracanie, usuwanie tylko dla owner', async () => {
  const { v1, v3 } = await seed();
  const active = await api.request('GET', '/smtailor/admin/vehicles', undefined, asView);
  assert.equal(active.body.total, 2);
  const trash = await api.request('GET', '/smtailor/admin/vehicles?view=trash', undefined, asView);
  assert.deepEqual(trash.body.items.map((v: any) => v.id), [String(v3._id)]);
  assert.equal(trash.body.items[0].deleted, true);

  const noTrash = await api.request('GET', '/smtailor/admin/users?view=trash', undefined, asView);
  assert.equal(noTrash.status, 400);

  const detail = await api.request('GET', `/smtailor/admin/vehicles/${v3._id}`, undefined, asOwner);
  assert.deepEqual(detail.body.actions, ['restore']);
  assert.deepEqual(detail.body.can, { update: false, delete: false });
  const editorDetail = await api.request('GET', `/smtailor/admin/vehicles/${v3._id}`, undefined, asEdit);
  assert.deepEqual(editorDetail.body.actions, [], 'przywracanie wymaga tego samego poziomu co usuwanie');
  assert.equal((await api.request('POST', `/smtailor/admin/vehicles/${v3._id}/actions/restore`, {}, asEdit)).status, 403);

  const edit = await api.request('PATCH', `/smtailor/admin/vehicles/${v3._id}`, { model: 'Rapid' }, asEdit);
  assert.equal(edit.status, 409);

  const restored = await api.request('POST', `/smtailor/admin/vehicles/${v3._id}/actions/restore`, {}, asOwner);
  assert.equal(restored.status, 200);
  assert.equal(restored.body.item.item.deleted, false);

  assert.equal((await api.request('DELETE', `/smtailor/admin/vehicles/${v1._id}`, undefined, asEdit)).status, 403);
  const removed = await api.request('DELETE', `/smtailor/admin/vehicles/${v1._id}`, undefined, asOwner);
  assert.deepEqual(removed.body, { ok: true, trashed: true });
  assert.ok((await Vehicle.findById(v1._id).lean() as any).deletedAt, 'rekord jest w koszu, nie skasowany');
  assert.ok(calls.includes('afterDelete'));

  const audit = await api.request('GET', `/smtailor/admin/_audit?resource=vehicles&recordId=${v1._id}`, undefined, asView);
  assert.deepEqual(audit.body.items.map((e: any) => e.op), ['trash']);
  const restoreAudit = await api.request('GET', `/smtailor/admin/_audit?resource=vehicles&recordId=${v3._id}`, undefined, asView);
  assert.equal(restoreAudit.body.items[0].op, 'restore');
});

test('edycja: walidacja pól, readOnly, createOnly, hooki, dziennik', async () => {
  const { anna, v1 } = await seed();

  const viewer = await api.request('PATCH', `/smtailor/admin/vehicles/${v1._id}`, { model: 'RS' }, asView);
  assert.equal(viewer.status, 403);

  const invalid = await api.request(
    'PATCH',
    `/smtailor/admin/vehicles/${v1._id}`,
    { rocznik: '19', 'masy.opony': -5, idusera: '64b000000000000000000000', kolor: 'zielony' },
    asEdit,
  );
  assert.equal(invalid.status, 400);
  assert.equal(invalid.body.error.code, 'VALIDATION');
  assert.equal(invalid.body.error.fields.rocznik, 'Podaj rok, np. 2019.');
  assert.ok(invalid.body.error.fields['masy.opony']);
  assert.equal(invalid.body.error.fields.idusera, 'Nie ma takiego rekordu.');
  assert.equal(invalid.body.error.fields.kolor, 'Tego pola nie można zmienić.');

  const readOnly = await api.request('PATCH', `/smtailor/admin/users/${anna._id}`, { status: 'blocked', mail: 'x@example.com' }, asEdit);
  assert.equal(readOnly.body.error.fields.status, 'To pole jest tylko do odczytu.');
  assert.equal(readOnly.body.error.fields.mail, 'To pole można ustawić tylko przy dodawaniu.');

  const hookError = await api.request('PATCH', `/smtailor/admin/vehicles/${v1._id}`, { marka: 'Zakazana' }, asEdit);
  assert.equal(hookError.status, 400);
  assert.equal(hookError.body.error.message, 'Tej marki nie przyjmujemy.');
  assert.equal(hookError.body.error.fields.marka, 'Niedozwolona marka.');

  const ok = await api.request('PATCH', `/smtailor/admin/vehicles/${v1._id}`, { model: 'Octavia RS', 'masy.opony': 32.5, numerVin: 'VIN-2' }, asEdit);
  assert.equal(ok.status, 200);
  assert.equal(ok.body.item.title, 'Skoda Octavia RS');
  assert.equal(ok.body.item.values['masy.opony'], 32.5);
  const stored: any = await Vehicle.findById(v1._id).lean();
  assert.equal(stored.masy.opony, 32.5);
  assert.equal(stored.idusera, String(anna._id), 'pole ref zapisane tekstem zostaje tekstem');
  assert.deepEqual(calls, ['beforeSave', 'beforeSave', 'afterSave:update']);

  const audit = await api.request('GET', `/smtailor/admin/_audit?resource=vehicles&recordId=${v1._id}`, undefined, asView);
  const entry = audit.body.items[0];
  assert.equal(entry.op, 'update');
  assert.equal(entry.actor.name, 'Tester');
  const byField = Object.fromEntries(entry.changes.map((c: any) => [c.field, c]));
  assert.deepEqual([byField.model.before, byField.model.after], ['Octavia', 'Octavia RS']);
  assert.deepEqual([byField.numerVin.before, byField.numerVin.after], ['••••', '••••'], 'pola wrażliwe są maskowane');
  assert.deepEqual(Object.keys(byField).sort(), ['masy.opony', 'model', 'numerVin']);

  const same = await api.request('PATCH', `/smtailor/admin/vehicles/${v1._id}`, { model: 'Octavia RS' }, asEdit);
  assert.equal(same.status, 200);
  const after = await api.request('GET', `/smtailor/admin/_audit?resource=vehicles&recordId=${v1._id}`, undefined, asView);
  assert.equal(after.body.total, 1, 'zapis bez zmian nie tworzy wpisu');

  assert.equal((await api.request('GET', '/smtailor/admin/_audit', undefined, asView)).status, 403);
  assert.equal((await api.request('GET', '/smtailor/admin/_audit', undefined, asEdit)).status, 200);
});

test('dodawanie: wymagane pola, domyślne wartości modelu, unikalność', async () => {
  const { anna } = await seed();
  const missing = await api.request('POST', '/smtailor/admin/vehicles', { model: 'Yaris' }, asEdit);
  assert.equal(missing.status, 400);
  assert.equal(missing.body.error.fields.marka, 'To pole jest wymagane.');
  assert.equal(missing.body.error.fields.idusera, 'To pole jest wymagane.');

  const created = await api.request('POST', '/smtailor/admin/vehicles', { marka: 'Toyota', model: 'Yaris', idusera: String(anna._id) }, asEdit);
  assert.equal(created.status, 200);
  assert.equal(created.body.item.title, 'Toyota Yaris');
  assert.equal(created.body.refs.users[String(anna._id)], 'Anna Nowak');
  assert.deepEqual(calls, ['beforeSave', 'afterSave:create']);
  const stored: any = await Vehicle.findById(created.body.item.id).lean();
  assert.equal(stored.deletedAt, null);
  assert.equal(stored.masy.opony, 0, 'domyślne wartości z modelu działają');

  const dup = await api.request('POST', '/smtailor/admin/users', { nazwa: 'Druga Anna', mail: 'ANNA@example.com' }, asEdit);
  assert.equal(dup.status, 409);
  assert.equal(dup.body.error.fields.mail, 'Taka wartość już istnieje.');

  const badMail = await api.request('POST', '/smtailor/admin/users', { nazwa: 'X', mail: 'nie-mail' }, asEdit);
  assert.equal(badMail.status, 400);
  assert.ok(badMail.body.error.fields.mail);

  assert.equal((await api.request('POST', '/smtailor/admin/users', { nazwa: 'X', mail: 'x@example.com' }, asView)).status, 403);
});

test('akcje: na rekordzie, zbiorczo, globalnie, z wartością jednorazową', async () => {
  const { anna, jan } = await seed();

  const noInput = await api.request('POST', `/smtailor/admin/users/${anna._id}/actions/block`, {}, asEdit);
  assert.equal(noInput.status, 400);
  assert.equal(noInput.body.error.fields.reason, 'To pole jest wymagane.');

  const hidden = await api.request('POST', `/smtailor/admin/users/${jan._id}/actions/block`, { input: { reason: 'x' } }, asEdit);
  assert.equal(hidden.status, 403, 'akcja niewidoczna dla zablokowanego');

  const viewer = await api.request('POST', `/smtailor/admin/users/${anna._id}/actions/block`, { input: { reason: 'x' } }, asView);
  assert.equal(viewer.status, 403);

  const blocked = await api.request('POST', `/smtailor/admin/users/${anna._id}/actions/block`, { input: { reason: 'Spam' } }, asEdit);
  assert.equal(blocked.status, 200);
  assert.equal(blocked.body.message, 'Zablokowano.');
  assert.equal(blocked.body.item.item.values.status, 'blocked');
  assert.deepEqual(blocked.body.item.actions, ['sendCode']);

  const audit = await api.request('GET', `/smtailor/admin/_audit?resource=users&recordId=${anna._id}`, undefined, asView);
  assert.equal(audit.body.items[0].op, 'action:block');
  assert.match(audit.body.items[0].message, /powód: Spam/);
  assert.ok(audit.body.items[0].changes.some((c: any) => c.field === 'status' && c.after === 'blocked'));

  const secret = await api.request('POST', `/smtailor/admin/users/${anna._id}/actions/sendCode`, {}, asEdit);
  assert.deepEqual(secret.body.secret, { label: 'Kod', value: 'ABC-123' });
  const secretAudit = await api.request('GET', `/smtailor/admin/_audit?resource=users&recordId=${anna._id}`, undefined, asView);
  assert.doesNotMatch(JSON.stringify(secretAudit.body), /ABC-123/, 'wartość jednorazowa nie trafia do dziennika');

  await User.updateOne({ _id: anna._id }, { status: 'active' });
  const bulk = await api.request('POST', '/smtailor/admin/users/_actions/block', { ids: [String(anna._id), String(jan._id), 'zly-id'], input: { reason: 'Porządki' } }, asEdit);
  assert.equal(bulk.status, 200);
  assert.equal(bulk.body.message, 'Wykonano dla 1 z 3.');
  assert.equal(bulk.body.failed.length, 2);

  const notBulk = await api.request('POST', '/smtailor/admin/users/_actions/sendCode', { ids: [String(anna._id)] }, asEdit);
  assert.equal(notBulk.status, 400);

  assert.equal((await api.request('POST', '/smtailor/admin/users/_actions/invite', { input: { mail: 'nowy@example.com' } }, asEdit)).status, 403);
  const invited = await api.request('POST', '/smtailor/admin/users/_actions/invite', { input: { mail: 'nowy@example.com' } }, asOwner);
  assert.equal(invited.status, 200);
  assert.equal(invited.body.message, 'Zaproszono nowy@example.com.');
  assert.ok(await User.exists({ mail: 'nowy@example.com' }));

  assert.equal((await api.request('POST', `/smtailor/admin/users/${anna._id}/actions/invite`, {}, asOwner)).status, 400);
  assert.equal((await api.request('POST', `/smtailor/admin/users/${anna._id}/actions/nieMa`, {}, asOwner)).status, 404);
});

test('wybór rekordu (lookup) i nieznane adresy', async () => {
  const { anna } = await seed();
  const lookup = await api.request('GET', '/smtailor/admin/users/_lookup?q=ann', undefined, asView);
  assert.deepEqual(lookup.body.items, [{ id: String(anna._id), title: 'Anna Nowak' }]);
  const byIds = await api.request('GET', `/smtailor/admin/users/_lookup?ids=${anna._id}`, undefined, asView);
  assert.equal(byIds.body.items.length, 1);

  assert.equal((await api.request('GET', '/smtailor/admin/nieMa', undefined, asView)).status, 404);
  assert.equal((await api.request('GET', '/smtailor/admin/users/zly-id', undefined, asView)).status, 404);
  assert.equal((await api.request('GET', '/smtailor/admin/users/64b000000000000000000000', undefined, asView)).status, 404);
  const bad = await fetch(`${api.url}/smtailor/admin/users`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-smtailor-admin': '1', ...asEdit }, body: '{zły' });
  assert.equal(bad.status, 400);
});

test('podpowiedzi formularza: szkic, uprawnienia, tylko znane pola, błąd funkcji nie psuje formularza', async () => {
  const { anna, v1, v3 } = await seed();
  const path = '/smtailor/admin/vehicles/_hints';

  // Nowy rekord: szkic bez sprawdzania „wymagane” — puste pole to null, a złej wartości nie ma w szkicu.
  const draft = await api.request('POST', path, { values: { idusera: String(anna._id), 'masy.opony': '30', marka: '', rocznik: 'dawno', nieznane: 1 } }, asEdit);
  assert.equal(draft.status, 200);
  assert.deepEqual(hintCalls[0], { values: { idusera: String(anna._id), 'masy.opony': 30, marka: null }, record: null });
  assert.equal(draft.body.hints.idusera, 'Właściciel: Anna Nowak');
  assert.equal(draft.body.hints['masy.opony'], '30 kg opon', 'białe znaki są porządkowane');
  assert.equal(draft.body.hints.numerVin.length, 300, 'tekst jest przycinany');
  assert.deepEqual(Object.keys(draft.body.hints).sort(), ['idusera', 'masy.opony', 'numerVin'], 'tylko pola z opisu i tylko teksty');

  // Edycja: funkcja dostaje zapisany rekord; rekord z kosza i nieznany rekord nie dają podpowiedzi.
  const edit = await api.request('POST', path, { values: { marka: 'Skoda' }, id: String(v1._id) }, asEdit);
  assert.equal(edit.status, 200);
  assert.deepEqual(hintCalls[1], { values: { marka: 'Skoda' }, record: String(v1._id) });
  assert.equal((await api.request('POST', path, { values: {}, id: String(v3._id) }, asEdit)).status, 403);
  assert.equal((await api.request('POST', path, { values: {}, id: '64b000000000000000000000' }, asEdit)).status, 404);

  // Uprawnienia jak do formularza.
  assert.equal((await api.request('POST', path, { values: {} }, asView)).status, 403);
  assert.equal((await api.request('POST', path, { values: {} })).status, 401);

  // Błąd funkcji aplikacji: formularz działa dalej, bez podpowiedzi.
  const realError = console.error;
  const logged: unknown[] = [];
  console.error = (...args: unknown[]) => void logged.push(args);
  try {
    const broken = await api.request('POST', path, { values: { marka: 'Wybuch' } }, asEdit);
    assert.equal(broken.status, 200);
    assert.deepEqual(broken.body, { hints: {} });
  } finally {
    console.error = realError;
  }
  assert.equal(logged.length, 1);

  // Zasób bez `hints` i zła treść zapytania.
  assert.deepEqual((await api.request('POST', '/smtailor/admin/users/_hints', { values: { nazwa: 'Ala' } }, asOwner)).body, { hints: {} });
  assert.deepEqual((await api.request('POST', path, { values: 'tekst' }, asEdit)).body.hints.numerVin.length, 300);
});
