import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign, type KeyObject } from 'node:crypto';
import express from 'express';
import mongoose from 'mongoose';
import type { MongoMemoryServer } from 'mongodb-memory-server';
import { smtailor, type Kit } from '../src';
import { defineEnv, secret, text } from '../src/env';
import { clearDb, models, serve, startDb, stopDb, type TestClient } from './helpers';

// Udawany SMTailor: klucze publiczne pod /api/custom-apps/keys i podpisywanie przepustek.
const { User } = models();
let db: MongoMemoryServer;
let platform: TestClient;
let api: TestClient;
let kit: Kit;
let keysRequests = 0;
const warnings: string[] = [];

const PROJECT = 'app_ekomis_test';
let current = newKey('k1');
let published: { kid: string; publicKey: KeyObject }[] = [current];

function newKey(kid: string) {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  return { kid, publicKey, privateKey };
}

function b64(value: unknown): string {
  return Buffer.from(JSON.stringify(value)).toString('base64url');
}

function pass(overrides: Record<string, unknown> = {}, key = current, header: Record<string, unknown> = {}): string {
  const now = Math.floor(Date.now() / 1000);
  const body = {
    iss: platform.url,
    aud: PROJECT,
    sub: 'u123',
    name: 'Anna Nowak',
    email: 'anna@example.com',
    level: 'edit',
    iat: now,
    exp: now + 60,
    htm: 'GET',
    htu: '/admin/users',
    biz: 'b1',
    ...overrides,
  };
  const head = b64({ alg: 'EdDSA', typ: 'JWT', kid: key.kid, ...header });
  const payload = b64(body);
  const signature = sign(null, Buffer.from(`${head}.${payload}`), key.privateKey).toString('base64url');
  return `${head}.${payload}.${signature}`;
}

function bearer(token: string) {
  return { authorization: `Bearer ${token}` };
}

before(async () => {
  db = await startDb();
  const fake = express();
  fake.get('/api/custom-apps/keys', (_req, res) => {
    keysRequests += 1;
    res.json({
      keys: published.map((k) => ({ ...(k.publicKey.export({ format: 'jwk' }) as object), kid: k.kid, use: 'sig', alg: 'EdDSA' })),
    });
  });
  platform = await serve(fake);

  const env = defineEnv(
    { EMAIL_USER: text({ from: 'client', label: 'Skrzynka' }), EMAIL_PASSWORD: secret({ from: 'client' }) },
    { source: { EMAIL_USER: 'skrzynka@example.com', EMAIL_PASSWORD: 'tajne-haslo' } },
  );
  kit = smtailor({
    name: 'Test',
    mongoose,
    express,
    env,
    smtailor: { apiUrl: platform.url, projectId: PROJECT },
    logger: { info() {}, warn: (m: string) => warnings.push(m), error() {} },
  });
  kit.defineResource('users', { model: User, fields: { nazwa: { type: 'text' }, mail: { type: 'email' } } });
  const app = express();
  app.use('/smtailor', kit.router());
  api = await serve(app);
});

after(async () => {
  await api.close();
  await platform.close();
  await stopDb(db);
});

beforeEach(async () => {
  await clearDb();
  warnings.length = 0;
});

test('capabilities zgłaszają wejście z SMTailor i projekt', async () => {
  const res = await api.request('GET', '/smtailor/capabilities');
  assert.equal(res.body.auth.smtailor, true);
  assert.equal(res.body.project, PROJECT);
});

test('przepustka „edycja”: odczyt i zmiana, w dzienniku nazwisko z SMTailor', async () => {
  const user = await User.create({ nazwa: 'Firma', mail: 'firma@example.com' });
  const me = await api.request('GET', '/smtailor/auth/me', undefined, bearer(pass({ htu: '/auth/me' })));
  assert.equal(me.status, 200);
  assert.deepEqual(me.body.actor, { id: 'smtailor:u123', name: 'Anna Nowak', email: 'anna@example.com', level: 'edit', via: 'smtailor' });

  const list = await api.request('GET', '/smtailor/admin/users', undefined, bearer(pass()));
  assert.equal(list.status, 200);
  assert.equal(list.body.items.length, 1);

  const path = `/admin/users/${user._id}`;
  const updated = await api.request('PATCH', `/smtailor${path}`, { nazwa: 'Nowa nazwa' }, bearer(pass({ htm: 'PATCH', htu: path })));
  assert.equal(updated.status, 200);

  const audit = await api.request('GET', '/smtailor/admin/_audit?resource=users', undefined, bearer(pass({ htu: '/admin/_audit' })));
  assert.equal(audit.status, 200);
  assert.equal(audit.body.items[0].actor.name, 'Anna Nowak');
  assert.equal(audit.body.items[0].actor.via, 'smtailor');
});

test('przepustka „podgląd” nie pozwala zmieniać', async () => {
  const user = await User.create({ nazwa: 'Firma', mail: 'firma@example.com' });
  const path = `/admin/users/${user._id}`;
  const res = await api.request('PATCH', `/smtailor${path}`, { nazwa: 'X' }, bearer(pass({ level: 'view', htm: 'PATCH', htu: path })));
  assert.equal(res.status, 403);
});

