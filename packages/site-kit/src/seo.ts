// SEO z opisu strony (0.10): wszystko, co wyszukiwarka i podgląd linku muszą dostać w HTML, wyliczone z definicji
// strony (`defineSite`) i treści z SMTailor — bez pracy programisty przy każdej podstronie.
// Moduł nie potrzebuje przeglądarki ani Reacta. Używa go serwer strony (`@smtailor/site-kit/server`); w Next.js
// można nim zasilić `generateMetadata`, `sitemap.ts` i `robots.ts`.
import type { PageDef, ResolvedContent, Site, SiteContent } from './define.js';

/**
 * Rekord podstrony z fragmentem `:nazwa` w adresie (produkt, wpis, realizacja). Listę rekordów podaje API
 * aplikacji (`GET /smtailor/site/records`, app-kit 0.9: `site.records`). Z niej powstają adresy w mapie strony,
 * tytuł, opis i zdjęcie w HTML oraz status 404 dla rekordu, którego nie ma.
 */
export interface PageRecord {
  /** Wartości fragmentów adresu, np. `{ slug: 'komputer-x' }` dla `/komputery/:slug`. */
  params: Record<string, string>;
  title?: string;
  description?: string;
  /** Adres zdjęcia (http(s) albo ścieżka na stronie). */
  image?: string;
  /** Data ostatniej zmiany (ISO) — `lastmod` w mapie strony. */
  updatedAt?: string;
  /** Produkt na sprzedaż — dane strukturalne `Product` (cena w wynikach wyszukiwania). Cena w groszach. */
  product?: { price: number; currency?: string; available?: boolean; sku?: string; brand?: string };
}

/** Rekordy podstron: id strony z opisu → lista. Strony bez listy uznajemy za istniejące pod każdym adresem. */
export type PageRecords = Record<string, PageRecord[] | undefined>;

export interface PageMatch {
  site: Site;
  page: PageDef;
  params: Record<string, string>;
}

export interface SeoInput {
  /** Opis strony; strona z wersjami językowymi — opis każdego języka. */
  sites: Site | Site[];
  /** Opublikowana treść (z `GET /smtailor/site`) albo null — treść z kodu. */
  content: SiteContent | null;
  /** Adres główny strony, np. `https://sklep.pl` — do adresów kanonicznych i mapy strony. */
  origin: string;
  records?: PageRecords;
  /** Data publikacji treści (ISO) — `lastmod` podstron w mapie strony. */
  publishedAt?: string | null;
  /** Język strony bez wersji językowych (z `<html lang>` aplikacji). Domyślnie `pl`. */
  defaultLang?: string;
}

export interface PageSeo {
  status: 200 | 404;
  site: Site;
  page: PageDef | null;
  params: Record<string, string>;
  record: PageRecord | null;
  lang: string;
  title: string;
  description: string;
  /** Adres kanoniczny (pełny); pusty przy 404. */
  canonical: string;
  robots: string;
  /** Czy podstrona jest dla wyszukiwarek (200, nieukryta, strona widoczna). */
  indexable: boolean;
  /** Ta sama podstrona w innych językach (z `x-default`); pusta — strona w jednym języku. */
  alternates: { lang: string; href: string }[];
  /** Zdjęcie do podglądu linku (pełny adres) albo puste. */
  image: string;
  icon: string;
  siteName: string;
  type: 'website' | 'product';
  googleVerification: string;
  /** Dane strukturalne schema.org. */
  jsonLd: Record<string, unknown>[];
}

const LOCALES: Record<string, string> = {
  pl: 'pl_PL', en: 'en_US', de: 'de_DE', fr: 'fr_FR', es: 'es_ES', it: 'it_IT', pt: 'pt_PT', 'pt-br': 'pt_BR', nl: 'nl_NL',
  cs: 'cs_CZ', sk: 'sk_SK', uk: 'uk_UA', ru: 'ru_RU', sv: 'sv_SE', da: 'da_DK', nb: 'nb_NO', fi: 'fi_FI', hu: 'hu_HU',
  ro: 'ro_RO', bg: 'bg_BG', hr: 'hr_HR', lt: 'lt_LT', lv: 'lv_LV', et: 'et_EE', el: 'el_GR', tr: 'tr_TR', ja: 'ja_JP',
};

