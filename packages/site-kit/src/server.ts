// Serwer strony (0.10): podaje zbudowaną aplikację (Vite: `dist`) tak, żeby wyszukiwarka i podgląd linku dostały
// wszystko w HTML — tytuł, opis, adres kanoniczny, wersje językowe, dane strukturalne i narysowaną treść — a do
// tego `/sitemap.xml`, `/robots.txt`, status 404 dla adresów, których nie ma, kompresję i pamięć podręczną.
// Programista niczego nie dopisuje przy podstronach: wszystko wynika z opisu strony (`defineSite`) i treści z SMTailor.
// Tylko Node (bez zależności poza Reactem aplikacji). Zwykle uruchamia go polecenie `smtailor-site`.
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { createHash } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { brotliCompress, constants as zlib, gzip } from 'node:zlib';
import { promisify } from 'node:util';
import { sliceContent, usesBlocks, type PageDef, type Site, type SiteContent } from './define.js';
import { PREVIEW_PARAM } from './protocol.js';
import { SERVER_STATE_KEY, createSiteDataStore, type ServerState, type SiteDataStore } from './data.js';
import { cleanPath, injectSeo, pageSeo, robotsTxt, sitemapEntries, sitemapXml, trimOrigin, type PageRecords, type PageSeo, type SeoInput } from './seo.js';

const brotli = promisify(brotliCompress);
const gzipAsync = promisify(gzip);

/** To, co dostaje funkcja rysująca treść na serwerze (`render` z `entry-server`). */
export interface RenderInput {
  /** Adres żądania razem z `?…`, np. `/oferta?strona=2` — dla routera (`StaticRouter location`). */
  url: string;
  path: string;
  site: Site;
  page: PageDef | null;
  params: Record<string, string>;
  status: 200 | 404;
  /** Opublikowana treść dla tej podstrony — przekaż do `SiteProvider initialContent`. `null` — treść z kodu. */
  content: SiteContent | null;
  /** Magazyn danych ekranów — przekaż do `SiteProvider data` (`useSiteData`). */
  data: SiteDataStore;
}

export type RenderFn = (input: RenderInput) => string | Promise<string>;

export interface SiteServerOptions {
  /** Katalog ze zbudowaną stroną (`index.html` i pliki). */
  dist: string;
  /** Opis strony; strona z wersjami językowymi — opis każdego języka. */
  sites: Site | Site[];
  /** Rysowanie treści na serwerze. Bez niej robot dostaje nagłówek SEO, a treść rysuje przeglądarka. */
  render?: RenderFn;
  /** Adres API aplikacji (treść: `GET /smtailor/site`). Domyślnie zmienna `API_URL`. Bez adresu — treść z kodu. */
  apiUrl?: string;
  /**
   * Adres główny strony (`https://domena`) do adresów kanonicznych i mapy strony. Domyślnie: adres podany
   * przez API (app-kit `site.origin`), potem zmienna `SITE_URL`, na końcu adres, pod który przyszło żądanie.
   */
  origin?: string;
  /** Ustawienia dla przeglądarki pod `/runtime-config.js` (`window.SMTAILOR_RUNTIME`). Domyślnie `{ apiUrl }`. */
  runtime?: Record<string, unknown>;
  /** Identyfikator elementu, w którym aplikacja się rysuje. Domyślnie `root`. */
  rootId?: string;
  /** Jak długo treść z API jest świeża (ms). Domyślnie minuta; publikacja w SMTailor odświeża ją od razu. */
  contentTtlMs?: number;
  /** Ile najdłużej czekać na dane ekranów przy rysowaniu (ms). Domyślnie 4000. */
  dataTimeoutMs?: number;
  /**
   * Jak długo serwer trzyma dane ekranów (`useSiteData`: katalog sklepu, lista ofert) i strony z nimi narysowane
   * (0.11). Po tym czasie gość dostaje jeszcze poprzednią stronę, a nowa rysuje się w tle. Domyślnie 60 s.
   */
  dataTtlMs?: number;
  log?: (line: string) => void;
  fetch?: typeof fetch;
}

interface Published {
  content: SiteContent | null;
  version: number;
  publishedAt: string | null;
  origin: string;
  records: PageRecords | undefined;
  /** Zmienia się, gdy zmieni się cokolwiek, od czego zależy HTML. */
  stamp: string;
}