test('odrzucane: zły podpis, wygasła, inna aplikacja, inny wystawca, inne zapytanie, za długa, zły nagłówek', async () => {
  const other = newKey('k1');
  const now = Math.floor(Date.now() / 1000);
  const cases: [string, string][] = [
    ['zły podpis', pass({}, other)],
    ['wygasła', pass({ iat: now - 200, exp: now - 100 })],
    ['inna aplikacja', pass({ aud: 'app_inna' })],
    ['inny wystawca', pass({ iss: 'https://evil.example.com' })],
    ['inna ścieżka', pass({ htu: '/admin/_audit' })],
    ['inna metoda', pass({ htm: 'POST' })],
    ['za długa ważność', pass({ exp: now + 3600 })],
    ['nieznany poziom', pass({ level: 'root' })],
    ['inny algorytm', pass({}, current, { alg: 'HS256' })],
    ['nie przepustka', 'abc.def'],
  ];
  for (const [name, token] of cases) {
    const res = await api.request('GET', '/smtailor/admin/users', undefined, bearer(token));
    assert.equal(res.status, 401, name);
    assert.equal(res.body.error.code, 'SMTAILOR_PASS', name);
  }
  assert.ok(warnings.length >= cases.length, 'powód odrzucenia trafia do logu');
  assert.ok(warnings.every((w) => !w.includes('eyJ')), 'w logu nie ma treści przepustki');
});

test('zła przepustka nie przechodzi na ciasteczko panelu', async () => {
  const { password } = await kit.createAdmin({ email: 'owner@example.com', name: 'Owner', level: 'owner' });
  const login = await api.request('POST', '/smtailor/auth/login', { email: 'owner@example.com', password });
  const cookie = (login.headers.get('set-cookie') || '').split(';')[0];
  const res = await api.request('GET', '/smtailor/auth/me', undefined, { cookie, ...bearer('zly.token.tutaj') });
  assert.equal(res.status, 401);
});

test('nowy klucz w SMTailor: aplikacja pobiera klucze ponownie', async () => {
  const before = keysRequests;
  const rotated = newKey('k2');
  published = [current, rotated];
  // Klucz k2 jest nieznany, ale klucze pobrano niedawno: odrzucenie bez zasypywania SMTailor.
  const first = await api.request('GET', '/smtailor/admin/users', undefined, bearer(pass({}, rotated)));
  assert.equal(first.status, 401);
  assert.equal(keysRequests, before);

  // Po pobraniu nowej listy (TTL wymuszony nową instancją) klucz k2 działa.
  const fresh = smtailor({ name: 'Test2', mongoose, express, smtailor: { apiUrl: platform.url, projectId: PROJECT }, logger: { info() {}, warn() {}, error() {} } });
  fresh.defineResource('users2', { model: User, fields: { nazwa: { type: 'text' } } });
  const app = express();
  app.use('/smtailor', fresh.router());
  const client = await serve(app);
  try {
    const ok = await client.request('GET', '/smtailor/admin/users2', undefined, bearer(pass({ htu: '/admin/users2' }, rotated)));
    assert.equal(ok.status, 200);
  } finally {
    await client.close();
    published = [current];
  }
});

test('opis zmiennych dla SMTailor: nazwy i opisy, bez wartości', async () => {
  const res = await api.request('GET', '/smtailor/env', undefined, bearer(pass({ level: 'view', htu: '/env' })));
  assert.equal(res.status, 200);
  assert.deepEqual(
    res.body.items.map((i: any) => [i.name, i.from, i.secret]),
    [
      ['EMAIL_USER', 'client', false],
      ['EMAIL_PASSWORD', 'client', true],
    ],
  );
  assert.ok(!JSON.stringify(res.body).includes('tajne-haslo'));
  assert.ok(!JSON.stringify(res.body).includes('skrzynka@example.com'));
});

test('aplikacja bez SMTailor odrzuca przepustki, a adres http spoza localhost wyłącza wejście', async () => {
  const logs: string[] = [];
  const local = smtailor({ name: 'L', mongoose, express, smtailor: { apiUrl: 'http://smtailor.example.com', projectId: PROJECT }, logger: { info() {}, warn: (m: string) => logs.push(m), error() {} } });
  assert.equal(local.capabilities().auth.smtailor, false);
  assert.ok(logs.some((l) => l.includes('wejście z SMTailor wyłączone')));
  local.defineResource('users3', { model: User, fields: { nazwa: { type: 'text' } } });
  const app = express();
  app.use('/smtailor', local.router());
  const client = await serve(app);
  try {
    const res = await client.request('GET', '/smtailor/admin/users3', undefined, bearer(pass({ htu: '/admin/users3' })));
    assert.equal(res.status, 401);
    assert.equal(res.body.error.code, 'SMTAILOR_DISABLED');
  } finally {
    await client.close();
  }
});
