// Serwer strony (0.11): wygląd z SMTailor w HTML, pamięć danych ekranów i strony z danymi odświeżane w tle.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { renderToString } from 'react-dom/server';
import { defineScreen, defineSection, defineSite, field, usesBlocks, type BlockLibrary, type BlockProps } from '../src/index.js';
import { Sections, SiteProvider, useSiteData } from '../src/react.js';
import { createSiteServer, themeStyle, type RenderInput, type SiteServerOptions } from '../src/server.js';

const library: BlockLibrary = {
  name: 'test-blocks',
  version: '1.0.0',
  css: '.tb{display:block}.tb__title{font-weight:700}',
  types: {
    'hero.split': {
      role: 'hero',
      Component: ({ id, data }: BlockProps) => (
        <section id={id} className="tb">
          <h1 className="tb__title">{data.headline as string}</h1>
        </section>
      ),
    },
  },
};
const banner = defineSection({
  type: 'banner',
  label: 'Baner',
  role: 'hero',
  roleFields: { headline: 'title' },
  fields: { title: field.text('Tytuł', { default: 'Własny baner' }) },
  render: ({ data }) => <h1>{data.title as string}</h1>,
});
const listScreen = defineScreen({ type: 'list', label: 'Lista', fields: { title: field.text('Tytuł', { default: 'Oferty' }) } });
const theme = {
  fields: { bg: field.color('Tło', { default: '#fafafa' }), brand: field.color('Akcent', { default: '#0044cc' }), font: field.text('Czcionka', { default: '"Trebuchet MS", sans-serif' }) },
  css: (v: Record<string, string>) => ({ '--bg': v.bg!, '--brand': v.brand!, '--font': v.font! }),
};
const site = defineSite({
  name: 'Komis',
  theme,
  blocks: library,
  sections: [banner],
  screens: [listScreen],
  pages: [
    { id: 'start', path: '/', title: 'Start', sections: [{ type: 'banner' }] },
    { id: 'oferty', path: '/oferty', title: 'Oferty', screen: 'list' },
    { id: 'nowe', path: '/nowe', title: 'Nowe oferty', screen: 'list' },
  ],
});

// ── Dane ekranu: lista ofert pobierana z „API” (licznik pobrań, możliwość awarii) ──
const offers = { loads: 0, items: ['Audi A4'], broken: false };
function List() {
  const { data, loading } = useSiteData('oferty', async () => {
    offers.loads += 1;
    if (offers.broken) throw new Error('API ofert nie działa');
    return [...offers.items];
  });
  if (loading) return <p>Ładowanie…</p>;
  return <ul>{(data || []).map((name) => <li key={name}>{name}</li>)}</ul>;
}
function render(input: RenderInput): string {
  const page = input.page;
  return renderToString(
    <SiteProvider site={input.site} initialContent={input.content} data={input.data} location={input.path}>
      {!page ? <h1>Nie ma takiej strony</h1> : page.sections ? <Sections page={page.id} /> : <List />}
    </SiteProvider>,
  );
}

const dist = mkdtempSync(join(tmpdir(), 'site-kit-look-'));
writeFileSync(join(dist, 'index.html'), '<!doctype html>\n<html lang="pl">\n  <head>\n    <meta charset="utf-8" />\n    <title>szablon</title>\n    <link rel="stylesheet" href="/assets/app.css" />\n  </head>\n  <body>\n    <div id="root"></div>\n  </body>\n</html>\n');

// ── API aplikacji (atrapa): treść z wyglądem z SMTailor ──
const api = { version: 1, theme: { brand: '#ff0000' } as Record<string, unknown>, variant: true };
const apiServer: Server = createServer((req, res) => {
  res.setHeader('Content-Type', 'application/json');
  if (req.url === '/smtailor/site') {
    const section = { id: 'b1', type: 'banner', data: { title: 'Baner z SMTailor' }, ...(api.variant ? { variant: { type: 'hero.split', data: { headline: 'Wygląd z biblioteki' } } } : {}) };
    return res.end(JSON.stringify({ contract: 'smtailor.site/1', version: api.version, publishedAt: '2026-12-20T08:00:00.000Z', origin: 'https://komis.example', content: { theme: api.theme, pages: { start: { sections: [section] } } } }));
  }
  res.writeHead(404);
  res.end('{}');
});
await new Promise<void>((done) => apiServer.listen(0, '127.0.0.1', done));
const apiUrl = `http://127.0.0.1:${(apiServer.address() as { port: number }).port}`;

const servers: { close: () => Promise<void> }[] = [];
async function start(extra: Partial<SiteServerOptions> = {}) {
  const server = createSiteServer({ dist, sites: site, render, apiUrl, log: () => undefined, ...extra });
  const http = await server.listen(0, '127.0.0.1');
  servers.push(server);
  const base = `http://127.0.0.1:${(http.address() as { port: number }).port}`;
  return { server, get: (path: string, init: RequestInit = {}) => fetch(`${base}${path}`, { redirect: 'manual', ...init }) };
}
after(async () => {
  for (const server of servers) await server.close();
  await new Promise<void>((done) => apiServer.close(() => done()));
  rmSync(dist, { recursive: true, force: true });
});
const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