const asList = (sites: Site | Site[]): Site[] => (Array.isArray(sites) ? sites : [sites]);

/** Adres bez `?…`, `#…` i bez ukośnika na końcu (poza `/`). */
export function cleanPath(path: string): string {
  const bare = String(path || '/').split(/[?#]/)[0] || '/';
  const start = bare.startsWith('/') ? bare : `/${bare}`;
  return start.length > 1 ? start.replace(/\/+$/, '') || '/' : start;
}

export function trimOrigin(origin: string): string {
  return String(origin || '').trim().replace(/\/+$/, '');
}

const decode = (part: string) => {
  try {
    return decodeURIComponent(part);
  } catch {
    return part;
  }
};

function matchOne(page: PageDef, path: string): Record<string, string> | null {
  const want = cleanPath(page.path).split('/');
  const got = path.split('/');
  if (want.length !== got.length) return null;
  const params: Record<string, string> = {};
  for (let i = 0; i < want.length; i += 1) {
    const part = want[i]!;
    if (part.startsWith(':')) {
      if (!got[i]) return null;
      params[part.slice(1)] = decode(got[i]!);
    } else if (part !== got[i]) return null;
  }
  return params;
}

/** Podstrona dla adresu: najpierw adresy stałe, potem adresy z `:fragmentem` (w kolejności z opisu strony). */
export function matchPage(sites: Site | Site[], path: string): PageMatch | null {
  const clean = cleanPath(path);
  const list = asList(sites);
  for (const dynamic of [false, true]) {
    for (const site of list) {
      for (const page of site.def.pages) {
        if (page.path.includes('/:') !== dynamic) continue;
        const params = matchOne(page, clean);
        if (params) return { site, page, params };
      }
    }
  }
  return null;
}

/** Adres podstrony z wstawionymi wartościami fragmentów; null, gdy którejś brakuje. */
export function pagePath(path: string, params: Record<string, string> = {}): string | null {
  let missing = false;
  const out = cleanPath(path)
    .split('/')
    .map((part) => {
      if (!part.startsWith(':')) return part;
      const value = params[part.slice(1)];
      if (value === undefined || value === '') missing = true;
      return encodeURIComponent(String(value ?? ''));
    })
    .join('/');
  return missing ? null : out || '/';
}

/** Opis języka, do którego należy adres (najdłuższy pasujący adres strony głównej języka); bez języków — pierwszy. */
export function siteForPath(sites: Site | Site[], path: string): Site {
  const list = asList(sites);
  const clean = cleanPath(path);
  let best: Site = list[0]!;
  let length = -1;
  for (const site of list) {
    const home = site.language ? cleanPath(site.languages.find((item) => item.code === site.language)?.path || '/') : '/';
    const inside = home === '/' || clean === home || clean.startsWith(`${home}/`);
    if (inside && home.length > length) {
      best = site;
      length = home.length;
    }
  }
  return best;
}

// Treść połączona z opisem strony liczy się raz na wersję treści (ten sam obiekt treści → ten sam wynik).
const resolvedByContent = new WeakMap<object, Map<Site, ResolvedContent>>();
const resolvedDefaults = new WeakMap<Site, ResolvedContent>();
export function resolveContent(site: Site, content: SiteContent | null): ResolvedContent {
  if (!content || typeof content !== 'object') {
    let value = resolvedDefaults.get(site);
    if (!value) resolvedDefaults.set(site, (value = site.resolve(null)));
    return value;
  }
  let map = resolvedByContent.get(content);
  if (!map) resolvedByContent.set(content, (map = new Map()));
  let value = map.get(site);
  if (!value) map.set(site, (value = site.resolve(content)));
  return value;
}

const homeOf = (site: Site) => (site.language ? cleanPath(site.languages.find((item) => item.code === site.language)?.path || '/') : '/');
const isNotFoundPage = (page: PageDef) => cleanPath(page.path) === '/404' || page.id === 'not-found' || page.id === '404';
const absolute = (origin: string, url: string) => (!url ? '' : url.startsWith('/') ? `${origin}${url}` : url);

function sameParams(record: PageRecord, params: Record<string, string>): boolean {
  const own = record?.params && typeof record.params === 'object' ? record.params : {};
  return Object.keys(params).every((key) => String(own[key] ?? '') === params[key]);
}

/** Pierwsze zdjęcie w treści podstrony (np. zdjęcie sekcji głównej) — do podglądu linku. */
function firstImage(site: Site, page: PageDef, content: ResolvedContent): string {
  const pick = (fields: Record<string, { type: string }>, data: Record<string, unknown> | undefined) => {
    for (const [key, item] of Object.entries(fields)) {
      const value = data?.[key];
      if (item.type === 'image' && value && typeof value === 'object' && typeof (value as { url?: unknown }).url === 'string' && (value as { url: string }).url) {
        return (value as { url: string }).url;
      }
    }
    return '';
  };
  if (page.sections) {
    for (const instance of content.pages?.[page.id]?.sections || []) {
      if (instance.hidden) continue;
      const def = site.section(instance.type);
      const found = def ? pick(def.fields, instance.data) : '';
      if (found) return found;
    }
  }
  return '';
}

/** Wszystko o jednym adresie: status, tytuł, opis, adres kanoniczny, wersje językowe, podgląd linku, dane strukturalne. */
export function pageSeo(input: SeoInput, path: string): PageSeo {
  const origin = trimOrigin(input.origin);
  const clean = cleanPath(path);
  const match = matchPage(input.sites, clean);
  const site = match?.site || siteForPath(input.sites, clean);
  const content = resolveContent(site, input.content);
  const settings = site.head(content.settings);
  const lang = site.language || input.defaultLang || 'pl';
  const siteName = settings.title;

  let record: PageRecord | null = null;
  let missing = !match || isNotFoundPage(match.page);
  if (match && Object.keys(match.params).length) {
    const list = input.records?.[match.page.id];
    if (Array.isArray(list)) {
      record = list.find((item) => sameParams(item, match.params)) || null;
      if (!record) missing = true;
    }
  }

  if (missing || !match) {
    const page = asList(input.sites).flatMap((item) => (item === site ? item.def.pages.filter(isNotFoundPage) : []))[0] || null;
    const head = site.pageHead(content, page?.id || null, page ? null : 'Nie ma takiej strony');
    return {
      status: 404, site, page, params: {}, record: null, lang, title: head.title, description: '', canonical: '', robots: 'noindex',
      indexable: false, alternates: [], image: '', icon: head.icon, siteName, type: 'website', googleVerification: '', jsonLd: [],
    };
  }

  const { page, params } = match;
  const head = site.pageHead(content, page.id, record?.title || null, record?.description || null);
  const canonical = `${origin}${clean}`;
  const indexable = settings.indexing && page.index !== false;
  const robots = !settings.indexing ? 'noindex, nofollow' : page.index === false ? 'noindex, follow' : 'index, follow, max-image-preview:large';
  const home = clean === homeOf(site);

  // Ta sama podstrona w innych językach: adresy z `alternates`, a dla strony głównej — strony główne języków.
  const alternates: { lang: string; href: string }[] = [];
  if (site.language && site.languages.length > 1 && indexable) {
    for (const language of site.languages) {
      const own = language.code === site.language;
      const raw = own ? clean : page.alternates?.[language.code] || (home ? language.path : '');
      const target = raw ? pagePath(raw, params) : null;
      if (target) alternates.push({ lang: language.code, href: `${origin}${target}` });
    }
    const first = alternates.find((item) => item.lang === site.languages[0]!.code);
    if (alternates.length > 1 && first) alternates.push({ lang: 'x-default', href: first.href });
    else alternates.length = 0;
  }

  const image = absolute(origin, record?.image || firstImage(site, page, content) || head.image);
  const product = record?.product && Number.isFinite(record.product.price) ? record.product : null;

  const jsonLd: Record<string, unknown>[] = [];
  if (indexable) {
    const homeUrl = `${origin}${homeOf(site)}`;
    if (home) {
      const logo = content.theme?.logo && typeof content.theme.logo === 'object' ? String((content.theme.logo as { url?: unknown }).url || '') : '';
      jsonLd.push({ '@context': 'https://schema.org', '@type': 'WebSite', name: siteName, url: homeUrl, inLanguage: lang });
      jsonLd.push({ '@context': 'https://schema.org', '@type': 'Organization', name: siteName, url: homeUrl, ...(logo ? { logo: absolute(origin, logo) } : {}) });
    } else {
      jsonLd.push({
        '@context': 'https://schema.org',
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: siteName, item: homeUrl },
          { '@type': 'ListItem', position: 2, name: record?.title || page.title, item: canonical },
        ],
      });
    }
    if (product) {
      jsonLd.push({
        '@context': 'https://schema.org',
        '@type': 'Product',
        name: record?.title || page.title,
        ...(head.description ? { description: head.description } : {}),
        ...(image ? { image } : {}),
        ...(product.sku ? { sku: product.sku } : {}),
        ...(product.brand ? { brand: { '@type': 'Brand', name: product.brand } } : {}),
        offers: {
          '@type': 'Offer',
          url: canonical,
          price: (product.price / 100).toFixed(2),
          priceCurrency: product.currency || 'PLN',
          availability: product.available === false ? 'https://schema.org/OutOfStock' : 'https://schema.org/InStock',
        },
      });
    }
  }

  return {
    status: 200, site, page, params, record, lang, title: head.title, description: head.description, canonical, robots, indexable, alternates,
    image, icon: head.icon, siteName, type: product ? 'product' : 'website', googleVerification: head.googleVerification, jsonLd,
  };
}

