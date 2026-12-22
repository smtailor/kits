// Panel osadzony w ramce, tak jak w SMTailor: strona nadrzędna podaje adres pośrednika
// i token, pośrednik sprawdza osobę i dokleja przepustkę podpisaną kluczem Ed25519.
// Uruchomienie: npm run build && npm run test:e2e -w examples/demo
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const require = createRequire(import.meta.url);
const express = require('express');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');
const { chromium } = require('playwright');
const { exportPanel } = require('@smtailor/admin-kit');
const { createApp, createKit } = require('./app.js');
const { seed } = require('./seed.js');

const PROJECT = 'app_demo';
const { publicKey, privateKey } = generateKeyPairSync('ed25519');
// Osoby w udawanym SMTailor: token zalogowanej osoby → kto i z jakim poziomem.
const PEOPLE = {
  'token-anna': { sub: 'u1', name: 'Anna Nowak', level: 'edit' },
  'token-piotr': { sub: 'u2', name: 'Piotr Podgląd', level: 'view' },
};

let memory;
let appServer;
let platformServer;
let platform;
let browser;
const proxied = [];

const b64 = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');

function pass(person, method, path) {
  const now = Math.floor(Date.now() / 1000);
  const head = b64({ alg: 'EdDSA', typ: 'JWT', kid: 'k1' });
  const body = b64({ iss: platform, aud: PROJECT, ...person, iat: now, exp: now + 60, htm: method, htu: path, jti: randomUUID() });
  return `${head}.${body}.${sign(null, Buffer.from(`${head}.${body}`), privateKey).toString('base64url')}`;
}

const listen = (app) =>
  new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });

before(async () => {
  memory = await MongoMemoryServer.create();
  await mongoose.connect(memory.getUri('e2e-embedded'));

  // Udawany SMTailor: klucze, pośrednik, strona z ramką i panel z exportPanel().
  const fake = express();
  fake.get('/api/custom-apps/keys', (_req, res) => res.json({ keys: [{ ...publicKey.export({ format: 'jwk' }), kid: 'k1', use: 'sig', alg: 'EdDSA' }] }));
  fake.use('/proxy', express.json(), async (req, res) => {
    const person = PEOPLE[(req.get('authorization') || '').replace(/^Bearer /, '')];
    if (!person) {
      res.status(401).json({ error: { code: 'AUTH', message: 'Zaloguj się ponownie w SMTailor.' } });
      return;
    }
    const path = req.path;
    proxied.push(`${req.method} ${path}`);
    const target = `http://127.0.0.1:${appServer.address().port}/smtailor${req.url}`;
    const response = await fetch(target, {
      method: req.method,
      headers: {
        accept: 'application/json',
        authorization: `Bearer ${pass(person, req.method, path)}`,
        ...(req.method !== 'GET' ? { 'x-smtailor-admin': '1', 'content-type': 'application/json' } : {}),
      },
      ...(req.method !== 'GET' && req.method !== 'HEAD' ? { body: JSON.stringify(req.body ?? {}) } : {}),
    });
    res.status(response.status).type('application/json').send(await response.text());
  });
  const panelDir = join(mkdtempSync(join(tmpdir(), 'smtailor-host-')), 'admin-kit');
  exportPanel(panelDir, { base: '/admin-kit', title: 'Aplikacja', embedded: true });
  fake.use('/admin-kit', express.static(panelDir));
  fake.use('/admin-kit', (_req, res) => res.sendFile(join(panelDir, 'index.html')));
  fake.get('/host', (req, res) => {
    const token = JSON.stringify(String(req.query.token || ''));
    res.type('html').send(`<!doctype html><html lang="pl"><body style="margin:0">
<iframe id="app" src="/admin-kit/" title="Aplikacja" style="width:100vw;height:100vh;border:0"></iframe>
<script>
  window.events = [];
  const frame = document.getElementById('app');
  window.addEventListener('message', (event) => {
    if (event.source !== frame.contentWindow || event.origin !== location.origin) return;
    if (!event.data || event.data.source !== 'smtailor-admin') return;
    window.events.push(event.data.type + (event.data.path ? ' ' + event.data.path : ''));
    if (event.data.type === 'ready') {
      frame.contentWindow.postMessage({ source: 'smtailor-host', type: 'init', api: '/proxy', token: ${token}, start: '/r/companies' }, location.origin);
    }
  });
</script></body></html>`);
  });
  platformServer = await listen(fake);
  platform = `http://127.0.0.1:${platformServer.address().port}`;

  const { app } = createApp(createKit({ smtailor: { apiUrl: platform, projectId: PROJECT } }));
  await seed();
  appServer = await listen(app);
  browser = await chromium.launch();
});