test('wygląd z SMTailor jest w HTML: zmienne wyglądu po arkuszu aplikacji i CSS wariantów pod stałym adresem', async () => {
  const main = await start();
  const html = await (await main.get('/')).text();
  assert.match(html, /<style data-smtailor-theme>:root\{--bg:#fafafa;--brand:#ff0000;--font:"Trebuchet MS", sans-serif\}<\/style>/);
  assert.ok(html.indexOf('data-smtailor-theme') > html.indexOf('/assets/app.css'), 'zmienne z SMTailor po arkuszu aplikacji — wygrywają z wartościami domyślnymi');
  assert.match(html, /<h1 class="tb__title">Wygląd z biblioteki<\/h1>/);
  const link = /<link rel="stylesheet" href="(\/__smtailor\/blocks-[A-Za-z0-9_-]{12}\.css)" data-smtailor-blocks="test-blocks@1\.0\.0" \/>/.exec(html);
  assert.ok(link, 'odnośnik do CSS wariantów');
  const sheet = await main.get(link![1]!);
  assert.equal(sheet.status, 200);
  assert.equal(sheet.headers.get('content-type'), 'text/css; charset=utf-8');
  assert.equal(sheet.headers.get('cache-control'), 'public, max-age=31536000, immutable');
  assert.equal(await sheet.text(), library.css);
  assert.equal((await main.get('/__smtailor/blocks-aaaaaaaaaaaa.css')).status, 404);

  // Strona bez wybranego wyglądu z biblioteki nie pobiera jej CSS.
  api.variant = false;
  api.version += 1;
  await main.server.refresh();
  const plain = await (await main.get('/')).text();
  assert.match(plain, /<h1>Baner z SMTailor<\/h1>/);
  assert.ok(!plain.includes('data-smtailor-blocks'));
  api.variant = true;
  api.version += 1;
});

test('zmienne wyglądu: wartość, która mogłaby wyjść poza regułę CSS, jest pomijana', () => {
  assert.equal(themeStyle({ '--a': '#fff', '--b': 'red;}</style><script>alert(1)</script>', 'zła nazwa': 'x', '--c': '', '--d': 'a\nb' }), '<style data-smtailor-theme>:root{--a:#fff}</style>');
  assert.equal(themeStyle({}), '');
  assert.equal(usesBlocks(site, site.resolve(null)), false);
  assert.equal(usesBlocks(site, site.resolve({ pages: { start: { sections: [{ id: 'b1', type: 'banner', data: {}, variant: { type: 'hero.split', data: {} } }] } } })), true);
  // Wariant innej roli albo spoza biblioteki nie liczy się — strona rysuje wtedy własny komponent.
  assert.equal(usesBlocks(site, site.resolve({ pages: { start: { sections: [{ id: 'b1', type: 'banner', data: {}, variant: { type: 'nie.ma', data: {} } }] } } })), false);
});

test('dane ekranów: pobrane raz służą wszystkim podstronom, po czasie odświeżają się w tle', async () => {
  offers.loads = 0;
  offers.items = ['Audi A4'];
  const main = await start({ dataTtlMs: 150 });
  assert.match(await (await main.get('/oferty')).text(), /<ul><li>Audi A4<\/li><\/ul>/);
  assert.match(await (await main.get('/nowe')).text(), /<ul><li>Audi A4<\/li><\/ul>/);
  assert.match(await (await main.get('/oferty?strona=2')).text(), /<ul><li>Audi A4<\/li><\/ul>/);
  assert.equal(offers.loads, 1, 'jedno pobranie dla trzech podstron');
  const state = /"data":\{"oferty":\["Audi A4"\]\}/;
  assert.match(await (await main.get('/nowe')).text(), state, 'dane z pamięci serwera też trafiają do stanu dla przeglądarki');

  // Po czasie: gość dostaje od razu poprzednią stronę, kolejny — już nową.
  offers.items = ['Audi A4', 'BMW 320d'];
  await pause(200);
  assert.match(await (await main.get('/oferty')).text(), /<ul><li>Audi A4<\/li><\/ul>/);
  await pause(60);
  assert.match(await (await main.get('/oferty')).text(), /<li>BMW 320d<\/li>/);
  assert.equal(offers.loads, 2);

  // Strona bez danych ekranów zostaje na wersję treści (nie rysuje się co chwilę od nowa).
  const first = (await main.get('/')).headers.get('etag');
  await pause(200);
  assert.equal((await main.get('/')).headers.get('etag'), first);
});

test('dane ekranów niedostępne: strona nie zostaje bez danych — po chwili rysuje się ponownie', async () => {
  offers.loads = 0;
  offers.broken = true;
  const main = await start({ dataTtlMs: 40 });
  assert.match(await (await main.get('/oferty')).text(), /Ładowanie…/);
  offers.broken = false;
  offers.items = ['Skoda Octavia'];
  await pause(60);
  await main.get('/oferty');
  await pause(60);
  assert.match(await (await main.get('/oferty')).text(), /<li>Skoda Octavia<\/li>/);
});

test('sygnał odświeżenia z API: dane ekranów pobrane od nowa od razu', async () => {
  offers.loads = 0;
  offers.items = ['Audi A4'];
  const main = await start();
  assert.match(await (await main.get('/oferty')).text(), /<li>Audi A4<\/li>/);
  offers.items = ['Volvo V60'];
  assert.match(await (await main.get('/oferty')).text(), /<li>Audi A4<\/li>/, 'bez sygnału: strona z pamięci serwera');
  assert.equal((await main.get('/__smtailor/refresh', { method: 'POST' })).status, 200);
  assert.match(await (await main.get('/oferty')).text(), /<li>Volvo V60<\/li>/);
  assert.equal(offers.loads, 2);
});