const escapeHtml = (value: string) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
// JSON w <script>: bez `</script>` i znaków, które przerywają skrypt.
const scriptJson = (value: unknown) =>
  JSON.stringify(value).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');

/** Znaczniki `<head>` dla podstrony (bez `<title>`). */
export function seoTags(seo: PageSeo): string[] {
  const meta = (name: string, content: string) => (content ? `<meta name="${name}" content="${escapeHtml(content)}">` : '');
  const property = (name: string, content: string) => (content ? `<meta property="${name}" content="${escapeHtml(content)}">` : '');
  return [
    meta('description', seo.description),
    meta('robots', seo.robots),
    seo.canonical ? `<link rel="canonical" href="${escapeHtml(seo.canonical)}">` : '',
    ...seo.alternates.map((item) => `<link rel="alternate" hreflang="${escapeHtml(item.lang)}" href="${escapeHtml(item.href)}">`),
    property('og:site_name', seo.siteName),
    property('og:type', seo.type),
    property('og:title', seo.title),
    property('og:description', seo.description),
    property('og:url', seo.canonical),
    property('og:image', seo.image),
    property('og:locale', LOCALES[seo.lang] || ''),
    meta('twitter:card', seo.image ? 'summary_large_image' : 'summary'),
    meta('google-site-verification', seo.googleVerification),
    seo.icon ? `<link rel="icon" href="${escapeHtml(seo.icon)}">` : '',
    ...seo.jsonLd.map((item) => `<script type="application/ld+json">${scriptJson(item)}</script>`),
  ].filter(Boolean);
}

