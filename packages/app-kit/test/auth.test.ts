import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import mongoose from 'mongoose';
import type { MongoMemoryServer } from 'mongodb-memory-server';
import { smtailor, type Kit } from '../src';
import { asEdit, asOwner, clearDb, models, serve, startDb, stopDb, testAuth, type TestClient } from './helpers';

const { User } = models();
let db: MongoMemoryServer;
let api: TestClient;
let kit: Kit;

before(async () => {
  db = await startDb();
  kit = smtailor({ name: 'Test', mongoose, express, logger: { info() {}, warn() {}, error() {} } });
  kit.defineResource('users', { model: User, fields: { nazwa: { type: 'text' }, mail: { type: 'email' } } });
  const app = express();
  app.use('/smtailor', kit.router());
  api = await serve(app);
});

after(async () => {
  await api.close();
  await stopDb(db);
});

beforeEach(clearDb);

function cookieOf(res: { headers: Headers }): string {
  const raw = res.headers.get('set-cookie') || '';
  return raw.split(';')[0];
}

async function login(email: string, password: string) {
  const res = await api.request('POST', '/smtailor/auth/login', { email, password });
  return { res, cookie: cookieOf(res) };
}

async function ownerWithOwnPassword(email = 'owner@example.com', name = 'Właściciel') {
  const { password } = await kit.createAdmin({ email, name, level: 'owner' });
  const first = await login(email, password);
  const own = 'moje-dlugie-haslo-1';
  const changed = await api.request('POST', '/smtailor/auth/password', { current: password, next: own }, { cookie: first.cookie });
  assert.equal(changed.status, 200);
  return { cookie: first.cookie, password: own };
}

test('logowanie, ciasteczko sesji, wymuszona zmiana hasła, wylogowanie', async () => {
  const { password } = await kit.createAdmin({ email: 'Ola@Example.com', name: 'Ola', level: 'edit' });
  assert.match(password, /^[A-Za-z0-9]{4}(-[A-Za-z0-9]{4}){3}$/);

  const wrong = await login('ola@example.com', 'zle-haslo');
  assert.equal(wrong.res.status, 401);
  assert.equal(wrong.res.body.error.message, 'Nieprawidłowy e-mail lub hasło.');
  const unknown = await login('nikt@example.com', 'zle-haslo');
  assert.equal(unknown.res.body.error.message, wrong.res.body.error.message, 'ten sam komunikat dla nieznanego konta');

  const { res, cookie } = await login('ola@example.com', password);
  assert.equal(res.status, 200);
  assert.equal(res.body.actor.mustChangePassword, true);
  const setCookie = res.headers.get('set-cookie')!;
  assert.match(setCookie, /^smt_admin_session=[^;]+; Path=\/smtailor; HttpOnly; SameSite=Strict; Max-Age=43200$/);

  const stored: any = await mongoose.connection.db!.collection('smtailor_sessions').findOne({});
  assert.ok(stored.tokenHash && !JSON.stringify(stored).includes(cookie.split('=')[1]), 'w bazie jest tylko skrót tokenu');

  const me = await api.request('GET', '/smtailor/auth/me', undefined, { cookie });
  assert.equal(me.body.actor.email, 'ola@example.com');
  assert.equal(me.body.app.name, 'Test');

  const blocked = await api.request('GET', '/smtailor/admin/users', undefined, { cookie });
  assert.equal(blocked.status, 403);
  assert.equal(blocked.body.error.code, 'PASSWORD_CHANGE_REQUIRED');

  const short = await api.request('POST', '/smtailor/auth/password', { current: password, next: 'krotkie' }, { cookie });
  assert.equal(short.status, 400);
  assert.ok(short.body.error.fields.next);
  const badCurrent = await api.request('POST', '/smtailor/auth/password', { current: 'zle', next: 'nowe-dlugie-haslo' }, { cookie });
  assert.equal(badCurrent.body.error.fields.current, 'Obecne hasło jest nieprawidłowe.');
  const ok = await api.request('POST', '/smtailor/auth/password', { current: password, next: 'nowe-dlugie-haslo' }, { cookie });
  assert.equal(ok.status, 200);

  assert.equal((await api.request('GET', '/smtailor/admin/users', undefined, { cookie })).status, 200);
  assert.equal((await login('ola@example.com', password)).res.status, 401, 'stare hasło przestało działać');

  const out = await api.request('POST', '/smtailor/auth/logout', {}, { cookie });
  assert.match(out.headers.get('set-cookie')!, /Max-Age=0/);
  assert.equal((await api.request('GET', '/smtailor/auth/me', undefined, { cookie })).status, 401);
});

