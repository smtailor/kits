import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import express from 'express';
import { exportPanel, serveAdmin } from '../src/server';

let server: Server;
let url: string;
const root = mkdtempSync(join(tmpdir(), 'admin-kit-'));

before(async () => {
  mkdirSync(join(root, 'assets'));
  writeFileSync(
    join(root, 'index.html'),
    '<!doctype html>\n<html lang="pl">\n  <head>\n    <title>Panel</title>\n    <script type="module" src="./assets/app-abc.js"></script>\n  </head>\n  <body></body>\n</html>\n',
  );
  writeFileSync(join(root, 'assets', 'app-abc.js'), 'console.log(1)');
  writeFileSync(join(root, 'favicon.svg'), '<svg/>');
  writeFileSync(join(tmpdir(), 'sekret.txt'), 'tajne');

  const app = express();
  app.use('/admin', serveAdmin({ api: '/smtailor', title: 'Ekomis "test" <b>', root }));
  app.use('/inny', serveAdmin({ root, base: '/x" onload="alert(1)' }));
  app.use((_req, res) => {
    res.status(404).send('aplikacja: 404');
  });
  server = await new Promise((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(() => new Promise<void>((resolve) => server.close(() => resolve())));

test('index.html z adresem bazowym, konfiguracją i nagłówkami bezpieczeństwa', async () => {
  for (const path of ['/admin', '/admin/', '/admin/r/users/123', '/admin/settings?x=1']) {
    const res = await fetch(url + path);
    assert.equal(res.status, 200, path);
    const html = await res.text();
    assert.match(html, /<base href="\/admin\/">/);
    assert.match(html, /<meta name="smtailor-admin" content="\{&quot;api&quot;:&quot;\/smtailor&quot;,&quot;base&quot;:&quot;\/admin&quot;,&quot;title&quot;:&quot;Ekomis \\&quot;test\\&quot; &lt;b&gt;&quot;\}">/);
    assert.match(html, /<title>Ekomis &quot;test&quot; &lt;b&gt;<\/title>/);
    assert.equal(res.headers.get('cache-control'), 'no-cache');
    assert.match(res.headers.get('content-security-policy')!, /script-src 'self'; .*frame-ancestors 'self'/);
  }
});

test('pliki panelu: typ, pamięć podręczna, brak wyjścia poza katalog', async () => {
  const js = await fetch(`${url}/admin/assets/app-abc.js`);
  assert.equal(js.status, 200);
  assert.match(js.headers.get('content-type')!, /text\/javascript/);
  assert.equal(js.headers.get('cache-control'), 'public, max-age=31536000, immutable');
  assert.equal(await js.text(), 'console.log(1)');

  const icon = await fetch(`${url}/admin/favicon.svg`);
  assert.equal(icon.headers.get('content-type'), 'image/svg+xml');

  for (const path of ['/admin/../sekret.txt', '/admin/%2e%2e/sekret.txt', '/admin/assets/%2e%2e%2f%2e%2e%2fsekret.txt']) {
    const res = await fetch(url + path);
    assert.notEqual(await res.text(), 'tajne', path);
  }
  const missing = await fetch(`${url}/admin/assets/nie-ma.js`);
  assert.equal(await missing.text(), 'aplikacja: 404', 'brakujący plik przechodzi dalej do aplikacji');

  const post = await fetch(`${url}/admin`, { method: 'POST' });
  assert.equal(await post.text(), 'aplikacja: 404', 'inne metody przechodzą dalej');
});

test('niebezpieczny adres bazowy jest odrzucany', async () => {
  const html = await (await fetch(`${url}/inny/`)).text();
  assert.match(html, /<base href="\/">/);
  assert.doesNotMatch(html, /onload/);
});

test('brak zbudowanego panelu zgłasza czytelny błąd przy starcie', () => {
  assert.throws(() => serveAdmin({ root: join(root, 'nie-ma') }), /Brak zbudowanego panelu .*npm run build/);
});

test('exportPanel: kopia panelu z konfiguracją do osadzenia (np. w SMTailor)', () => {
  const target = mkdtempSync(join(tmpdir(), 'admin-kit-export-'));
  exportPanel(join(target, 'admin-kit'), { base: '/admin-kit/', title: 'Aplikacja', embedded: true, root });
  const html = readFileSync(join(target, 'admin-kit', 'index.html'), 'utf8');
  assert.match(html, /<base href="\/admin-kit\/">/);
  const meta = /<meta name="smtailor-admin" content="([^"]+)">/.exec(html);
  assert.ok(meta);
  const config = JSON.parse(meta[1].replace(/&quot;/g, '"').replace(/&amp;/g, '&'));
  assert.deepEqual(config, { api: '', base: '/admin-kit', title: 'Aplikacja', embedded: true });
  assert.ok(existsSync(join(target, 'admin-kit', 'assets', 'app-abc.js')));
  assert.throws(() => exportPanel(join(target, 'x'), { base: '/x" onload="', root }), /podaj ścieżkę/);
});
