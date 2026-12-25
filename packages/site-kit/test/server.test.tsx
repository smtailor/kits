import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { brotliDecompressSync } from 'node:zlib';
import { renderToString } from 'react-dom/server';
import { defineScreen, defineSection, defineSite, field } from '../src/index.js';
import { Sections, SiteProvider, useScreen, useSiteData, usePageTitle } from '../src/react.js';
import { createSiteServer, settleSiteData, type RenderInput, type SiteServerOptions } from '../src/server.js';
import { createSiteDataStore } from '../src/data.js';

// ── Aplikacja próbna: strona główna z sekcji, podstrona produktu z danymi z API, koszyk ukryty przed wyszukiwarkami ──
const hero = defineSection({
  type: 'hero',
  label: 'Początek',
  fields: { title: field.text('Tytuł', { default: 'Komputery z gwarancją' }), text: field.textarea('Tekst', { default: 'Składamy komputery do gier i pracy.' }) },
  render: ({ data }) => (
    <section>
      <h1>{data.title as string}</h1>
      <p>{data.text as string}</p>
    </section>
  ),
});
const productScreen = defineScreen({ type: 'product', label: 'Produkt', fields: { buy: field.text('Przycisk', { default: 'Do koszyka' }) } });
const cartScreen = defineScreen({ type: 'cart', label: 'Koszyk', fields: { title: field.text('Tytuł', { default: 'Twój koszyk' }) } });
const site = defineSite({
  name: 'Sklep',
  sections: [hero],
  screens: [productScreen, cartScreen],
  previewOrigins: ['https://smtailor.com', 'https://*.smtailor.com'],
  redirects: { '/firma': '/o-nas', '/komputery/stary-gamer': '/komputery/gamer-1', '/blog': 'https://blog.example/wpisy' },
  pages: [
    { id: 'start', path: '/', title: 'Strona główna', sections: [{ type: 'hero' }] },
    { id: 'o-nas', path: '/o-nas', title: 'O nas', sections: [{ type: 'hero', data: { title: 'O nas', text: 'Od 2015 roku.' } }] },
    { id: 'produkt', path: '/komputery/:slug', title: 'Komputer', screen: 'product', previewPath: '/komputery/demo' },
    { id: 'koszyk', path: '/koszyk', title: 'Koszyk', screen: 'cart', index: false },
  ],
});

const PRODUCTS: Record<string, { name: string; about: string }> = { 'gamer-1': { name: 'Gamer 1', about: 'RTX i 32 GB pamięci.' } };
let productLoads = 0;

function Product({ slug }: { slug: string }) {
  const texts = useScreen<{ buy: string }>('product');
  const { data, loading } = useSiteData(`produkt:${slug}`, async () => {
    productLoads += 1;
    if (slug === 'wybuch') throw new Error('API produktu nie działa');
    return PRODUCTS[slug] ?? null;
  });
  usePageTitle(data?.name, data?.about);
  if (loading) return <p>Ładowanie…</p>;
  if (!data) return <p>Nie ma takiego komputera</p>;
  return (
    <article>
      <h1>{data.name}</h1>
      <p>{data.about}</p>
      <button>{texts.buy}</button>
    </article>
  );
}

function Cart() {
  return <h1>{useScreen<{ title: string }>('cart').title}</h1>;
}

function render(input: RenderInput): string {
  if (input.path === '/o-nas' && input.url.includes('wybuch')) throw new Error('Błąd rysowania');
  const page = input.page;
  return renderToString(
    <SiteProvider site={input.site} initialContent={input.content} data={input.data} location={input.path}>
      {!page ? <h1>Nie ma takiej strony</h1> : page.sections ? <Sections page={page.id} /> : page.id === 'produkt' ? <Product slug={input.params.slug!} /> : <Cart />}
    </SiteProvider>,
  );
}

