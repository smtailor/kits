import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { renderToString } from 'react-dom/server';
import { defineSection, defineSite, field } from '../src/index.js';
import { Sections, SiteProvider } from '../src/react.js';
import { checkSite, formatReport } from '../src/check.js';
import { createSiteServer } from '../src/server.js';

// ── Strona z atrapy: adres → odpowiedź. Dobra strona, a w testach pojedyncze usterki. ──
const ORIGIN = 'https://sklep.example';
type Reply = { status?: number; type?: string; body?: string; headers?: Record<string, string> };

const html = (o: { title?: string; description?: string; path: string; body?: string; head?: string; lang?: string; viewport?: boolean; canonical?: string | null; robots?: string }) => `<!doctype html>
<html${o.lang === '' ? '' : ` lang="${o.lang || 'pl'}"`}>
  <head>
    <meta charset="utf-8">
    ${o.viewport === false ? '' : '<meta name="viewport" content="width=device-width, initial-scale=1">'}
    <title>${o.title ?? `Tytuł ${o.path}`}</title>
    ${o.description === '' ? '' : `<meta name="description" content="${o.description ?? `Opis podstrony ${o.path}`}">`}
    <meta name="robots" content="${o.robots || 'index, follow'}">
    ${o.canonical === null ? '' : `<link rel="canonical" href="${o.canonical ?? `${ORIGIN}${o.path}`}">`}
    ${o.head || ''}
    <script>var x = "<h1>to nie jest nagłówek</h1><img src='a.png'>";</script>
  </head>
  <body>
    <div id="root">${o.body ?? `<h1>Nagłówek ${o.path}</h1><p>Treść podstrony z kilkoma słowami.</p><a href="/">Start</a> <a href="/o-nas">O nas</a> <img src="/a.png" alt="">`}</div>
  </body>
</html>`;

function good(): Record<string, Reply> {
  return {
    '/robots.txt': { type: 'text/plain', body: `User-agent: *\nAllow: /\n\nSitemap: ${ORIGIN}/sitemap.xml\n` },
    '/sitemap.xml': { type: 'application/xml', body: `<urlset><url><loc>${ORIGIN}/</loc></url><url><loc>${ORIGIN}/o-nas</loc></url></urlset>` },
    '/': { body: html({ path: '/' }) },
    '/o-nas': { body: html({ path: '/o-nas' }) },
    '/o-nas/': { status: 308, headers: { location: '/o-nas' } },
  };
}

const serve = (pages: Record<string, Reply>) =>
  (async (input: RequestInfo | URL) => {
    const url = new URL(String(input));
    const reply = pages[`${url.pathname}${url.search}`];
    if (!reply) return new Response('<html><head><title>Brak</title></head><body><h1>Brak</h1></body></html>', { status: 404, headers: { 'content-type': 'text/html' } });
    const status = reply.status ?? 200;
    return new Response(status >= 300 && status < 400 ? null : (reply.body ?? ''), { status, headers: { 'content-type': reply.type || 'text/html; charset=utf-8', ...(reply.headers || {}) } });
  }) as typeof fetch;

const run = (pages: Record<string, Reply>) => checkSite({ base: 'http://strona.test', fetch: serve(pages) });
const messages = (report: Awaited<ReturnType<typeof run>>, level: 'error' | 'warning' = 'error') => report.issues.filter((item) => item.level === level).map((item) => `${item.path}: ${item.message}`);

test('dobra strona: bez błędów i uwag', async () => {
  const report = await run(good());
  assert.deepEqual(report.issues, []);
  assert.deepEqual(report.pages.sort(), ['/', '/o-nas']);
  assert.equal(formatReport(report), 'SEO: 2 podstron bez błędów.');
});

