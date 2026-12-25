import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import mongoose from 'mongoose';
import { smtailor } from '../src';
import { serve, type TestClient } from './helpers';

// Udawany SMTailor: publiczne trasy formularzy aplikacji (/api/public/forms/app/:appId/:formId…) z zapisem zapytań.
const PROJECT = '64d0000000000000000000aa';
const FORM = '64d000000000000000000001';
const MISSING = '64d000000000000000000002';
const quiet = { info() {}, warn() {}, error() {} };
let platform: TestClient;
let api: TestClient;
let parsedApi: TestClient;
const calls: { method: string; path: string; type: string; ip?: string; agent?: string; key?: string; body: string }[] = [];

before(async () => {
  const fake = express();
  fake.use(express.raw({ type: () => true, limit: '5mb' }));
  fake.use('/api/public/forms/app', (req, res) => {
    calls.push({
      method: req.method,
      path: req.path,
      type: String(req.get('content-type') || ''),
      ip: req.get('x-forms-client-ip'),
      agent: req.get('x-forms-user-agent'),
      key: req.get('authorization'),
      body: Buffer.isBuffer(req.body) ? req.body.toString('utf8') : '',
    });
    if (!req.path.startsWith(`/${PROJECT}/`)) return res.status(404).json({ message: 'Ten formularz jest niedostępny.', code: 'FORM_NOT_FOUND' });
    if (req.path.includes(MISSING)) return res.status(404).json({ message: 'Ten formularz jest niedostępny.', code: 'FORM_NOT_FOUND' });
    if (req.method === 'GET' && req.path === `/${PROJECT}/${FORM}`) return res.json({ form: { id: FORM, name: 'Kontakt', fields: [{ key: 'email', type: 'email', label: 'E-mail' }], submitLabel: 'Wyślij' } });
    if (req.method === 'GET' && req.path === `/${PROJECT}/${FORM}/token`) return res.json({ token: 't1' });
    if (req.method === 'POST' && req.path === `/${PROJECT}/${FORM}/submit`) {
      if (req.body.toString('utf8').includes('"zly"')) return res.status(400).json({ message: 'Popraw zaznaczone pola.', code: 'VALIDATION', errors: { email: 'Podaj adres e-mail.' } });
      return res.json({ ok: true, message: 'Dziękujemy.' });
    }
    return res.status(404).json({ message: 'Nie ma takiej trasy.' });
  });
  fake.get('/zepsute', (_req, res) => res.type('html').send('<html>błąd</html>'));
  platform = await serve(fake);

  const kit = smtailor({ name: 'Sklep', mongoose, express, accounts: false, smtailor: false, shop: false, forms: { apiUrl: platform.url, projectId: PROJECT }, logger: quiet });
  assert.deepEqual(kit.capabilities().forms, { connected: true });
  const app = express();
  app.use('/api/forms', kit.forms.router({ clientIp: () => '203.0.113.7' }));
  api = await serve(app);

  // Aplikacja z własnym `express.json()` przed routerem (treść JSON jest już odczytana).
  const parsed = express();
  parsed.use(express.json());
  parsed.use('/api/forms', kit.forms.router({ clientIp: () => '203.0.113.8' }));
  parsedApi = await serve(parsed);
});

after(async () => {
  await Promise.all([platform.close(), api.close(), parsedApi.close()]);
});

beforeEach(() => {
  calls.length = 0;
});

test('definicja i token: zapytanie idzie do SMTailor z identyfikatorem aplikacji i adresem odwiedzającego', async () => {
  const definition = await fetch(`${api.url}/api/forms/${FORM}`, { headers: { 'user-agent': 'Przegladarka/1.0' } });
  assert.equal(definition.status, 200);
  assert.equal(definition.headers.get('cache-control'), 'public, max-age=60');
  assert.equal((await definition.json()).form.name, 'Kontakt');
  assert.deepEqual(calls[0], { method: 'GET', path: `/${PROJECT}/${FORM}`, type: '', ip: '203.0.113.7', agent: 'Przegladarka/1.0', key: undefined, body: '' });

  const token = await fetch(`${api.url}/api/forms/${FORM}/token`);
  assert.equal(token.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await token.json(), { token: 't1' });
  assert.equal(calls[1].path, `/${PROJECT}/${FORM}/token`);
});