// ── Zbudowana strona (jak `dist` z Vite) ──
const dist = mkdtempSync(join(tmpdir(), 'site-kit-server-'));
mkdirSync(join(dist, 'assets'));
writeFileSync(
  join(dist, 'index.html'),
  `<!doctype html>
<html lang="pl">
  <head>
    <meta charset="utf-8" />
    <link rel="icon" href="/favicon.svg" type="image/svg+xml" />
    <title>szablon</title>
    <script src="/runtime-config.js"></script>
    <script type="module" crossorigin src="/assets/app-abc123.js"></script>
  </head>
  <body>
    <div id="root"></div>
  </body>
</html>
`,
);
writeFileSync(join(dist, 'assets', 'app-abc123.js'), `console.log(${JSON.stringify('x'.repeat(5000))});\n`);
writeFileSync(join(dist, 'favicon.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>');
writeFileSync(join(dist, '..', 'tajne.txt'), 'poza katalogiem strony');

// ── API aplikacji (atrapa): treść strony i rekordy podstron ──
const api = {
  version: 1,
  title: 'Sklep Komputerowy',
  heroTitle: 'Najlepsze komputery',
  origin: 'https://sklep.example',
  up: true,
  records: true,
  hits: 0,
  /** Opóźnienie odpowiedzi z treścią (ms): treść jest odczytana od razu, a wysłana później. */
  delay: 0,
};
const apiServer: Server = createServer((req, res) => {
  api.hits += 1;
  if (!api.up) {
    res.writeHead(503);
    return res.end();
  }
  res.setHeader('Content-Type', 'application/json');
  if (req.url === '/smtailor/site') {
    const reply = (body: string) => (api.delay ? void setTimeout(() => res.end(body), api.delay) : void res.end(body));
    return reply(
      JSON.stringify({
        contract: 'smtailor.site/1',
        version: api.version,
        publishedAt: '2026-12-20T08:00:00.000Z',
        origin: api.origin,
        content: { settings: { title: api.title, description: 'Komputery na zamówienie.' }, pages: { start: { sections: [{ id: 'hero-1', type: 'hero', data: { title: api.heroTitle } }] } } },
      }),
    );
  }
  if (req.url === '/smtailor/site/records' && api.records) {
    return res.end(JSON.stringify({ records: { produkt: [{ params: { slug: 'gamer-1' }, title: 'Gamer 1', description: 'RTX i 32 GB pamięci.', updatedAt: '2026-12-01T10:00:00Z', product: { price: 499900 } }] } }));
  }
  res.writeHead(404);
  res.end('{}');
});
await new Promise<void>((done) => apiServer.listen(0, '127.0.0.1', done));
const apiUrl = `http://127.0.0.1:${(apiServer.address() as { port: number }).port}`;

const servers: { close: () => Promise<void> }[] = [];
const logs: string[] = [];
async function start(extra: Partial<SiteServerOptions> = {}) {
  const server = createSiteServer({ dist, sites: site, render, apiUrl, log: (line) => logs.push(line), ...extra });
  const http = await server.listen(0, '127.0.0.1');
  servers.push(server);
  const base = `http://127.0.0.1:${(http.address() as { port: number }).port}`;
  const get = (path: string, init: RequestInit = {}) => fetch(`${base}${path}`, { redirect: 'manual', ...init });
  return { server, base, get };
}
after(async () => {
  for (const server of servers) await server.close();
  await new Promise<void>((done) => apiServer.close(() => done()));
  rmSync(dist, { recursive: true, force: true });
  rmSync(join(dist, '..', 'tajne.txt'), { force: true });
});

const main = await start();

test('strona główna: HTML z treścią z SMTailor, nagłówkiem SEO i stanem dla przeglądarki', async () => {
  const response = await main.get('/');
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-type'), 'text/html; charset=utf-8');
  assert.equal(response.headers.get('cache-control'), 'no-cache');
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(response.headers.get('content-security-policy'), "frame-ancestors 'self' https://smtailor.com https://*.smtailor.com");
  assert.equal(response.headers.get('x-robots-tag'), null);
  const html = await response.text();
  assert.match(html, /<title>Sklep Komputerowy<\/title>/);
  assert.match(html, /<meta name="description" content="Komputery na zamówienie\.">/);
  assert.match(html, /<link rel="canonical" href="https:\/\/sklep\.example\/">/);
  assert.match(html, /<meta property="og:title" content="Sklep Komputerowy">/);
  assert.match(html, /"@type":"WebSite"/);
  // Treść narysowana na serwerze, w elemencie aplikacji.
  assert.match(html, /<div id="root"><div class="smtailor-section" data-section-type="hero"><section><h1>Najlepsze komputery<\/h1>/);
  assert.equal(html.match(/<h1/g)?.length, 1);
  // Stan dla przeglądarki jest przed skryptem aplikacji i nie da się nim zamknąć skryptu.
  const state = /window\.__SMTAILOR_STATE__=(.*?)<\/script>/.exec(html)?.[1];
  assert.ok(state, 'stan z serwera jest w HTML');
  const parsed = JSON.parse(state!.replace(/\\u003c/g, '<').replace(/\\u003e/g, '>').replace(/\\u0026/g, '&'));
  assert.equal(parsed.head.title, 'Sklep Komputerowy');
  assert.equal(parsed.content.pages.start.sections[0].data.title, 'Najlepsze komputery');
  assert.ok(html.indexOf('__SMTAILOR_STATE__') < html.indexOf('</head>'));

  // Ten sam adres drugi raz: z pamięci serwera i z ETag → 304.
  const etag = response.headers.get('etag')!;
  const again = await main.get('/', { headers: { 'if-none-match': etag } });
  assert.equal(again.status, 304);
  // HEAD: nagłówki bez treści.
  const head = await main.get('/', { method: 'HEAD' });
  assert.equal(head.status, 200);
  assert.equal(await head.text(), '');
});

test('podstrona bez wpisanego tytułu ma własny tytuł i opis; ukośnik na końcu przekierowuje', async () => {
  const redirect = await main.get('/o-nas/?x=1');
  assert.equal(redirect.status, 308);
  assert.equal(redirect.headers.get('location'), '/o-nas?x=1');
  assert.equal((await main.get('//o-nas')).headers.get('location'), '/o-nas');
  const html = await (await main.get('/o-nas')).text();
  assert.match(html, /<title>O nas · Sklep Komputerowy<\/title>/);
  assert.match(html, /<meta name="description" content="Od 2015 roku\.">/);
  assert.match(html, /<link rel="canonical" href="https:\/\/sklep\.example\/o-nas">/);
  assert.match(html, /"@type":"BreadcrumbList"/);
  assert.match(html, /<h1>O nas<\/h1>/);
});

test('stary adres: przekierowanie na stałe pod nowy, z zachowaniem parametrów', async () => {
  const moved = await main.get('/firma');
  assert.equal(moved.status, 301);
  assert.equal(moved.headers.get('location'), '/o-nas');
  assert.equal((await main.get('/firma?utm=1')).headers.get('location'), '/o-nas?utm=1');
  // Ukośnik na końcu: najpierw jeden adres, potem przekierowanie.
  assert.equal((await main.get('/firma/')).headers.get('location'), '/firma');
  // Stary adres jednego produktu wygrywa z adresem ze wzorca podstrony.
  const product = await main.get('/komputery/stary-gamer');
  assert.equal(product.status, 301);
  assert.equal(product.headers.get('location'), '/komputery/gamer-1');
  assert.equal((await main.get('/blog')).headers.get('location'), 'https://blog.example/wpisy');
  // Starych adresów nie ma w mapie strony.
  assert.doesNotMatch(await (await main.get('/sitemap.xml')).text(), /firma|stary-gamer|blog/);
});

test('nieznany adres: 404 z HTML i noindex; nieistniejący plik: 404 bez strony', async () => {
  const missing = await main.get('/nie-ma-takiej');
  assert.equal(missing.status, 404);
  assert.equal(missing.headers.get('x-robots-tag'), 'noindex');
  const html = await missing.text();
  assert.match(html, /<meta name="robots" content="noindex">/);
  assert.ok(!html.includes('rel="canonical"'));
  assert.match(html, /<h1>Nie ma takiej strony<\/h1>/);

  const file = await main.get('/assets/stary-plik.js');
  assert.equal(file.status, 404);
  assert.equal(file.headers.get('content-type'), 'text/plain; charset=utf-8');
});

test('pliki: długa pamięć dla plików ze skrótem, kompresja, brak wyjścia poza katalog strony', async () => {
  const asset = await main.get('/assets/app-abc123.js', { headers: { 'accept-encoding': 'br' } });
  assert.equal(asset.status, 200);
  assert.equal(asset.headers.get('cache-control'), 'public, max-age=31536000, immutable');
  assert.equal(asset.headers.get('content-type'), 'text/javascript; charset=utf-8');
  assert.equal(asset.headers.get('vary'), 'Accept-Encoding');
  const icon = await main.get('/favicon.svg');
  assert.equal(icon.headers.get('cache-control'), 'public, max-age=3600');
  // Kompresja na surowym połączeniu (fetch sam rozpakowuje).
  const raw = await new Promise<{ encoding: string; body: Buffer }>((done, fail) => {
    import('node:http').then(({ get }) =>
      get(`${main.base}/assets/app-abc123.js`, { headers: { 'accept-encoding': 'br' } }, (res) => {
        const parts: Buffer[] = [];
        res.on('data', (part) => parts.push(part));
        res.on('end', () => done({ encoding: String(res.headers['content-encoding']), body: Buffer.concat(parts) }));
      }).on('error', fail),
    );
  });
  assert.equal(raw.encoding, 'br');
  assert.ok(raw.body.length < 1000);
  assert.ok(brotliDecompressSync(raw.body).toString().startsWith('console.log('));

  for (const path of ['/../tajne.txt', '/%2e%2e/tajne.txt', '/assets/../../tajne.txt', '/index.html']) {
    const response = await main.get(path);
    const body = await response.text();
    assert.ok(!body.includes('poza katalogiem strony'), path);
  }
  // /index.html to nie osobna podstrona.
  assert.equal((await main.get('/index.html')).status, 404);
});

test('robots.txt, mapa strony i ustawienia dla przeglądarki', async () => {
  const robots = await (await main.get('/robots.txt')).text();
  assert.equal(robots, 'User-agent: *\nAllow: /\n\nSitemap: https://sklep.example/sitemap.xml\n');
  const response = await main.get('/sitemap.xml');
  assert.equal(response.headers.get('content-type'), 'application/xml; charset=utf-8');
  const xml = await response.text();
  assert.deepEqual([...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]), ['https://sklep.example/', 'https://sklep.example/o-nas', 'https://sklep.example/komputery/gamer-1']);
  assert.match(xml, /<lastmod>2026-12-01T10:00:00\.000Z<\/lastmod>/);
  const runtime = await (await main.get('/runtime-config.js')).text();
  assert.equal(runtime, `window.SMTAILOR_RUNTIME = {"apiUrl":"${apiUrl}"};\n`);
  assert.equal((await main.get('/__smtailor/health')).status, 200);
});

