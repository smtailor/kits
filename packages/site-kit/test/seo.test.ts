import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defineScreen, defineSection, defineSite, field, summarize, verificationCode } from '../src/index.js';
import { cleanPath, injectSeo, matchPage, pagePath, pageSeo, robotsTxt, seoTags, siteForPath, siteIndexing, sitemapEntries, sitemapXml } from '../src/seo.js';

const Nothing = () => null;

const hero = defineSection({
  type: 'hero',
  label: 'Początek',
  fields: {
    title: field.text('Tytuł', { default: 'Komputery z gwarancją' }),
    text: field.textarea('Tekst', { default: 'Składamy komputery do gier i pracy.\nKażdy testujemy przed wysyłką.' }),
    photo: field.image('Zdjęcie'),
  },
  render: Nothing,
});
const cart = defineScreen({ type: 'cart', label: 'Koszyk', fields: { title: field.text('Tytuł', { default: 'Koszyk' }) }, render: Nothing } as any);
const product = defineScreen({ type: 'product', label: 'Produkt', fields: { note: field.textarea('Uwaga', { default: 'Wysyłka w 24 godziny.' }) }, render: Nothing } as any);
const missing = defineScreen({ type: 'not-found', label: 'Brak strony', fields: { title: field.text('Tytuł', { default: 'Nie ma takiej strony' }) }, render: Nothing } as any);

const site = defineSite({
  name: 'Sklep',
  theme: { fields: { logo: field.image('Logo', { default: { url: '/logo.png', alt: 'Sklep' } }) }, css: () => ({}) } as any,
  sections: [hero],
  screens: [cart, product, missing],
  pages: [
    { id: 'start', path: '/', title: 'Strona główna', sections: [{ type: 'hero' }] },
    { id: 'o-nas', path: '/o-nas', title: 'O nas', sections: [{ type: 'hero', data: { text: 'Od 2015 roku składamy komputery na zamówienie i dbamy o to, żeby każdy z nich służył latami. '.repeat(3) } }] },
    { id: 'produkt', path: '/komputery/:slug', title: 'Komputer', screen: 'product', previewPath: '/komputery/demo' },
    { id: 'koszyk', path: '/koszyk', title: 'Koszyk', screen: 'cart', index: false },
    { id: 'not-found', path: '/404', title: 'Nie ma takiej strony', screen: 'not-found' },
  ],
});

const input = { sites: site, content: null, origin: 'https://sklep.example/' };
const records = {
  produkt: [
    { params: { slug: 'gamer-1' }, title: 'Gamer 1', description: 'RTX i 32 GB pamięci.', image: '/zdjecia/gamer-1.jpg', updatedAt: '2026-12-01T10:00:00Z', product: { price: 499900, sku: 'G1', available: true } },
    { params: { slug: 'biuro 2' }, title: 'Biuro 2', product: { price: 250000, available: false } },
  ],
};

test('adres: czyszczenie, dopasowanie strony i fragmentów', () => {
  assert.equal(cleanPath('/o-nas/?x=1#y'), '/o-nas');
  assert.equal(cleanPath(''), '/');
  assert.equal(cleanPath('/'), '/');
  assert.equal(matchPage(site, '/o-nas/')?.page.id, 'o-nas');
  assert.deepEqual(matchPage(site, '/komputery/biuro%202')?.params, { slug: 'biuro 2' });
  assert.equal(matchPage(site, '/komputery'), null);
  assert.equal(matchPage(site, '/komputery/a/b'), null);
  assert.equal(matchPage(site, '/nie-ma'), null);
  assert.equal(pagePath('/komputery/:slug', { slug: 'biuro 2' }), '/komputery/biuro%202');
  assert.equal(pagePath('/komputery/:slug', {}), null);
});