test('usterki podstrony: nagłówki, tytuł, adres kanoniczny, język, zdjęcia, dane strukturalne', async () => {
  const pages = good();
  pages['/o-nas'] = {
    body: html({
      path: '/o-nas',
      title: '',
      lang: '',
      viewport: false,
      canonical: `${ORIGIN}/inna`,
      head: '<script type="application/ld+json">{zepsute</script>',
      body: '<h1>Raz</h1><h1>Dwa</h1><img src="/bez-opisu.png"><a href="/">Start</a>',
    }),
  };
  const errors = messages(await run(pages));
  assert.ok(errors.includes('/o-nas: brak tytułu (<title>)'));
  assert.ok(errors.includes('/o-nas: brak języka strony (<html lang>)'));
  assert.ok(errors.some((line) => line.startsWith('/o-nas: brak <meta name="viewport">')));
  assert.ok(errors.includes('/o-nas: 2 nagłówki <h1> — ma być jeden'));
  assert.ok(errors.includes(`/o-nas: adres kanoniczny (${ORIGIN}/inna) inny niż w mapie strony (${ORIGIN}/o-nas)`));
  assert.ok(errors.includes('/o-nas: zdjęcie bez opisu (alt): /bez-opisu.png'));
  assert.ok(errors.includes('/o-nas: dane strukturalne (application/ld+json) nie są poprawnym JSON'));
  assert.equal(errors.length, 7);
});

test('strona rysowana tylko w przeglądarce: błąd z podpowiedzią', async () => {
  const pages = good();
  pages['/'] = { body: html({ path: '/', body: '' }) };
  const errors = messages(await run(pages));
  assert.deepEqual(errors, ['/: HTML z serwera nie ma treści — strona rysuje się tylko w przeglądarce (brak funkcji render w entry-server)']);
});

test('te same tytuły i opisy, za długi tytuł, brak opisu', async () => {
  const pages = good();
  pages['/'] = { body: html({ path: '/', title: 'Sklep', description: 'Ten sam opis' }) };
  pages['/o-nas'] = { body: html({ path: '/o-nas', title: 'Sklep', description: 'Ten sam opis' }) };
  let report = await run(pages);
  assert.deepEqual(messages(report), ['/: ten sam tytuł „Sklep” mają też: /o-nas']);
  assert.deepEqual(messages(report, 'warning'), ['/: ten sam opis mają też: /o-nas']);

  pages['/o-nas'] = { body: html({ path: '/o-nas', title: 'T'.repeat(80), description: '' }) };
  report = await run(pages);
  assert.deepEqual(messages(report), []);
  assert.deepEqual(messages(report, 'warning'), ['/o-nas: tytuł ma 80 znaków — Google utnie go po ok. 60', '/o-nas: brak opisu (meta description)']);
  assert.match(formatReport(report), /^UWAGA {2}\/o-nas: tytuł ma 80 znaków[\s\S]*SEO: 2 podstron bez błędów, uwag: 2\.$/);
});

test('odmiana podstrony (adres z ?…): liczy się adres kanoniczny — bez własnego miejsca w mapie i bez własnego tytułu', async () => {
  const pages = good();
  pages['/'] = { body: html({ path: '/', body: '<h1>Start</h1><a href="/o-nas">O nas</a><a href="/o-nas?filtr=1">Filtr</a><a href="/szukaj?q=x">Szukaj</a><img src="/a.png" alt="">' }) };
  // Ten sam tytuł, opis i adres kanoniczny co /o-nas: to ta sama podstrona.
  pages['/o-nas?filtr=1'] = { body: html({ path: '/o-nas' }) };
  // Odmiana wskazuje podstronę, której nie ma — błąd; sama odmiana nie liczy się jako podstrona.
  pages['/szukaj?q=x'] = { body: html({ path: '/szukaj' }) };
  let report = await run(pages);
  assert.deepEqual(messages(report), [`/szukaj?q=x: adres kanoniczny (${ORIGIN}/szukaj) wskazuje podstronę, która odpowiada 404`]);
  assert.deepEqual(messages(report, 'warning'), []);
  assert.deepEqual(report.pages.sort(), ['/', '/o-nas']);

  // Adres z ?… bez adresu kanonicznego na inną podstronę jest osobną podstroną: te same zasady co zwykle.
  pages['/szukaj?q=x'] = { body: html({ path: '/szukaj?q=x', title: 'Tytuł /o-nas' }) };
  report = await run(pages);
  assert.deepEqual(messages(report), ['/o-nas: ten sam tytuł „Tytuł /o-nas” mają też: /szukaj?q=x']);
  assert.deepEqual(messages(report, 'warning'), ['/szukaj?q=x: nie ma jej w mapie strony (odnośnik z /) — dodaj rekordy podstron albo oznacz ją index: false']);
});

