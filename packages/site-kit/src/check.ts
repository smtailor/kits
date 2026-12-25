// Strażnik SEO (0.10): przechodzi po działającej stronie tak jak robot wyszukiwarki i sprawdza każdą podstronę.
// Uruchamiany w CI (`smtailor-site check`) pilnuje, żeby zmiana w kodzie nie zepsuła tego, co widzi Google:
// błąd = czerwone CI. Bez zależności — HTML ze strony na site-kit jest przewidywalny, wystarczą wyrażenia regularne.

export interface SeoIssue {
  /** Adres podstrony albo pliku (`/robots.txt`). */
  path: string;
  level: 'error' | 'warning';
  message: string;
}

export interface SeoReport {
  /** Sprawdzone podstrony. */
  pages: string[];
  issues: SeoIssue[];
  errors: number;
  warnings: number;
}

export interface CheckOptions {
  /** Adres działającej strony, np. `http://127.0.0.1:4173`. */
  base: string;
  /** Najwyżej tyle podstron (mapa strony + odnośniki). Domyślnie 2000. */
  maxPages?: number;
  fetch?: typeof fetch;
}

const attr = (tag: string, name: string): string | null => {
  const found = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, 'i').exec(tag);
  return found ? (found[1] ?? found[2] ?? found[3] ?? '') : null;
};
const decodeEntities = (value: string) =>
  value.replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
const tags = (html: string, name: string) => html.match(new RegExp(`<${name}\\b[^>]*>`, 'gi')) || [];

interface PageFacts {
  status: number;
  location: string;
  robotsHeader: string;
  title: string;
  description: string;
  canonical: string;
  robots: string;
  lang: string;
  viewport: boolean;
  h1: number;
  imagesWithoutAlt: string[];
  links: string[];
  alternates: { lang: string; href: string }[];
  badJsonLd: number;
  insecure: string[];
  text: number;
}