test('ciasteczko Secure za proxy HTTPS i limit prób logowania', async () => {
  await kit.createAdmin({ email: 'limit@example.com', name: 'Limit' });
  for (let i = 0; i < 10; i++) assert.equal((await login('limit@example.com', 'zle')).res.status, 401);
  const limited = await login('limit@example.com', 'zle');
  assert.equal(limited.res.status, 429);
  const spoofed = await api.request('POST', '/smtailor/auth/login', { email: 'limit@example.com', password: 'zle' }, { 'x-forwarded-for': '10.1.2.3' });
  assert.equal(spoofed.status, 429, 'podrobiony X-Forwarded-For nie omija limitu');

  const { password } = await kit.createAdmin({ email: 'https@example.com', name: 'Https' });
  const res = await api.request('POST', '/smtailor/auth/login', { email: 'https@example.com', password }, { 'x-forwarded-proto': 'https' });
  assert.match(res.headers.get('set-cookie')!, /; Secure$/);
});

test('konta panelu: tylko owner, zaproszenie z hasłem jednorazowym, ochrona ostatniego właściciela', async () => {
  const owner = await ownerWithOwnPassword();
  const { password: editorPassword } = await kit.createAdmin({ email: 'edytor@example.com', name: 'Edytor', level: 'edit' });
  const editorLogin = await login('edytor@example.com', editorPassword);
  await api.request('POST', '/smtailor/auth/password', { current: editorPassword, next: 'haslo-edytora-1' }, { cookie: editorLogin.cookie });
  const editor = editorLogin.cookie;

  assert.equal((await api.request('GET', '/smtailor/admin/smtailor-accounts', undefined, { cookie: editor })).status, 403);
  const editorManifest = await api.request('GET', '/smtailor/admin/_manifest', undefined, { cookie: editor });
  assert.ok(!editorManifest.body.resources.some((r: any) => r.name === 'smtailor-accounts'));

  const list = await api.request('GET', '/smtailor/admin/smtailor-accounts', undefined, { cookie: owner.cookie });
  assert.deepEqual(list.body.items.map((a: any) => a.title), ['Edytor', 'Właściciel']);
  assert.ok(!JSON.stringify(list.body).includes('passwordHash'));

  const invite = await api.request(
    'POST',
    '/smtailor/admin/smtailor-accounts/_actions/invite',
    { input: { name: 'Nowa Osoba', email: 'nowa@example.com', level: 'view' } },
    { cookie: owner.cookie },
  );
  assert.equal(invite.status, 200);
  assert.equal(invite.body.secret.label, 'Hasło tymczasowe');
  const temp = invite.body.secret.value;
  assert.equal((await login('nowa@example.com', temp)).res.status, 200);
  const audit = await api.request('GET', '/smtailor/admin/_audit?resource=smtailor-accounts', undefined, { cookie: owner.cookie });
  assert.ok(!JSON.stringify(audit.body).includes(temp), 'hasła nie ma w dzienniku');
  assert.match(audit.body.items[0].message, /Dodano konto nowa@example.com \(view\)/);

  const dup = await api.request('POST', '/smtailor/admin/smtailor-accounts/_actions/invite', { input: { name: 'X', email: 'nowa@example.com', level: 'view' } }, { cookie: owner.cookie });
  assert.equal(dup.status, 409);

  const ownerId = list.body.items.find((a: any) => a.title === 'Właściciel').id;
  const self = await api.request('PATCH', `/smtailor/admin/smtailor-accounts/${ownerId}`, { level: 'edit' }, { cookie: owner.cookie });
  assert.equal(self.status, 400);
  assert.equal(self.body.error.message, 'Nie możesz odebrać uprawnień sobie samemu.');
  assert.equal((await api.request('POST', '/smtailor/admin/smtailor-accounts', { name: 'x' }, { cookie: owner.cookie })).status, 403);
  assert.equal((await api.request('DELETE', `/smtailor/admin/smtailor-accounts/${ownerId}`, undefined, { cookie: owner.cookie })).status, 403);

  const editorId = list.body.items.find((a: any) => a.title === 'Edytor').id;
  const disabled = await api.request('PATCH', `/smtailor/admin/smtailor-accounts/${editorId}`, { disabled: true }, { cookie: owner.cookie });
  assert.equal(disabled.status, 200);
  assert.equal((await api.request('GET', '/smtailor/auth/me', undefined, { cookie: editor })).status, 401, 'wyłączenie konta kończy jego sesje');
  assert.equal((await login('edytor@example.com', 'haslo-edytora-1')).res.status, 403);

  const reset = await api.request('POST', `/smtailor/admin/smtailor-accounts/${editorId}/actions/resetPassword`, {}, { cookie: owner.cookie });
  assert.equal(reset.status, 200);
  assert.ok(reset.body.secret.value);
  assert.equal(reset.body.item.item.values.mustChangePassword, true);

  // Drugi właściciel może odebrać uprawnienia pierwszemu.
  const second = await ownerWithOwnPassword('drugi@example.com', 'Drugi');
  assert.equal((await api.request('PATCH', `/smtailor/admin/smtailor-accounts/${ownerId}`, { level: 'edit' }, { cookie: second.cookie })).status, 200);
  assert.equal((await api.request('GET', '/smtailor/auth/me', undefined, { cookie: owner.cookie })).status, 401, 'zmiana poziomu kończy sesje');
});