test('mapa strony i odnośniki: zepsuty odnośnik, noindex w mapie, podstrona poza mapą, przekierowanie w mapie', async () => {
  const pages = good();
  pages['/'] = { body: html({ path: '/', body: '<h1>Start</h1><a href="/o-nas">O nas</a><a href="/zepsuty">Zepsuty</a><a href="/poza-mapa">Poza mapą</a><a href="mailto:x@example.com">Mail</a><a href="https://inna.example/x">Obca</a>' }) };
  pages['/poza-mapa'] = { body: html({ path: '/poza-mapa' }) };
  let report = await run(pages);
  assert.deepEqual(messages(report), ['/: odnośnik do /zepsuty prowadzi do odpowiedzi 404']);
  assert.deepEqual(messages(report, 'warning'), ['/poza-mapa: nie ma jej w mapie strony (odnośnik z /) — dodaj rekordy podstron albo oznacz ją index: false']);

  // Podstrona ukryta (noindex) poza mapą jest w porządku; w mapie — błąd.
  pages['/poza-mapa'] = { body: html({ path: '/poza-mapa', robots: 'noindex, follow', canonical: null }) };
  pages['/o-nas'] = { body: html({ path: '/o-nas', robots: 'noindex' }) };
  report = await run(pages);
  assert.deepEqual(messages(report).sort(), ['/: odnośnik do /zepsuty prowadzi do odpowiedzi 404', '/o-nas: jest w mapie strony, a ma noindex']);
  assert.deepEqual(messages(report, 'warning'), []);

  const moved = good();
  moved['/o-nas'] = { status: 301, headers: { location: '/o-firmie' } };
  assert.ok(messages(await run(moved)).includes('/o-nas: jest w mapie strony, a odpowiada 301 (przekierowanie na /o-firmie)'));
});

test('adres, którego nie ma, i ukośnik na końcu', async () => {
  const pages = good();
  delete pages['/o-nas/'];
  const fetchAll = serve(pages);
  // Strona, która na każdy adres odpowiada 200 (aplikacja rysowana w przeglądarce za nginx).
  const spa = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const response = await fetchAll(input, init);
    return response.status === 404 ? new Response(html({ path: '/', body: '' }), { status: 200, headers: { 'content-type': 'text/html' } }) : response;
  }) as typeof fetch;
  const errors = (await checkSite({ base: 'http://strona.test', fetch: spa })).issues.filter((item) => item.level === 'error').map((item) => item.message);
  assert.ok(errors.some((line) => line.startsWith('adres, którego nie ma, odpowiada 200 zamiast 404')));
  assert.ok(errors.some((line) => line.startsWith('adres z ukośnikiem na końcu odpowiada 200')));
});

test('robots.txt i mapa strony: zakaz dla robotów, pusta mapa, inna domena', async () => {
  const blocked = good();
  blocked['/robots.txt'] = { type: 'text/plain', body: 'User-agent: *\nDisallow: /\n' };
  assert.ok(messages(await run(blocked)).includes('/robots.txt: zabrania robotom wejścia na całą stronę (Disallow: /)'));

  const empty = good();
  empty['/sitemap.xml'] = { type: 'application/xml', body: '<urlset></urlset>' };
  assert.ok(messages(await run(empty)).includes('/sitemap.xml: mapa strony jest pusta'));

  const other = good();
  other['/robots.txt'] = { type: 'text/plain', body: 'User-agent: *\nAllow: /\nSitemap: https://inna.example/sitemap.xml\n' };
  assert.ok(messages(await run(other)).some((line) => line.startsWith('/robots.txt: mapa strony (https://inna.example/sitemap.xml) jest w innej domenie')));

  // Strona ukryta w ustawieniach: mapa pusta i bez wpisu w robots.txt — uwaga, nie błąd.
  const hidden = good();
  hidden['/robots.txt'] = { type: 'text/plain', body: 'User-agent: *\nAllow: /\n' };
  hidden['/sitemap.xml'] = { type: 'application/xml', body: '<urlset></urlset>' };
  hidden['/'] = { body: html({ path: '/', robots: 'noindex, nofollow', canonical: null }) };
  hidden['/o-nas'] = { body: html({ path: '/o-nas', robots: 'noindex, nofollow', canonical: null }) };
  const report = await run(hidden);
  assert.deepEqual(messages(report), []);
  assert.equal(report.warnings, 1);
});