const EMPTY: Published = { content: null, version: 0, publishedAt: null, origin: '', records: undefined, stamp: 'start' };

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.map': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.avif': 'image/avif',
  '.gif': 'image/gif', '.ico': 'image/x-icon', '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.otf': 'font/otf',
  '.txt': 'text/plain; charset=utf-8', '.xml': 'application/xml; charset=utf-8', '.pdf': 'application/pdf', '.webmanifest': 'application/manifest+json',
  '.mp4': 'video/mp4', '.webm': 'video/webm', '.glb': 'model/gltf-binary', '.gltf': 'model/gltf+json', '.wasm': 'application/wasm',
};
const COMPRESSIBLE = /^(text\/|application\/(json|xml|manifest\+json|javascript)|image\/svg\+xml|model\/gltf\+json)/;

const scriptJson = (value: unknown) =>
  JSON.stringify(value).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');

const etagOf = (body: string | Buffer) => `W/"${createHash('sha1').update(body).digest('base64url')}"`;

/** Zmienne wyglądu jako reguła CSS do `<head>`; wartości, które mogłyby wyjść poza regułę, pomijamy. */
export function themeStyle(vars: Record<string, string>): string {
  const rules = Object.entries(vars)
    .filter(([name, value]) => /^--[A-Za-z0-9_-]+$/.test(name) && typeof value === 'string' && value !== '' && !/[<>{};\n\r\\]/.test(value))
    .map(([name, value]) => `${name}:${value}`);
  return rules.length ? `<style data-smtailor-theme>:root{${rules.join(';')}}</style>` : '';
}

/** Czeka na dane, o które poprosiły ekrany; wynik trafia do magazynu, a błąd oznacza „pobierze przeglądarka”. */
export async function settleSiteData(store: SiteDataStore, timeoutMs: number): Promise<void> {
  const waiting = [...store.pending.entries()];
  store.pending.clear();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<'timeout'>((done) => {
    timer = setTimeout(() => done('timeout'), timeoutMs);
  });
  await Promise.all(
    waiting.map(async ([key, promise]) => {
      try {
        const result = await Promise.race([promise, timeout]);
        if (result === 'timeout' || result === undefined) store.failed.add(key);
        else store.values[key] = result;
      } catch {
        store.failed.add(key);
      }
    }),
  );
  if (timer) clearTimeout(timer);
}

export interface SiteServer {
  /** Obsługa żądania — do własnego serwera HTTP albo testów. */
  handler: (req: IncomingMessage, res: ServerResponse) => void;
  /** Uruchamia serwer HTTP. */
  listen: (port?: number, host?: string) => Promise<Server>;
  /** Pobiera treść z API jeszcze raz (po publikacji w SMTailor). */
  refresh: () => Promise<{ version: number }>;
  close: () => Promise<void>;
}