after(async () => {
  await browser?.close();
  await new Promise((resolve) => appServer?.close(resolve));
  await new Promise((resolve) => platformServer?.close(resolve));
  await mongoose.disconnect();
  await memory?.stop();
});

async function open(token) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 860 }, locale: 'pl-PL' });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(String(error)));
  await page.goto(`${platform}/host?token=${token}`);
  return { page, frame: page.frameLocator('#app'), errors };
}

test('osadzony panel: osoba z SMTailor edytuje, wpis w dzienniku ma jej nazwisko', { timeout: 120_000 }, async () => {
  const { page, frame, errors } = await open('token-anna');
  // Start od listy firm (parametr start), bez ekranu logowania i bez przycisku wylogowania.
  await frame.getByRole('heading', { name: 'Firmy' }).waitFor();
  assert.equal(await frame.getByLabel('E-mail').count(), 0);
  assert.equal(await frame.getByRole('button', { name: 'Wyloguj' }).count(), 0);
  await frame.locator('.account-name', { hasText: 'Anna Nowak' }).waitFor();

  await frame.getByRole('searchbox').fill('omega');
  await frame.locator('tbody tr .title-cell a', { hasText: 'Transport Omega' }).click();
  await frame.getByRole('heading', { name: /Transport Omega/ }).waitFor();
  await frame.getByRole('button', { name: 'Edytuj' }).click();
  await frame.getByLabel('Miasto').fill('Gdańsk');
  await frame.getByRole('button', { name: 'Zapisz zmiany' }).click();
  await frame.locator('.toast', { hasText: 'Zapisano zmiany.' }).waitFor();

  await frame.getByRole('navigation', { name: 'Zakładki' }).getByRole('link', { name: 'Dziennik zmian', exact: true }).click();
  await frame.locator('.audit-item', { hasText: 'Anna Nowak (SMTailor)' }).first().waitFor();

  const events = await page.evaluate(() => window.events);
  assert.ok(events.includes('ready'));
  assert.ok(events.some((e) => e.startsWith('navigate /audit')), events.join(', '));
  assert.ok(proxied.some((p) => p.startsWith('PATCH /admin/companies/')), 'zmiana przeszła przez pośrednika');
  assert.deepEqual(errors, []);
});

test('osadzony panel: podgląd bez edycji, zły token bez dostępu', { timeout: 120_000 }, async () => {
  const viewer = await open('token-piotr');
  await viewer.frame.getByRole('heading', { name: 'Firmy' }).waitFor();
  await viewer.frame.locator('tbody tr .title-cell a').first().click();
  await viewer.frame.locator('.record-header, .page-header').first().waitFor();
  assert.equal(await viewer.frame.getByRole('button', { name: 'Edytuj' }).count(), 0);
  assert.equal(await viewer.frame.getByRole('link', { name: 'Dziennik zmian', exact: true }).count(), 0);

  const stranger = await open('token-obcy');
  await stranger.frame.getByRole('heading', { name: 'Panel jest niedostępny' }).waitFor();
  await stranger.frame.getByText('Zaloguj się ponownie w SMTailor.').waitFor();
  assert.ok((await stranger.page.evaluate(() => window.events)).includes('unauthorized'));
});