test('każda podstrona ma własny tytuł i opis, także bez wpisanych przez właściciela', () => {
  const home = pageSeo(input, '/');
  assert.equal(home.status, 200);
  assert.equal(home.title, 'Sklep');
  // Strona główna bez opisu strony: początek treści.
  assert.equal(home.description, 'Składamy komputery do gier i pracy. Każdy testujemy przed wysyłką.');
  assert.equal(home.canonical, 'https://sklep.example/');
  assert.equal(home.robots, 'index, follow, max-image-preview:large');

  const about = pageSeo(input, '/o-nas/?utm=1');
  assert.equal(about.title, 'O nas · Sklep');
  assert.equal(about.canonical, 'https://sklep.example/o-nas');
  assert.ok(about.description.length <= 155 && about.description.endsWith('…'), about.description);
  assert.notEqual(about.description, home.description);

  // Podstrona bez tekstu do streszczenia (lista, formularz): „Nazwa — opis strony”, nie ten sam opis co strona główna.
  const described = { ...input, content: { settings: { description: 'Komputery na zamówienie.' } } };
  assert.equal(pageSeo(described, '/').description, 'Komputery na zamówienie.');
  assert.equal(pageSeo(described, '/komputery/demo').description, 'Wysyłka w 24 godziny.', 'ekran z tekstem: jego początek');
  const bare = defineSite({ name: 'Sklep', sections: [hero], screens: [cart], pages: [{ id: 'start', path: '/', title: 'Start', sections: [{ type: 'hero' }] }, { id: 'lista', path: '/lista', title: 'Lista życzeń', screen: 'cart' }] });
  assert.equal(pageSeo({ sites: bare, content: { settings: { description: 'Komputery na zamówienie.' } }, origin: 'https://sklep.example' }, '/lista').description, 'Lista życzeń — Komputery na zamówienie.');
  // Tytuł podany wprost taki sam jak nazwa podstrony (usePageTitle na ekranie) nie zmienia opisu.
  assert.equal(bare.pageHead(bare.resolve({ settings: { description: 'Komputery na zamówienie.' } }), 'lista', 'Lista życzeń').description, 'Lista życzeń — Komputery na zamówienie.');
  assert.equal(bare.pageHead(bare.resolve({ settings: { description: 'Komputery na zamówienie.' } }), 'lista', 'Gamer 1').description, 'Gamer 1 — Komputery na zamówienie.');
  assert.equal(bare.pageHead(bare.resolve({ settings: { description: 'Komputery na zamówienie.' } }), 'lista', 'Gamer 1', 'Własny opis.').description, 'Własny opis.');

  // Właściciel wpisał tytuł i opis podstrony oraz opis strony: mają pierwszeństwo.
  const content = { settings: { title: 'Sklep Komputerowy', description: 'Komputery na zamówienie.' }, pageMeta: { 'o-nas': { title: 'Kim jesteśmy', description: 'Poznaj nas.' } } };
  const own = { ...input, content };
  assert.equal(pageSeo(own, '/').title, 'Sklep Komputerowy');
  assert.equal(pageSeo(own, '/').description, 'Komputery na zamówienie.');
  assert.equal(pageSeo(own, '/o-nas').title, 'Kim jesteśmy');
  assert.equal(pageSeo(own, '/o-nas').description, 'Poznaj nas.');
});

test('skrót opisu i kod weryfikacyjny', () => {
  assert.equal(summarize(['  Raz   dwa ', '', 'trzy']), 'Raz dwa trzy');
  const long = summarize(['słowo '.repeat(60)], 50);
  assert.ok(long.length <= 50 && long.endsWith('…') && !long.includes('  '));
  assert.equal(verificationCode('abcDEF123_-xyz'), 'abcDEF123_-xyz');
  assert.equal(verificationCode('<meta name="google-site-verification" content="abcDEF123_-xyz" />'), 'abcDEF123_-xyz');
  assert.equal(verificationCode('google-site-verification=abcDEF123_-xyz'), 'abcDEF123_-xyz');
  assert.equal(verificationCode('"><script>alert(1)</script>'), '');
  assert.equal(verificationCode(''), '');
});