// Znaczniki, które serwer wpisuje sam — usuwane z szablonu `index.html`, żeby nie było ich dwa razy.
const OWN_TAGS = [
  /<meta\s+name=["'](?:description|robots|twitter:card|google-site-verification)["'][^>]*>\s*/gi,
  /<meta\s+property=["']og:[^"']+["'][^>]*>\s*/gi,
  /<link\s+rel=["'](?:canonical|alternate)["'][^>]*>\s*/gi,
];

/**
 * Wpisuje SEO podstrony do szablonu HTML aplikacji (`index.html` po zbudowaniu): `<html lang>`, `<title>`
 * i znaczniki `<head>`. `extra` — dodatkowy HTML na końcu `<head>` (np. treść dla przeglądarki).
 */
export function injectSeo(template: string, seo: PageSeo, extra = ''): string {
  let html = template;
  for (const pattern of OWN_TAGS) html = html.replace(pattern, '');
  // Ikona z ustawień strony zastępuje wbudowaną w aplikację.
  if (seo.icon) html = html.replace(/<link\s+rel=["'](?:shortcut icon|icon)["'][^>]*>\s*/gi, '');
  const title = `<title>${escapeHtml(seo.title)}</title>`;
  html = /<title>[\s\S]*?<\/title>/i.test(html) ? html.replace(/<title>[\s\S]*?<\/title>/i, () => title) : html.replace(/<\/head>/i, () => `${title}</head>`);
  html = /<html[^>]*\slang=/i.test(html)
    ? html.replace(/(<html[^>]*\slang=)(["'])[^"']*\2/i, (_all, start: string, quote: string) => `${start}${quote}${escapeHtml(seo.lang)}${quote}`)
    : html.replace(/<html/i, () => `<html lang="${escapeHtml(seo.lang)}"`);
  const tags = `${seoTags(seo).join('\n    ')}${extra ? `\n    ${extra}` : ''}`;
  return html.replace(/<\/head>/i, () => `    ${tags}\n  </head>`);
}

export interface SitemapEntry {
  loc: string;
  lastmod?: string;
  alternates?: { lang: string; href: string }[];
}

const isoDate = (value: unknown): string | undefined => {
  if (typeof value !== 'string' && !(value instanceof Date)) return undefined;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
};

/** Adresy do mapy strony: podstrony dla wyszukiwarek i rekordy podstron z `:fragmentem`. Najwyżej 50 000. */
export function sitemapEntries(input: SeoInput): SitemapEntry[] {
  const entries = new Map<string, SitemapEntry>();
  const published = isoDate(input.publishedAt ?? undefined);
  const add = (path: string, lastmod?: string) => {
    const seo = pageSeo(input, path);
    if (!seo.indexable || !seo.canonical || entries.has(seo.canonical) || entries.size >= 50000) return;
    entries.set(seo.canonical, { loc: seo.canonical, ...(lastmod ? { lastmod } : {}), ...(seo.alternates.length ? { alternates: seo.alternates } : {}) });
  };
  for (const site of asList(input.sites)) {
    for (const page of site.def.pages) {
      if (page.index === false || isNotFoundPage(page)) continue;
      if (!page.path.includes('/:')) {
        add(page.path, published);
        continue;
      }
      for (const record of input.records?.[page.id] || []) {
        const path = record && typeof record === 'object' ? pagePath(page.path, record.params || {}) : null;
        if (path) add(path, isoDate(record.updatedAt) || published);
      }
    }
  }
  return [...entries.values()];
}

const escapeXml = (value: string) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');

/** `sitemap.xml` z wersjami językowymi (`xhtml:link`). */
export function sitemapXml(entries: SitemapEntry[]): string {
  const languages = entries.some((entry) => entry.alternates?.length);
  const urls = entries.map((entry) => {
    const links = (entry.alternates || []).map((item) => `<xhtml:link rel="alternate" hreflang="${escapeXml(item.lang)}" href="${escapeXml(item.href)}"/>`).join('');
    return `<url><loc>${escapeXml(entry.loc)}</loc>${entry.lastmod ? `<lastmod>${escapeXml(entry.lastmod)}</lastmod>` : ''}${links}</url>`;
  });
  const ns = `xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"${languages ? ' xmlns:xhtml="http://www.w3.org/1999/xhtml"' : ''}`;
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset ${ns}>\n${urls.join('\n')}\n</urlset>\n`;
}

/** Czy właściciel pozwala wyszukiwarkom pokazywać stronę („Ustawienia strony” w SMTailor). */
export function siteIndexing(input: Pick<SeoInput, 'sites' | 'content'>): boolean {
  const site = asList(input.sites)[0]!;
  return site.head(resolveContent(site, input.content).settings).indexing;
}

/**
 * `robots.txt`. Strona ukryta przed wyszukiwarkami nie dostaje `Disallow` — robot musi móc wejść, żeby
 * przeczytać `noindex` (tak Google usuwa stronę z wyników); nie podajemy wtedy mapy strony.
 */
export function robotsTxt(input: Pick<SeoInput, 'sites' | 'content' | 'origin'>): string {
  const lines = ['User-agent: *', 'Allow: /'];
  if (siteIndexing(input)) lines.push('', `Sitemap: ${trimOrigin(input.origin)}/sitemap.xml`);
  return `${lines.join('\n')}\n`;
}