test('zgłoszenie JSON: treść bez zmian, odpowiedź i błędy pól wracają do przeglądarki', async () => {
  const payload = JSON.stringify({ values: { email: 'ala@example.com' }, token: 't1', hp: '', page: '/kontakt' });
  const sent = await fetch(`${api.url}/api/forms/${FORM}/submit`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: payload });
  assert.equal(sent.status, 200);
  assert.equal(sent.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await sent.json(), { ok: true, message: 'Dziękujemy.' });
  assert.equal(calls[0].method, 'POST');
  assert.equal(calls[0].type, 'application/json');
  assert.equal(calls[0].body, payload);
  assert.equal(calls[0].ip, '203.0.113.7');

  const wrong = await fetch(`${api.url}/api/forms/${FORM}/submit`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ values: { email: 'zly' } }) });
  assert.equal(wrong.status, 400);
  assert.deepEqual(await wrong.json(), { message: 'Popraw zaznaczone pola.', code: 'VALIDATION', errors: { email: 'Podaj adres e-mail.' } });

  // Treść odczytana wcześniej przez `express.json()` aplikacji też dociera.
  const again = await fetch(`${parsedApi.url}/api/forms/${FORM}/submit`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: payload });
  assert.equal(again.status, 200);
  assert.deepEqual(JSON.parse(calls[2].body), JSON.parse(payload));
  assert.equal(calls[2].ip, '203.0.113.8');
});

test('zgłoszenie z załącznikiem: multipart przechodzi bez zmian (także za `express.json()` aplikacji)', async () => {
  for (const target of [api, parsedApi]) {
    calls.length = 0;
    const body = new FormData();
    body.append('payload', JSON.stringify({ values: { email: 'ala@example.com' }, token: 't1' }));
    body.append('file:cv', new Blob(['tresc pliku'], { type: 'text/plain' }), 'cv.txt');
    const sent = await fetch(`${target.url}/api/forms/${FORM}/submit`, { method: 'POST', body });
    assert.equal(sent.status, 200);
    assert.match(calls[0].type, /^multipart\/form-data; boundary=/);
    assert.ok(calls[0].body.includes('name="file:cv"; filename="cv.txt"'));
    assert.ok(calls[0].body.includes('tresc pliku'));
    assert.ok(calls[0].body.includes('"token":"t1"'));
  }
});

test('zły identyfikator nie wychodzi do SMTailor; brak formularza i awaria SMTailor mają czytelną odpowiedź', async () => {
  const bad = await fetch(`${api.url}/api/forms/..%2Fsecret/token`);
  assert.equal(bad.status, 404);
  assert.equal(calls.length, 0);

  const missing = await fetch(`${api.url}/api/forms/${MISSING}`);
  assert.equal(missing.status, 404);
  assert.equal(missing.headers.get('cache-control'), 'no-store');
  assert.equal((await missing.json()).code, 'FORM_NOT_FOUND');

  // SMTailor odpowiada czymś, co nie jest JSON-em, albo nie odpowiada wcale.
  for (const apiUrl of [`${platform.url}/zepsute`, 'http://127.0.0.1:1']) {
    const kit = smtailor({ name: 'Awaria', mongoose, express, accounts: false, smtailor: false, shop: false, forms: { apiUrl, projectId: PROJECT }, logger: quiet });
    const app = express();
    app.use('/api/forms', kit.forms.router());
    const broken = await serve(app);
    const response = await fetch(`${broken.url}/api/forms/${FORM}/token`);
    assert.equal(response.status, 502);
    assert.deepEqual(await response.json(), { code: 'FORMS_UNAVAILABLE', message: 'Formularz chwilowo nie działa.' });
    await broken.close();
  }
});

test('aplikacja bez adresu SMTailor albo identyfikatora: 503 i jedno ostrzeżenie w logach', async () => {
  const warnings: string[] = [];
  const saved = { url: process.env.SMTAILOR_API_URL, id: process.env.SMTAILOR_PROJECT_ID };
  delete process.env.SMTAILOR_API_URL;
  delete process.env.SMTAILOR_PROJECT_ID;
  try {
    const kit = smtailor({ name: 'Sama', mongoose, express, accounts: false, smtailor: false, shop: false, logger: { ...quiet, warn: (text: string) => warnings.push(String(text)) } });
    assert.deepEqual(kit.capabilities().forms, { connected: false });
    const app = express();
    app.use('/api/forms', kit.forms.router());
    const lonely = await serve(app);
    for (let i = 0; i < 2; i += 1) {
      const response = await fetch(`${lonely.url}/api/forms/${FORM}/token`);
      assert.equal(response.status, 503);
      assert.equal((await response.json()).code, 'FORMS_UNAVAILABLE');
    }
    assert.equal(warnings.filter((text) => text.includes('formularze')).length, 1);
    await lonely.close();
  } finally {
    if (saved.url) process.env.SMTAILOR_API_URL = saved.url;
    if (saved.id) process.env.SMTAILOR_PROJECT_ID = saved.id;
  }

  // Z ustawień wejścia z SMTailor (`smtailor: { apiUrl, projectId }`) formularze też biorą adres.
  const linked = smtailor({ name: 'Połączona', mongoose, express, accounts: false, smtailor: { apiUrl: platform.url, projectId: PROJECT }, shop: false, logger: quiet });
  assert.deepEqual(linked.capabilities().forms, { connected: true });
});