test('podstrona rekordu: tytuł, opis, zdjęcie i dane produktu; brak rekordu to 404', () => {
  const withRecords = { ...input, records };
  const seo = pageSeo(withRecords, '/komputery/gamer-1');
  assert.equal(seo.status, 200);
  assert.equal(seo.title, 'Gamer 1 · Sklep');
  assert.equal(seo.description, 'RTX i 32 GB pamięci.');
  assert.equal(seo.image, 'https://sklep.example/zdjecia/gamer-1.jpg');
  assert.equal(seo.type, 'product');
  const offer = seo.jsonLd.find((item) => item['@type'] === 'Product') as any;
  assert.equal(offer.offers.price, '4999.00');
  assert.equal(offer.offers.priceCurrency, 'PLN');
  assert.equal(offer.offers.availability, 'https://schema.org/InStock');
  assert.equal(offer.sku, 'G1');
  const crumbs = seo.jsonLd.find((item) => item['@type'] === 'BreadcrumbList') as any;
  assert.deepEqual(crumbs.itemListElement.map((item: any) => item.name), ['Sklep', 'Gamer 1']);

  const sold = pageSeo(withRecords, '/komputery/biuro%202');
  assert.equal(sold.title, 'Biuro 2 · Sklep');
  assert.equal((sold.jsonLd.find((item) => item['@type'] === 'Product') as any).offers.availability, 'https://schema.org/OutOfStock');
  // Bez opisu rekordu: nazwa rekordu i tekst ekranu — każda podstrona rekordu ma inny opis.
  assert.equal(sold.description, 'Biuro 2 — Wysyłka w 24 godziny.');

  const gone = pageSeo(withRecords, '/komputery/nie-ma');
  assert.equal(gone.status, 404);
  assert.equal(gone.robots, 'noindex');
  assert.equal(gone.canonical, '');
  assert.equal(gone.title, 'Nie ma takiej strony · Sklep');
  // Bez listy rekordów nie wiemy, co istnieje — adres działa.
  assert.equal(pageSeo(input, '/komputery/cokolwiek').status, 200);
  assert.equal(pageSeo(input, '/komputery/cokolwiek').title, 'Komputer · Sklep');
});

test('nieznany adres i strona 404: status 404 bez adresu kanonicznego', () => {
  for (const path of ['/nie-ma', '/404', '/o-nas/x']) {
    const seo = pageSeo(input, path);
    assert.equal(seo.status, 404, path);
    assert.equal(seo.indexable, false);
    assert.equal(seo.canonical, '');
    assert.deepEqual(seo.jsonLd, []);
  }
});

test('podstrona ukryta i strona ukryta przed wyszukiwarkami', () => {
  const hidden = pageSeo(input, '/koszyk');
  assert.equal(hidden.status, 200);
  assert.equal(hidden.robots, 'noindex, follow');
  assert.equal(hidden.indexable, false);
  assert.deepEqual(hidden.jsonLd, []);

  const off = { ...input, content: { settings: { indexing: false } } };
  assert.equal(siteIndexing(off), false);
  assert.equal(pageSeo(off, '/').robots, 'noindex, nofollow');
  assert.deepEqual(sitemapEntries(off), []);
  assert.equal(robotsTxt(off), 'User-agent: *\nAllow: /\n');
  assert.equal(robotsTxt(input), 'User-agent: *\nAllow: /\n\nSitemap: https://sklep.example/sitemap.xml\n');
});

test('strona główna: dane strukturalne strony i firmy, zdjęcie podglądu linku', () => {
  const content = { settings: { socialImage: { url: 'https://cdn.example.com/og.jpg', alt: '' }, googleVerification: 'kod_weryfikacyjny-1' } };
  const seo = pageSeo({ ...input, content }, '/');
  assert.deepEqual(seo.jsonLd.map((item) => item['@type']), ['WebSite', 'Organization']);
  assert.equal((seo.jsonLd[1] as any).logo, 'https://sklep.example/logo.png');
  assert.equal(seo.image, 'https://cdn.example.com/og.jpg');
  assert.equal(seo.googleVerification, 'kod_weryfikacyjny-1');
  // Zdjęcie z treści podstrony wygrywa ze zdjęciem strony.
  const withPhoto = { settings: content.settings, pages: { start: { sections: [{ id: 'hero-1', type: 'hero', data: { photo: { url: '/hero.jpg', alt: 'x' } } }] } } };
  assert.equal(pageSeo({ ...input, content: withPhoto }, '/').image, 'https://sklep.example/hero.jpg');
});