function read(html: string, status: number, headers: Headers): PageFacts {
  const head = /<head[^>]*>([\s\S]*?)<\/head>/i.exec(html)?.[1] || '';
  const jsonLd = [...html.matchAll(/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)].map((m) => m[1] || '');
  // Treść bez skryptów, stylów i komentarzy — to, co czyta robot.
  const body = (/<body[^>]*>([\s\S]*)<\/body>/i.exec(html)?.[1] || '')
    .replace(/<script\b[\s\S]*?<\/script>/gi, '')
    .replace(/<style\b[\s\S]*?<\/style>/gi, '')
    .replace(/<noscript\b[\s\S]*?<\/noscript>/gi, '')
    .replace(/<template\b[\s\S]*?<\/template>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '');
  const meta = (name: string) => {
    const tag = tags(head, 'meta').find((item) => (attr(item, 'name') || '').toLowerCase() === name);
    return tag ? decodeEntities(attr(tag, 'content') || '') : '';
  };
  const links = tags(head, 'link');
  const canonical = links.find((item) => (attr(item, 'rel') || '').toLowerCase() === 'canonical');
  return {
    status,
    location: headers.get('location') || '',
    robotsHeader: headers.get('x-robots-tag') || '',
    title: decodeEntities(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(head)?.[1]?.trim() || ''),
    description: meta('description'),
    canonical: canonical ? decodeEntities(attr(canonical, 'href') || '') : '',
    robots: meta('robots'),
    lang: attr(/<html\b[^>]*>/i.exec(html)?.[0] || '', 'lang') || '',
    viewport: Boolean(meta('viewport')),
    h1: tags(body, 'h1').length,
    imagesWithoutAlt: tags(body, 'img').filter((item) => attr(item, 'alt') === null).map((item) => attr(item, 'src') || '(bez adresu)'),
    links: tags(body, 'a').map((item) => decodeEntities(attr(item, 'href') || '')).filter(Boolean),
    alternates: links
      .filter((item) => (attr(item, 'rel') || '').toLowerCase() === 'alternate' && attr(item, 'hreflang'))
      .map((item) => ({ lang: attr(item, 'hreflang')!, href: decodeEntities(attr(item, 'href') || '') })),
    badJsonLd: jsonLd.filter((item) => {
      try {
        JSON.parse(item);
        return false;
      } catch {
        return true;
      }
    }).length,
    insecure: [...tags(body, 'img'), ...tags(html, 'script'), ...links].map((item) => attr(item, 'src') || attr(item, 'href') || '').filter((url) => /^http:\/\//i.test(url) && !/^http:\/\/(localhost|127\.0\.0\.1)/i.test(url)),
    text: body.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().length,
  };
}

const pathOf = (url: string): string | null => {
  try {
    const parsed = new URL(url);
    return `${parsed.pathname}${parsed.search}`;
  } catch {
    return null;
  }
};
const bare = (path: string) => {
  const clean = path.split(/[?#]/)[0] || '/';
  return clean.length > 1 ? clean.replace(/\/+$/, '') || '/' : clean;
};

/**
 * Sprawdza działającą stronę: `robots.txt`, mapę strony, każdą podstronę z mapy i z odnośników, adres, którego
 * nie ma (musi dać 404) i adres z ukośnikiem na końcu (musi przekierować).
 */
export async function checkSite(options: CheckOptions): Promise<SeoReport> {
  const base = options.base.replace(/\/+$/, '');
  const doFetch = options.fetch || fetch;
  const max = options.maxPages ?? 2000;
  const issues: SeoIssue[] = [];
  const problem = (path: string, message: string) => issues.push({ path, level: 'error', message });
  const warning = (path: string, message: string) => issues.push({ path, level: 'warning', message });
  const get = (path: string) => doFetch(`${base}${path}`, { redirect: 'manual', headers: { accept: 'text/html,*/*', 'user-agent': 'smtailor-site-check' } });

  // ── robots.txt i mapa strony ──
  const robots = await get('/robots.txt');
  const robotsText = robots.status === 200 ? await robots.text() : '';
  if (robots.status !== 200) problem('/robots.txt', `odpowiedź ${robots.status} zamiast 200`);
  if (/^\s*Disallow:\s*\/\s*$/im.test(robotsText)) problem('/robots.txt', 'zabrania robotom wejścia na całą stronę (Disallow: /)');
  const sitemapUrl = /^\s*Sitemap:\s*(\S+)/im.exec(robotsText)?.[1] || '';
  const hidden = robots.status === 200 && !sitemapUrl;
  if (hidden) warning('/robots.txt', 'nie podaje mapy strony — strona jest ukryta przed wyszukiwarkami w ustawieniach strony');

  const sitemap = await get('/sitemap.xml');
  const sitemapText = sitemap.status === 200 ? await sitemap.text() : '';
  if (sitemap.status !== 200) problem('/sitemap.xml', `odpowiedź ${sitemap.status} zamiast 200`);
  const locs = [...sitemapText.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => decodeEntities(m[1]!.trim()));
  if (sitemap.status === 200 && !locs.length && !hidden) problem('/sitemap.xml', 'mapa strony jest pusta');
  const origins = new Set(locs.map((loc) => loc.replace(/^(https?:\/\/[^/]+).*$/i, '$1')));
  if (origins.size > 1) problem('/sitemap.xml', `adresy z różnych domen: ${[...origins].join(', ')}`);
  const origin = [...origins][0] || '';
  if (sitemapUrl && origin && !sitemapUrl.startsWith(`${origin}/`)) problem('/robots.txt', `mapa strony (${sitemapUrl}) jest w innej domenie niż jej adresy (${origin})`);

  const inSitemap = new Map<string, string>();
  for (const loc of locs) {
    const path = pathOf(loc);
    if (path) inSitemap.set(path, loc);
  }

  // ── Podstrony: z mapy strony, potem z odnośników ──
  const queue: string[] = [...new Set(['/', ...inSitemap.keys()])];
  const seen = new Set(queue);
  const facts = new Map<string, PageFacts>();
  const linkedFrom = new Map<string, string>();
  while (queue.length && facts.size < max) {
    const path = queue.shift()!;
    let response: Response;
    try {
      response = await get(path);
    } catch (error) {
      problem(path, `nie odpowiada (${error instanceof Error ? error.message : error})`);
      continue;
    }
    const type = response.headers.get('content-type') || '';
    if (response.status === 200 && !type.includes('text/html')) continue;
    const page = read(response.status === 200 || response.status === 404 ? await response.text() : '', response.status, response.headers);
    facts.set(path, page);
    if (response.status !== 200) continue;
    // Adres z `?…`, którego adres kanoniczny wskazuje inną podstronę, to jej odmiana — sprawdzamy też tę podstronę.
    const main = path.includes('?') && page.canonical ? pathOf(page.canonical) : null;
    if (main && main !== path && !seen.has(main)) {
      seen.add(main);
      queue.push(main);
    }
    for (const href of page.links) {
      if (/^(mailto:|tel:|#|javascript:)/i.test(href)) continue;
      let target: string | null = null;
      if (href.startsWith('/') && !href.startsWith('//')) target = href.split('#')[0] || '/';
      else if (origin && href.startsWith(`${origin}/`)) target = pathOf(href);
      else if (href === origin) target = '/';
      if (!target || seen.has(target)) continue;
      seen.add(target);
      linkedFrom.set(target, path);
      queue.push(target);
    }
  }

  // ── Zasady dla każdej podstrony ──
  const titles = new Map<string, string[]>();
  const descriptions = new Map<string, string[]>();
  for (const [path, page] of facts) {
    const listed = inSitemap.get(path);
    const from = linkedFrom.get(path);
    if (page.status !== 200) {
      if (listed) problem(path, `jest w mapie strony, a odpowiada ${page.status}${page.location ? ` (przekierowanie na ${page.location})` : ''}`);
      else if (from && page.status >= 400) problem(from, `odnośnik do ${path} prowadzi do odpowiedzi ${page.status}`);
      else if (from && page.status >= 300) warning(from, `odnośnik do ${path} przekierowuje na ${page.location || '?'} — podaj adres docelowy`);
      continue;
    }
    const noindex = /noindex/i.test(page.robots) || /noindex/i.test(page.robotsHeader);
    if (listed && noindex) problem(path, 'jest w mapie strony, a ma noindex');
    if (!page.lang) problem(path, 'brak języka strony (<html lang>)');
    if (!page.viewport) problem(path, 'brak <meta name="viewport"> — strona nie będzie uznana za dostosowaną do telefonów');
    if (!page.title) problem(path, 'brak tytułu (<title>)');
    if (page.badJsonLd) problem(path, 'dane strukturalne (application/ld+json) nie są poprawnym JSON');
    for (const src of page.imagesWithoutAlt) problem(path, `zdjęcie bez opisu (alt): ${src}`);
    for (const url of page.insecure) warning(path, `zasób po http zamiast https: ${url}`);
    if (noindex) continue;

    // Odmiana podstrony (adres z `?…`: filtr, wybrany produkt w konfiguratorze): dla wyszukiwarki liczy się adres
    // kanoniczny, więc odmiana nie musi być w mapie strony ani mieć własnego tytułu — musi wskazywać istniejącą podstronę.
    const mainPath = path.includes('?') && page.canonical ? pathOf(page.canonical) : null;
    if (mainPath && mainPath !== path) {
      const target = facts.get(mainPath);
      if (!target || target.status !== 200) problem(path, `adres kanoniczny (${page.canonical}) wskazuje podstronę, która odpowiada ${target ? target.status : 'błędem'}`);
      continue;
    }

    // Podstrona dla wyszukiwarek.
    if (!listed && !hidden) warning(path, `nie ma jej w mapie strony${from ? ` (odnośnik z ${from})` : ''} — dodaj rekordy podstron albo oznacz ją index: false`);
    if (page.h1 !== 1) problem(path, page.h1 === 0 ? (page.text < 20 ? 'HTML z serwera nie ma treści — strona rysuje się tylko w przeglądarce (brak funkcji render w entry-server)' : 'brak nagłówka <h1>') : `${page.h1} nagłówki <h1> — ma być jeden`);
    if (!page.canonical) problem(path, 'brak adresu kanonicznego');
    else if (listed && page.canonical !== listed) problem(path, `adres kanoniczny (${page.canonical}) inny niż w mapie strony (${listed})`);
    else if (!/^https?:\/\//i.test(page.canonical)) problem(path, `adres kanoniczny nie jest pełnym adresem: ${page.canonical}`);
    if (page.title.length > 70) warning(path, `tytuł ma ${page.title.length} znaków — Google utnie go po ok. 60`);
    if (!page.description) warning(path, 'brak opisu (meta description)');
    else if (page.description.length > 170) warning(path, `opis ma ${page.description.length} znaków — Google utnie go po ok. 160`);
    if (page.title) titles.set(page.title, [...(titles.get(page.title) || []), path]);
    if (page.description) descriptions.set(page.description, [...(descriptions.get(page.description) || []), path]);

    // Wersje językowe: każda wskazana wersja istnieje i wskazuje z powrotem.
    for (const alternate of page.alternates) {
      if (alternate.lang === 'x-default') continue;
      const target = pathOf(alternate.href);
      const other = target ? facts.get(target) : undefined;
      if (!target || !other || other.status !== 200) problem(path, `wersja językowa ${alternate.lang} (${alternate.href}) nie istnieje`);
      else if (page.canonical && !other.alternates.some((item) => item.href === page.canonical)) problem(path, `wersja ${alternate.lang} (${target}) nie wskazuje z powrotem na tę podstronę`);
    }
  }
  for (const [title, paths] of titles) if (paths.length > 1) problem(paths[0]!, `ten sam tytuł „${title}” mają też: ${paths.slice(1).join(', ')}`);
  for (const [, paths] of descriptions) if (paths.length > 1) warning(paths[0]!, `ten sam opis mają też: ${paths.slice(1).join(', ')}`);

  // ── Adres, którego nie ma, i ukośnik na końcu ──
  const ghost = `/smtailor-check-${Math.random().toString(36).slice(2, 10)}`;
  const missing = await get(ghost);
  if (missing.status !== 404) problem(ghost, `adres, którego nie ma, odpowiada ${missing.status} zamiast 404 (wyszukiwarka uzna to za pustą podstronę)`);
  const sample = [...facts.entries()].find(([path, page]) => page.status === 200 && path !== '/' && !path.includes('?'))?.[0];
  if (sample) {
    const slashed = await get(`${sample}/`);
    if (![301, 308].includes(slashed.status)) problem(`${sample}/`, `adres z ukośnikiem na końcu odpowiada ${slashed.status} — ta sama podstrona pod dwoma adresami`);
    else if (bare(slashed.headers.get('location') || '') !== sample) problem(`${sample}/`, `przekierowuje na ${slashed.headers.get('location')} zamiast ${sample}`);
  }

  // Odmiany podstron (adresy z `?…` o innym adresie kanonicznym) nie są osobnymi podstronami.
  const pages = [...facts.entries()]
    .filter(([path, page]) => {
      if (page.status !== 200) return false;
      const main = path.includes('?') && page.canonical ? pathOf(page.canonical) : null;
      return !main || main === path;
    })
    .map(([path]) => path);
  const errors = issues.filter((item) => item.level === 'error').length;
  return { pages, issues, errors, warnings: issues.length - errors };
}

/** Raport do wypisania w konsoli. */
export function formatReport(report: SeoReport): string {
  const lines: string[] = [];
  const byLevel = (level: SeoIssue['level']) => report.issues.filter((item) => item.level === level);
  for (const item of byLevel('error')) lines.push(`BŁĄD   ${item.path}: ${item.message}`);
  for (const item of byLevel('warning')) lines.push(`UWAGA  ${item.path}: ${item.message}`);
  lines.push(
    report.errors
      ? `SEO: ${report.errors} ${report.errors === 1 ? 'błąd' : 'błędów'} na ${report.pages.length} podstronach${report.warnings ? `, uwag: ${report.warnings}` : ''}.`
      : `SEO: ${report.pages.length} podstron bez błędów${report.warnings ? `, uwag: ${report.warnings}` : ''}.`,
  );
  return lines.join('\n');
}