test('wersje językowe: brakująca wersja i brak odnośnika zwrotnego', async () => {
  const alt = (items: [string, string][]) => items.map(([lang, path]) => `<link rel="alternate" hreflang="${lang}" href="${ORIGIN}${path}">`).join('');
  const pages: Record<string, Reply> = {
    '/robots.txt': { type: 'text/plain', body: `User-agent: *\nAllow: /\nSitemap: ${ORIGIN}/sitemap.xml\n` },
    '/sitemap.xml': { type: 'application/xml', body: `<urlset><url><loc>${ORIGIN}/pl</loc></url><url><loc>${ORIGIN}/en</loc></url></urlset>` },
    '/': { status: 308, headers: { location: '/pl' } },
    '/pl': { body: html({ path: '/pl', head: alt([['pl', '/pl'], ['en', '/en'], ['de', '/de'], ['x-default', '/pl']]), body: '<h1>Start</h1><a href="/en">English</a>' }) },
    '/en': { body: html({ path: '/en', lang: 'en', head: alt([['en', '/en']]), body: '<h1>Home</h1><a href="/pl">Polski</a>' }) },
    '/pl/': { status: 308, headers: { location: '/pl' } },
  };
  const errors = messages(await run(pages));
  assert.deepEqual(errors, [`/pl: wersja en (/en) nie wskazuje z powrotem na tę podstronę`, `/pl: wersja językowa de (${ORIGIN}/de) nie istnieje`]);
});

// ── Całość: prawdziwy serwer strony i strażnik ──
const hero = defineSection({
  type: 'hero',
  label: 'Początek',
  fields: { title: field.text('Tytuł', { default: 'Tytuł' }), text: field.textarea('Tekst', { default: 'Tekst sekcji.' }), link: field.href('Odnośnik', { default: '/' }) },
  render: ({ data }) => (
    <section>
      <h1>{data.title as string}</h1>
      <p>{data.text as string}</p>
      <a href={data.link as string}>Dalej</a>
    </section>
  ),
});
const realSite = defineSite({
  name: 'Prawdziwa',
  sections: [hero],
  pages: [
    { id: 'start', path: '/', title: 'Strona główna', sections: [{ type: 'hero', data: { title: 'Witamy', text: 'Opis strony głównej.', link: '/oferta' } }] },
    { id: 'oferta', path: '/oferta', title: 'Oferta', sections: [{ type: 'hero', data: { title: 'Oferta', text: 'Co robimy dla klientów.', link: '/' } }] },
  ],
});
const dist = mkdtempSync(join(tmpdir(), 'site-kit-check-'));
writeFileSync(join(dist, 'index.html'), '<!doctype html><html lang="pl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>x</title></head><body><div id="root"></div></body></html>');
after(() => rmSync(dist, { recursive: true, force: true }));

test('serwer strony przechodzi strażnika; bez rysowania treści — nie', async () => {
  const render = ({ site, page, content, data, path }: any) =>
    renderToString(
      <SiteProvider site={site} initialContent={content} data={data} location={path}>
        {page ? <Sections page={page.id} /> : <h1>Nie ma takiej strony</h1>}
      </SiteProvider>,
    );
  const full = createSiteServer({ dist, sites: realSite, render, apiUrl: '', origin: 'https://prawdziwa.example', log: () => undefined });
  const http = await full.listen(0, '127.0.0.1');
  const report = await checkSite({ base: `http://127.0.0.1:${(http.address() as { port: number }).port}` });
  await full.close();
  assert.deepEqual(report.issues, []);
  assert.deepEqual(report.pages.sort(), ['/', '/oferta']);

  const shell = createSiteServer({ dist, sites: realSite, apiUrl: '', origin: 'https://prawdziwa.example', log: () => undefined });
  const http2 = await shell.listen(0, '127.0.0.1');
  const bad = await checkSite({ base: `http://127.0.0.1:${(http2.address() as { port: number }).port}` });
  await shell.close();
  assert.equal(bad.errors, 2);
  assert.ok(bad.issues.every((item) => item.message.startsWith('HTML z serwera nie ma treści')));
});