export function createSiteServer(options: SiteServerOptions): SiteServer {
  const dist = resolve(options.dist);
  const sites = Array.isArray(options.sites) ? options.sites : [options.sites];
  if (!sites.length) throw new Error('Serwer strony: podaj opis strony (sites).');
  const apiUrl = trimOrigin(options.apiUrl ?? process.env.API_URL ?? '');
  const fixedOrigin = trimOrigin(options.origin ?? '');
  const envOrigin = trimOrigin(process.env.SITE_URL ?? '');
  const rootId = options.rootId || 'root';
  const ttl = options.contentTtlMs ?? 60_000;
  const dataTimeout = options.dataTimeoutMs ?? 4000;
  const dataTtl = options.dataTtlMs ?? 60_000;
  const log = options.log || ((line: string) => console.error(line));
  const doFetch = options.fetch || fetch;
  const runtime = options.runtime || { apiUrl };
  // Kto może pokazać stronę w ramce: edytor SMTailor (adresy z opisu strony).
  const frameAncestors = ["'self'", ...new Set(sites.flatMap((site) => site.previewOrigins))].join(' ');

  let template: Promise<string> | null = null;
  const loadTemplate = () => (template ||= readFile(join(dist, 'index.html'), 'utf8'));
  let warnedRoot = false;

  // ── Treść z API: świeża przez `ttl`, potem odświeżana w tle; publikacja odświeża od razu ──
  let published = EMPTY;
  let loadedAt = 0;
  let loading: Promise<Published> | null = null;

  async function getJson(path: string, timeoutMs: number): Promise<{ status: number; body: any }> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await doFetch(`${apiUrl}${path}`, { headers: { accept: 'application/json' }, signal: controller.signal });
      const body = response.ok ? await response.json() : null;
      return { status: response.status, body };
    } finally {
      clearTimeout(timer);
    }
  }

  async function load(): Promise<Published> {
    if (!apiUrl) return published;
    try {
      const [site, records] = await Promise.all([
        getJson('/smtailor/site', 5000),
        // Starsze API nie ma rekordów podstron — wtedy adresy z `:fragmentem` działają bez listy.
        getJson('/smtailor/site/records', 8000).catch(() => ({ status: 0, body: null })),
      ]);
      if (site.status !== 200 || !site.body || typeof site.body !== 'object') throw new Error(`API odpowiedziało ${site.status}`);
      const content = site.body.content && typeof site.body.content === 'object' ? (site.body.content as SiteContent) : null;
      const list = records.status === 200 && records.body && typeof records.body.records === 'object' ? (records.body.records as PageRecords) : undefined;
      const next: Published = {
        content,
        version: Number(site.body.version) || 0,
        publishedAt: typeof site.body.publishedAt === 'string' ? site.body.publishedAt : null,
        origin: /^https?:\/\//i.test(String(site.body.origin || '')) ? trimOrigin(String(site.body.origin)) : '',
        records: list,
        stamp: '',
      };
      next.stamp = createHash('sha1').update(JSON.stringify([next.version, next.publishedAt, next.origin, list ?? null])).digest('base64url');
      // Ta sama wersja: zostaje poprzedni obiekt treści (i wszystko, co z niego wyliczone).
      published = next.stamp === published.stamp ? published : next;
      loadedAt = Date.now();
    } catch (error) {
      log(`[smtailor-site] Treść z API niedostępna (${error instanceof Error ? error.message : error}) — zostaje poprzednia.`);
      // Kolejna próba za kilka sekund, nie przy każdym żądaniu.
      loadedAt = Date.now() - ttl + 5000;
    }
    return published;
  }

  // Nowe pobranie zawsze zaczyna się po trwającym: odpowiedź, o którą zapytano przed publikacją, nie może jej przykryć.
  function reload(): Promise<Published> {
    const previous = loading;
    const next: Promise<Published> = (previous ? previous.then(load, load) : load()).finally(() => {
      if (loading === next) loading = null;
    });
    loading = next;
    return next;
  }

  function current(force = false): Promise<Published> {
    if (!apiUrl) return Promise.resolve(published);
    if (force) return reload();
    if (Date.now() - loadedAt < ttl) return Promise.resolve(published);
    const pending = loading || reload();
    // Pierwsze wczytanie czeka na API; później odświeżanie idzie w tle.
    return loadedAt === 0 ? pending : Promise.resolve(published);
  }

  // Odświeżenie po publikacji. Adres jest otwarty (woła go API aplikacji), więc najwyżej jedno pobranie na sekundę;
  // prośba, która przyszła w trakcie pobierania, dostaje następne — nigdy wynik sprzed swojej publikacji.
  let refreshing: Promise<Published> | null = null;
  let refreshQueued: Promise<Published> | null = null;
  let refreshedAt = 0;
  function refreshNow(): Promise<Published> {
    if (refreshQueued) return refreshQueued;
    const run = () => {
      const started: Promise<Published> = (async () => {
        const wait = refreshedAt + 1000 - Date.now();
        if (wait > 0) await new Promise((done) => setTimeout(done, wait));
        refreshedAt = Date.now();
        return current(true);
      })().finally(() => {
        if (refreshing === started) refreshing = null;
      });
      refreshing = started;
      return started;
    };
    if (!refreshing) return run();
    const queued: Promise<Published> = refreshing.then(
      () => {
        refreshQueued = null;
        return run();
      },
      () => {
        refreshQueued = null;
        return run();
      },
    );
    refreshQueued = queued;
    return queued;
  }

  // ── Dane ekranów: pobrane raz służą wszystkim podstronom przez `dataTtl` (katalog sklepu, lista ofert) ──
  const dataCache = new Map<string, { value: unknown; at: number }>();
  const MAX_DATA = 200;
  const cachedData = (key: string): unknown => {
    const hit = dataCache.get(key);
    return hit && Date.now() - hit.at < dataTtl ? hit.value : undefined;
  };
  const keepData = (key: string, value: unknown) => {
    dataCache.delete(key);
    if (dataCache.size >= MAX_DATA) dataCache.delete(dataCache.keys().next().value!);
    dataCache.set(key, { value, at: Date.now() });
  };

  // ── CSS biblioteki wariantów pod stałym adresem (skrót w nazwie — przeglądarka trzyma go rok) ──
  const blockSheets = new Map<string, string>();
  const blockSheetFor = (site: Site): { href: string; id: string } | null => {
    const library = site.blocks;
    if (!library || !library.css) return null;
    const hash = createHash('sha1').update(library.css).digest('base64url').slice(0, 12);
    blockSheets.set(hash, library.css);
    return { href: `/__smtailor/blocks-${hash}.css`, id: `${library.name}@${library.version}` };
  };
  for (const site of sites) blockSheetFor(site);

  // ── Gotowe podstrony: HTML liczony raz na wersję treści; strona z danymi ekranów — odświeżana co `dataTtl` ──
  type Page = { status: number; html: string; etag: string; robots: string; expires: number };
  type PageEntry = { stamp: string; page: Page; rebuilding: Promise<void> | null };
  const pages = new Map<string, PageEntry>();
  const MAX_PAGES = 500;
  const MAX_PAGES_BYTES = 48 * 1024 * 1024;
  let pagesBytes = 0;
  const dropPage = (key: string) => {
    const entry = pages.get(key);
    if (!entry) return;
    pagesBytes -= entry.page.html.length;
    pages.delete(key);
  };
  const keepPage = (key: string, stamp: string, built: Page) => {
    dropPage(key);
    while (pages.size && (pages.size >= MAX_PAGES || pagesBytes + built.html.length > MAX_PAGES_BYTES)) dropPage(pages.keys().next().value!);
    pages.set(key, { stamp, page: built, rebuilding: null });
    pagesBytes += built.html.length;
  };

  const originFor = (state: Published, req: IncomingMessage) => {
    if (fixedOrigin) return fixedOrigin;
    if (state.origin) return state.origin;
    if (envOrigin) return envOrigin;
    const host = String(req.headers['x-forwarded-host'] || req.headers.host || 'localhost').split(',')[0]!.trim();
    const proto = String(req.headers['x-forwarded-proto'] || 'http').split(',')[0]!.trim();
    return `${proto === 'https' ? 'https' : 'http'}://${host}`;
  };

  const seoInput = (state: Published, origin: string, defaultLang: string): SeoInput => ({
    sites,
    content: state.content,
    origin,
    records: state.records,
    publishedAt: state.publishedAt,
    defaultLang,
  });

  // Odświeżenie na prośbę API (publikacja treści, zmiana danych aplikacji): nowa treść i dane ekranów pobrane od nowa.
  async function refreshAll(): Promise<Published> {
    const state = await refreshNow();
    dataCache.clear();
    for (const [key, entry] of [...pages]) if (entry.page.expires) dropPage(key);
    return state;
  }

  type Rendered = { body: string; data: Record<string, unknown>; content: SiteContent | null; usedData: boolean; failedData: boolean };
  async function renderBody(seo: PageSeo, url: string, state: Published): Promise<Rendered | null> {
    if (!options.render) return null;
    // Treść dla przeglądarki: cała w języku podstrony, a gdy jest duża — tylko ta podstrona (ekrany zawsze wszystkie).
    const language = seo.site.language;
    let content = sliceContent(state.content, { language });
    if (content && JSON.stringify(content).length > 64_000) content = sliceContent(state.content, { language, pages: seo.page ? [seo.page.id] : [] });
    const store = createSiteDataStore();
    store.cached = cachedData;
    const input: RenderInput = { url, path: cleanPath(url), site: seo.site, page: seo.page, params: seo.params, status: seo.status, content, data: store };
    let body = await options.render(input);
    // Ekrany poprosiły o dane: czekamy i rysujemy jeszcze raz (najwyżej dwa razy — dane zależne od danych).
    for (let pass = 0; pass < 2 && store.pending.size; pass += 1) {
      const asked = [...store.pending.keys()];
      await settleSiteData(store, dataTimeout);
      for (const key of asked) if (Object.prototype.hasOwnProperty.call(store.values, key)) keepData(key, store.values[key]);
      body = await options.render(input);
    }
    return { body, data: store.values, content, usedData: Object.keys(store.values).length > 0 || store.failed.size > 0, failedData: store.failed.size > 0 || store.pending.size > 0 };
  }

  async function buildPage(url: string, state: Published, origin: string, withBody: boolean): Promise<Page> {
    const html = await loadTemplate();
    const defaultLang = /<html[^>]*\slang=["']([^"']+)["']/i.exec(html)?.[1] || 'pl';
    const seo = pageSeo(seoInput(state, origin, defaultLang), url);
    let rendered: Rendered | null = null;
    if (withBody) {
      try {
        rendered = await renderBody(seo, url, state);
      } catch (error) {
        // Błąd rysowania nie psuje strony: robot dostaje nagłówek SEO, a treść narysuje przeglądarka.
        log(`[smtailor-site] Nie udało się narysować ${cleanPath(url)} na serwerze: ${error instanceof Error ? error.stack || error.message : error}`);
      }
    }
    let extra = '';
    let out = html;
    if (rendered) {
      const root = new RegExp(`(<div[^>]*\\sid=["']${rootId}["'][^>]*>)\\s*(</div>)`, 'i');
      if (root.test(out)) {
        const browser: ServerState = { content: rendered.content, head: { path: cleanPath(url), title: seo.title, description: seo.description }, data: rendered.data };
        // Wygląd z SMTailor od razu w HTML (0.11): zmienne wyglądu i CSS wariantów — strona nie miga domyślnymi kolorami.
        const look: string[] = [];
        try {
          const resolved = seo.site.resolve(rendered.content);
          const theme = themeStyle(seo.site.css(resolved.theme));
          if (theme) look.push(theme);
          const sheet = usesBlocks(seo.site, resolved) ? blockSheetFor(seo.site) : null;
          if (sheet) look.push(`<link rel="stylesheet" href="${sheet.href}" data-smtailor-blocks="${sheet.id.replace(/[^A-Za-z0-9@._/-]/g, '')}" />`);
        } catch (error) {
          log(`[smtailor-site] Wygląd strony nie trafił do HTML (${error instanceof Error ? error.message : error}) — ustawi go przeglądarka.`);
        }
        extra = [...look, `<script>window.${SERVER_STATE_KEY}=${scriptJson(browser)}</script>`].join('\n    ');
        out = out.replace(root, (_all, open: string, close: string) => `${open}${rendered!.body}${close}`);
      } else if (!warnedRoot) {
        warnedRoot = true;
        log(`[smtailor-site] W index.html nie ma pustego <div id="${rootId}"></div> — treść rysuje tylko przeglądarka.`);
      }
    }
    out = injectSeo(out, seo, extra);
    // Strona z danymi ekranów żyje `dataTtl`; gdy danych nie udało się pobrać — kilka sekund, żeby spróbować ponownie.
    const expires = !rendered || !rendered.usedData ? 0 : Date.now() + (rendered.failedData ? Math.min(5000, dataTtl) : dataTtl);
    return { status: seo.status, html: out, etag: etagOf(out), robots: seo.indexable ? '' : seo.robots, expires };
  }

  async function page(url: string, req: IncomingMessage, preview: boolean): Promise<Page> {
    const state = await current();
    const origin = originFor(state, req);
    const search = url.includes('?');
    // Podgląd w edytorze: zwykła strona w przeglądarce (edytor sam przysyła treść), bez rysowania na serwerze.
    if (preview) return buildPage(url, state, origin, false);
    // Adres z `?…` rysujemy za każdym razem (strona może od niego zależeć), bez `?…` — raz na wersję treści.
    if (search) return buildPage(url, state, origin, true);
    const key = `${origin}|${cleanPath(url)}`;
    const stamp = state.stamp;
    const hit = pages.get(key);
    if (hit && hit.stamp === stamp) {
      if (!hit.page.expires || Date.now() < hit.page.expires) return hit.page;
      // Dane ekranów się zestarzały: gość dostaje poprzednią stronę od razu, nowa rysuje się w tle (jedna naraz).
      hit.rebuilding ||= buildPage(url, state, origin, true)
        .then((built) => {
          if (pages.get(key) === hit) keepPage(key, stamp, built);
        })
        .catch((error) => log(`[smtailor-site] Odświeżenie ${cleanPath(url)}: ${error instanceof Error ? error.message : error}`))
        .finally(() => {
          hit.rebuilding = null;
        });
      return hit.page;
    }
    const built = await buildPage(url, state, origin, true);
    keepPage(key, stamp, built);
    return built;
  }

  // ── Pliki: skompresowane wersje w pamięci ──
  const compressed = new Map<string, { br?: Buffer; gzip?: Buffer }>();

  async function send(req: IncomingMessage, res: ServerResponse, status: number, type: string, body: Buffer | string, headers: Record<string, string> = {}, cacheKey = '') {
    const etag = headers.ETag;
    if (etag && status === 200 && req.headers['if-none-match'] === etag) {
      res.writeHead(304, { ...headers, 'Content-Type': type });
      res.end();
      return;
    }
    let payload = typeof body === 'string' ? Buffer.from(body) : body;
    const out: Record<string, string> = { 'Content-Type': type, ...headers };
    const accepts = String(req.headers['accept-encoding'] || '');
    if (COMPRESSIBLE.test(type) && payload.length > 1024) {
      out.Vary = 'Accept-Encoding';
      const encoding = /\bbr\b/.test(accepts) ? 'br' : /\bgzip\b/.test(accepts) ? 'gzip' : '';
      if (encoding) {
        const cached = cacheKey ? compressed.get(cacheKey) : undefined;
        let packed = cached?.[encoding];
        if (!packed) {
          packed = encoding === 'br' ? await brotli(payload, { params: { [zlib.BROTLI_PARAM_QUALITY]: cacheKey ? 9 : 4 } }) : await gzipAsync(payload, { level: 6 });
          if (cacheKey && payload.length < 4_000_000) compressed.set(cacheKey, { ...cached, [encoding]: packed });
        }
        payload = packed;
        out['Content-Encoding'] = encoding;
      }
    }
    out['Content-Length'] = String(payload.length);
    res.writeHead(status, out);
    res.end(req.method === 'HEAD' ? undefined : payload);
  }

  const security = (): Record<string, string> => ({
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Content-Security-Policy': `frame-ancestors ${frameAncestors}`,
  });

  async function staticFile(req: IncomingMessage, res: ServerResponse, pathname: string): Promise<boolean> {
    let decoded: string;
    try {
      decoded = decodeURIComponent(pathname);
    } catch {
      return false;
    }
    if (decoded.includes('\0')) return false;
    const file = normalize(join(dist, decoded));
    if (file !== dist && !file.startsWith(dist + sep)) return false;
    if (file === join(dist, 'index.html')) return false;
    let info;
    try {
      info = await stat(file);
    } catch {
      return false;
    }
    if (!info.isFile()) return false;
    const type = TYPES[extname(file).toLowerCase()] || 'application/octet-stream';
    const body = await readFile(file);
    // Pliki Vite mają skrót w nazwie — przeglądarka może je trzymać rok; reszta godzinę.
    const cache = /^\/assets\//.test(pathname) ? 'public, max-age=31536000, immutable' : 'public, max-age=3600';
    const etag = `W/"${info.size.toString(36)}-${Math.round(info.mtimeMs).toString(36)}"`;
    await send(req, res, 200, type, body, { 'Cache-Control': cache, ETag: etag, 'X-Content-Type-Options': 'nosniff' }, `${file}:${etag}`);
    return true;
  }

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const raw = req.url || '/';
    const [rawPath = '/', query = ''] = raw.split('?', 2) as [string, string?];
    const pathname = rawPath.replace(/\/{2,}/g, '/') || '/';

    if (pathname === '/__smtailor/refresh') {
      if (req.method !== 'POST') return void (await send(req, res, 405, 'application/json; charset=utf-8', '{"error":"POST"}', { Allow: 'POST' }));
      const state = await refreshAll();
      return void (await send(req, res, 200, 'application/json; charset=utf-8', JSON.stringify({ refreshed: true, version: state.version }), { 'Cache-Control': 'no-store' }));
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      return void (await send(req, res, 405, 'text/plain; charset=utf-8', 'Method Not Allowed', { Allow: 'GET, HEAD' }));
    }
    if (pathname === '/__smtailor/health') {
      return void (await send(req, res, 200, 'application/json; charset=utf-8', '{"ok":true}', { 'Cache-Control': 'no-store' }));
    }
    if (pathname === '/runtime-config.js') {
      return void (await send(req, res, 200, 'text/javascript; charset=utf-8', `window.SMTAILOR_RUNTIME = ${scriptJson(runtime)};\n`, { 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' }));
    }
    const sheet = /^\/__smtailor\/blocks-([A-Za-z0-9_-]{12})\.css$/.exec(pathname);
    if (sheet) {
      const css = blockSheets.get(sheet[1]!);
      if (css === undefined) return void (await send(req, res, 404, 'text/plain; charset=utf-8', 'Not Found', { 'Cache-Control': 'no-cache', 'X-Robots-Tag': 'noindex' }));
      return void (await send(req, res, 200, 'text/css; charset=utf-8', css, { 'Cache-Control': 'public, max-age=31536000, immutable', ETag: `W/"${sheet[1]}"`, 'X-Content-Type-Options': 'nosniff' }, `blocks:${sheet[1]}`));
    }
    if (pathname === '/robots.txt' || pathname === '/sitemap.xml') {
      const state = await current();
      const origin = originFor(state, req);
      const input = seoInput(state, origin, 'pl');
      const body = pathname === '/robots.txt' ? robotsTxt(input) : sitemapXml(sitemapEntries(input));
      const type = pathname === '/robots.txt' ? 'text/plain; charset=utf-8' : 'application/xml; charset=utf-8';
      return void (await send(req, res, 200, type, body, { 'Cache-Control': 'public, max-age=300', ETag: etagOf(body) }));
    }
    if (pathname !== '/' && (await staticFile(req, res, pathname))) return;

    // Plik, którego nie ma (np. stary /assets/…js): 404 bez strony — robot nie dostaje HTML pod adresem pliku.
    if (/\.[a-z0-9]{2,5}$/i.test(pathname) && !/\.html?$/i.test(pathname)) {
      return void (await send(req, res, 404, 'text/plain; charset=utf-8', 'Not Found', { 'Cache-Control': 'no-cache', 'X-Robots-Tag': 'noindex' }));
    }
    // Jeden adres podstrony: bez ukośnika na końcu i bez powtórzonych ukośników.
    const clean = cleanPath(pathname);
    if (clean !== rawPath) {
      res.writeHead(308, { Location: `${clean}${query ? `?${query}` : ''}`, 'Cache-Control': 'public, max-age=3600' });
      return void res.end();
    }
    // Stary adres podstrony: przekierowanie na stałe pod nowy (z zachowaniem `?…`).
    const moved = sites.map((site) => site.redirects[clean]).find(Boolean);
    if (moved) {
      const joined = query && !moved.includes('#') ? `${moved}${moved.includes('?') ? '&' : '?'}${query}` : moved;
      res.writeHead(301, { Location: joined, 'Cache-Control': 'public, max-age=3600' });
      return void res.end();
    }
    const preview = new URLSearchParams(query).has(PREVIEW_PARAM);
    const built = await page(`${clean}${query ? `?${query}` : ''}`, req, preview);
    await send(req, res, built.status, 'text/html; charset=utf-8', built.html, {
      'Cache-Control': 'no-cache',
      ETag: built.etag,
      ...(built.robots ? { 'X-Robots-Tag': built.robots } : {}),
      ...security(),
    });
  }

  const handler = (req: IncomingMessage, res: ServerResponse) => {
    handle(req, res).catch((error) => {
      log(`[smtailor-site] ${req.method} ${req.url}: ${error instanceof Error ? error.stack || error.message : error}`);
      if (!res.headersSent) res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end('Internal Server Error');
    });
  };

  let server: Server | null = null;
  return {
    handler,
    async listen(port = Number(process.env.PORT) || 3000, host = process.env.HOST || '0.0.0.0') {
      await loadTemplate();
      // Treść wczytujemy przed pierwszym żądaniem; brak API nie zatrzymuje startu.
      await current().catch(() => undefined);
      server = createServer(handler);
      await new Promise<void>((done, fail) => {
        server!.once('error', fail);
        server!.listen(port, host, () => done());
      });
      return server;
    },
    async refresh() {
      const state = await refreshAll();
      return { version: state.version };
    },
    close: () =>
      new Promise<void>((done) => {
        if (!server) return done();
        server.close(() => done());
        server.closeAllConnections?.();
        server = null;
      }),
  };
}