test('osoba spoza kont panelu (np. z SMTailor) nie zdegraduje ostatniego właściciela', async () => {
  const external = smtailor({ mongoose, express, authenticate: testAuth, logger: { info() {}, warn() {}, error() {} } });
  const app = express();
  app.use('/smtailor', external.router());
  const client = await serve(app);
  try {
    const { admin } = await external.createAdmin({ email: 'jedyny@example.com', name: 'Jedyny', level: 'owner' });
    await external.createAdmin({ email: 'drugi@example.com', name: 'Drugi', level: 'owner' });
    const second = (await external.listAdmins()).find((a) => a.email === 'drugi@example.com')!;
    assert.equal((await client.request('PATCH', `/smtailor/admin/smtailor-accounts/${second.id}`, { disabled: true }, asOwner)).status, 200);
    const last = await client.request('PATCH', `/smtailor/admin/smtailor-accounts/${admin.id}`, { level: 'view' }, asOwner);
    assert.equal(last.status, 400);
    assert.match(last.body.error.message, /co najmniej jedno aktywne konto/);
    assert.equal((await client.request('GET', '/smtailor/admin/smtailor-accounts', undefined, asEdit)).status, 403);
  } finally {
    await client.close();
  }
});

test('createAdmin z konsoli: walidacja i dziennik', async () => {
  await assert.rejects(kit.createAdmin({ email: 'zly', name: 'X' }), /Podaj poprawny e-mail/);
  await assert.rejects(kit.createAdmin({ email: 'x@example.com', name: '' }), /Podaj imię i nazwisko/);
  await assert.rejects(kit.createAdmin({ email: 'x@example.com', name: 'X', level: 'boss' as any }), /Nieznany poziom/);
  const { admin } = await kit.createAdmin({ email: 'x@example.com', name: 'X' });
  assert.equal(admin.level, 'edit');
  await assert.rejects(kit.createAdmin({ email: 'X@example.com', name: 'X' }), /już istnieje/);
  const entry: any = await mongoose.connection.db!.collection('smtailor_audit').findOne({ op: 'create' });
  assert.equal(entry.actor.name, 'Konsola');
  const password = await kit.resetAdminPassword('x@example.com');
  assert.equal((await login('x@example.com', password)).res.status, 200);
});