test('znaczniki i wstrzyknięcie do szablonu HTML: bez powtórek, bezpiecznie', () => {
  const content = { settings: { title: 'Sklep "Pod <Dębem>"', description: 'Opis & reszta', favicon: { url: 'https://cdn.example.com/i.png', alt: '' } } };
  const seo = pageSeo({ ...input, content }, '/');
  const tags = seoTags(seo).join('\n');
  assert.match(tags, /<meta name="description" content="Opis &amp; reszta">/);
  assert.match(tags, /<link rel="canonical" href="https:\/\/sklep\.example\/">/);
  assert.match(tags, /<meta property="og:title" content="Sklep &quot;Pod &lt;Dębem&gt;&quot;">/);
  assert.match(tags, /<meta property="og:locale" content="pl_PL">/);
  assert.match(tags, /<meta name="twitter:card" content="summary">/);
  assert.ok(!tags.includes('</script><'), 'dane strukturalne nie zamykają skryptu');
  assert.ok(tags.includes('\\u003cDębem\\u003e'), 'znaki < > w danych strukturalnych są zapisane bezpiecznie');

  const template = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <link rel="icon" href="/favicon.svg" type="image/svg+xml" />
    <meta name="description" content="stary opis" />
    <meta property="og:title" content="stary" />
    <link rel="canonical" href="https://stary.example/" />
    <title>szablon</title>
  </head>
  <body><div id="root"></div></body>
</html>`;
  const html = injectSeo(template, seo, '<script>window.X=1</script>');
  assert.match(html, /<html lang="pl">/);
  assert.equal(html.match(/<title>/g)?.length, 1);
  assert.match(html, /<title>Sklep &quot;Pod &lt;Dębem&gt;&quot;<\/title>/);
  assert.equal(html.match(/name="description"/g)?.length, 1);
  assert.equal(html.match(/rel="canonical"/g)?.length, 1);
  assert.equal(html.match(/og:title/g)?.length, 1);
  assert.ok(!html.includes('stary'));
  assert.ok(!html.includes('/favicon.svg'), 'ikona z ustawień zastępuje wbudowaną');
  assert.match(html, /<link rel="icon" href="https:\/\/cdn\.example\.com\/i\.png">/);
  assert.ok(html.indexOf('window.X=1') < html.indexOf('</head>'));
  assert.match(html, /<div id="root"><\/div>/);

  // Szablon bez <title> i bez lang.
  const bare = injectSeo('<html><head></head><body></body></html>', pageSeo(input, '/o-nas'));
  assert.match(bare, /<html lang="pl">/);
  assert.match(bare, /<title>O nas · Sklep<\/title>/);
  // 404: bez adresu kanonicznego i og:url.
  const gone = injectSeo(template, pageSeo(input, '/nie-ma'));
  assert.ok(!gone.includes('rel="canonical"') && !gone.includes('og:url'));
  assert.match(gone, /<meta name="robots" content="noindex">/);
  // Tytuł ze znakami zamiany w replace ($&) przechodzi bez zmian.
  const tricky = injectSeo(template, { ...seo, title: 'Cena $& $1' });
  assert.match(tricky, /<title>Cena \$&amp; \$1<\/title>/);
});

test('mapa strony: podstrony dla wyszukiwarek i rekordy, bez ukrytych i 404', () => {
  const entries = sitemapEntries({ ...input, records, publishedAt: '2026-12-20T08:00:00Z' });
  assert.deepEqual(entries.map((entry) => entry.loc), [
    'https://sklep.example/',
    'https://sklep.example/o-nas',
    'https://sklep.example/komputery/gamer-1',
    'https://sklep.example/komputery/biuro%202',
  ]);
  assert.equal(entries[0]!.lastmod, '2026-12-20T08:00:00.000Z');
  assert.equal(entries[2]!.lastmod, '2026-12-01T10:00:00.000Z');
  const xml = sitemapXml(entries);
  assert.match(xml, /^<\?xml version="1\.0" encoding="UTF-8"\?>\n<urlset xmlns="http:\/\/www\.sitemaps\.org\/schemas\/sitemap\/0\.9">/);
  assert.equal(xml.match(/<url>/g)?.length, 4);
  assert.ok(!xml.includes('xhtml'));
  // Bez rekordów: tylko adresy stałe.
  assert.equal(sitemapEntries(input).length, 2);
  assert.equal(sitemapXml([{ loc: 'https://x.example/a?b=1&c=2' }]).includes('b=1&amp;c=2'), true);
});

const LANGUAGES = [
  { code: 'pl', label: 'Polski', path: '/pl' },
  { code: 'en', label: 'English', path: '/en' },
  { code: 'de', label: 'Deutsch', path: '/de' },
];
const langSite = (language: string, offer: string) =>
  defineSite({
    name: 'Języki',
    languages: LANGUAGES,
    language,
    sections: [hero],
    pages: [
      { id: 'home', path: `/${language}`, title: 'Start', sections: [{ type: 'hero' }] },
      { id: 'oferta', path: `/${language}/${offer}`, title: language === 'pl' ? 'Oferta' : 'Offer', sections: [{ type: 'hero' }], alternates: { pl: '/pl/oferta', en: '/en/offer' } },
    ],
  });
const langSites = [langSite('pl', 'oferta'), langSite('en', 'offer'), langSite('de', 'angebot')];

test('wersje językowe: język, hreflang z x-default, mapa strony z odnośnikami', () => {
  const langInput = { sites: langSites, content: null, origin: 'https://jezyki.example' };
  assert.equal(siteForPath(langSites, '/en/cokolwiek').language, 'en');
  assert.equal(siteForPath(langSites, '/nieznane').language, 'pl');

  const home = pageSeo(langInput, '/en');
  assert.equal(home.lang, 'en');
  assert.deepEqual(home.alternates, [
    { lang: 'pl', href: 'https://jezyki.example/pl' },
    { lang: 'en', href: 'https://jezyki.example/en' },
    { lang: 'de', href: 'https://jezyki.example/de' },
    { lang: 'x-default', href: 'https://jezyki.example/pl' },
  ]);
  // Podstrona: tylko języki podane w alternates (niemieckiej wersji tej podstrony nie podano).
  const offer = pageSeo(langInput, '/en/offer');
  assert.equal(offer.title, 'Offer · Języki');
  assert.deepEqual(offer.alternates.map((item) => item.lang), ['pl', 'en', 'x-default']);
  assert.match(seoTags(offer).join('\n'), /<link rel="alternate" hreflang="pl" href="https:\/\/jezyki\.example\/pl\/oferta">/);
  assert.match(seoTags(offer).join('\n'), /og:locale" content="en_US"/);
  // 404 w obrębie języka: język z adresu.
  assert.equal(pageSeo(langInput, '/de/nie-ma').lang, 'de');
  assert.equal(pageSeo(langInput, '/de/nie-ma').status, 404);

  const entries = sitemapEntries(langInput);
  assert.equal(entries.length, 6);
  const xml = sitemapXml(entries);
  assert.match(xml, /xmlns:xhtml="http:\/\/www\.w3\.org\/1999\/xhtml"/);
  assert.match(xml, /<xhtml:link rel="alternate" hreflang="x-default" href="https:\/\/jezyki\.example\/pl"\/>/);
  assert.match(injectSeo('<html lang="pl"><head><title>x</title></head></html>', home), /<html lang="en">/);
});