test('podstrona produktu: dane ekranu w HTML, tytuł i cena z rekordu; produkt, którego nie ma — 404', async () => {
  productLoads = 0;
  const response = await main.get('/komputery/gamer-1');
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.match(html, /<title>Gamer 1 · Sklep Komputerowy<\/title>/);
  assert.match(html, /<meta name="description" content="RTX i 32 GB pamięci\.">/);
  assert.match(html, /"@type":"Product"/);
  assert.match(html, /"price":"4999\.00"/);
  assert.match(html, /<article><h1>Gamer 1<\/h1><p>RTX i 32 GB pamięci\.<\/p><button>Do koszyka<\/button><\/article>/);
  assert.ok(!html.includes('Ładowanie'));
  assert.match(html, /"data":\{"produkt:gamer-1":\{"name":"Gamer 1"/);
  assert.equal(productLoads, 1, 'dane pobrane raz, strona narysowana drugi raz z danymi');

  const gone = await main.get('/komputery/nie-ma');
  assert.equal(gone.status, 404);
  assert.match(await gone.text(), /<meta name="robots" content="noindex">/);
});

test('podstrona ukryta przed wyszukiwarkami: noindex w HTML i w nagłówku odpowiedzi', async () => {
  const response = await main.get('/koszyk');
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('x-robots-tag'), 'noindex, follow');
  const html = await response.text();
  assert.match(html, /<meta name="robots" content="noindex, follow">/);
  assert.match(html, /<h1>Twój koszyk<\/h1>/);
});

test('podgląd w edytorze: zwykła strona w przeglądarce, bez treści z serwera', async () => {
  const html = await (await main.get('/?smtailor-preview=1')).text();
  assert.match(html, /<div id="root"><\/div>/);
  assert.ok(!html.includes('__SMTAILOR_STATE__'));
  assert.match(html, /<title>Sklep Komputerowy<\/title>/);
});

test('błąd rysowania albo danych nie psuje strony', async () => {
  logs.length = 0;
  const response = await main.get('/o-nas?wybuch=1');
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.match(html, /<div id="root"><\/div>/);
  assert.match(html, /<title>O nas · Sklep Komputerowy<\/title>/);
  assert.ok(logs.some((line) => line.includes('Nie udało się narysować /o-nas')));

  // Dane, których nie udało się pobrać: strona rysuje stan „ładowanie”, a przeglądarka pobierze je sama.
  const store = createSiteDataStore();
  store.pending.set('a', Promise.reject(new Error('x')));
  store.pending.set('b', Promise.resolve({ ok: 1 }));
  store.pending.set('c', new Promise(() => undefined));
  await settleSiteData(store, 30);
  assert.deepEqual(store.values, { b: { ok: 1 } });
  assert.deepEqual([...store.failed].sort(), ['a', 'c']);
  assert.equal(store.pending.size, 0);
});

test('publikacja w SMTailor: strona odświeża się po sygnale, wcześniej podaje gotową wersję', async () => {
  const before = api.hits;
  await main.get('/');
  await main.get('/o-nas');
  assert.equal(api.hits, before, 'gotowe podstrony nie pytają API');
  api.version = 2;
  api.heroTitle = 'Nowy tytuł po publikacji';
  assert.match(await (await main.get('/')).text(), /Najlepsze komputery/);
  const wrong = await main.get('/__smtailor/refresh');
  assert.equal(wrong.status, 405);
  const refreshed = await main.get('/__smtailor/refresh', { method: 'POST' });
  assert.deepEqual(await refreshed.json(), { refreshed: true, version: 2 });
  assert.match(await (await main.get('/')).text(), /<h1>Nowy tytuł po publikacji<\/h1>/);
  assert.equal((await main.get('/', { method: 'POST' })).status, 405);
});

test('strona ukryta w ustawieniach: noindex wszędzie, bez mapy strony', async () => {
  const hidden = await start({
    fetch: (async () => new Response(JSON.stringify({ version: 1, content: { settings: { indexing: false } } }), { status: 200, headers: { 'content-type': 'application/json' } })) as typeof fetch,
  });
  const response = await hidden.get('/');
  assert.equal(response.headers.get('x-robots-tag'), 'noindex, nofollow');
  assert.match(await response.text(), /<meta name="robots" content="noindex, nofollow">/);
  assert.equal(await (await hidden.get('/robots.txt')).text(), 'User-agent: *\nAllow: /\n');
  assert.equal((await (await hidden.get('/sitemap.xml')).text()).includes('<url>'), false);
});

test('bez API i bez funkcji rysującej: treść z kodu, adres z żądania, sam nagłówek SEO', async () => {
  const plain = await start({ apiUrl: '', render: undefined });
  const response = await plain.get('/', { headers: { 'x-forwarded-proto': 'https', 'x-forwarded-host': 'moja-strona.example' } });
  const html = await response.text();
  assert.match(html, /<title>Sklep<\/title>/);
  assert.match(html, /<link rel="canonical" href="https:\/\/moja-strona\.example\/">/);
  assert.match(html, /<div id="root"><\/div>/);
  // Bez listy rekordów każdy adres produktu działa.
  assert.equal((await plain.get('/komputery/cokolwiek')).status, 200);
});

test('API nie działa przy starcie: strona rusza z treścią z kodu i wraca do treści, gdy API wstanie', async () => {
  api.up = false;
  logs.length = 0;
  const late = await start({ contentTtlMs: 40 });
  assert.match(await (await late.get('/')).text(), /<h1>Komputery z gwarancją<\/h1>/);
  assert.ok(logs.some((line) => line.includes('Treść z API niedostępna')));
  api.up = true;
  assert.deepEqual(await (await late.get('/__smtailor/refresh', { method: 'POST' })).json(), { refreshed: true, version: 2 });
  assert.match(await (await late.get('/')).text(), /<h1>Nowy tytuł po publikacji<\/h1>/);
});

test('starsze API bez rekordów podstron i bez adresu głównego: zmienna SITE_URL albo adres żądania', async () => {
  api.records = false;
  const before = api.origin;
  api.origin = '';
  const old = await start({ origin: 'https://podany.example/' });
  assert.match(await (await old.get('/')).text(), /<link rel="canonical" href="https:\/\/podany\.example\/">/);
  assert.equal((await old.get('/komputery/cokolwiek')).status, 200);
  assert.equal((await (await old.get('/sitemap.xml')).text()).match(/<url>/g)?.length, 2);
  api.records = true;
  api.origin = before;
});

test('publikacja w trakcie pobierania treści: strona nie zostaje przy starszej wersji', async () => {
  const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));
  const racer = await start({ contentTtlMs: 30 });
  await sleep(60);
  // Treść przestała być świeża: wejście na stronę zaczyna pobieranie w tle, a API odpowiada powoli starą wersją.
  api.delay = 200;
  await racer.get('/');
  await sleep(40);
  api.delay = 0;
  api.version += 1;
  api.heroTitle = 'Wersja po wyścigu';
  const refreshed = await (await racer.get('/__smtailor/refresh', { method: 'POST' })).json();
  assert.equal(refreshed.version, api.version);
  await sleep(250);
  assert.match(await (await racer.get('/')).text(), /<h1>Wersja po wyścigu<\/h1>/);
  // Dwie publikacje jedna po drugiej: druga prośba też kończy się nową treścią (najwyżej jedno pobranie na sekundę).
  api.version += 1;
  api.heroTitle = 'Druga z rzędu';
  const hits = api.hits;
  const again = await (await racer.get('/__smtailor/refresh', { method: 'POST' })).json();
  assert.equal(again.version, api.version);
  assert.match(await (await racer.get('/')).text(), /<h1>Druga z rzędu<\/h1>/);
  assert.ok(api.hits - hits <= 2, 'jedno pobranie treści i rekordów');
});
