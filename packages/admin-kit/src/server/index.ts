import { cpSync, createReadStream, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { extname, join, normalize, sep } from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';

export interface ServeAdminOptions {
  /** Adres API z app-kit (tam, gdzie zamontowano `kit.router()`). Domyślnie `/smtailor`. */
  api?: string;
  /** Tytuł karty przeglądarki przed zalogowaniem. Po zalogowaniu panel pokazuje nazwę aplikacji z API. */
  title?: string;
  /** Ścieżka panelu widziana przez przeglądarkę. Domyślnie miejsce montowania (`req.baseUrl`). */
  base?: string;
  /** Strony, które mogą osadzić panel w ramce (CSP frame-ancestors). Domyślnie tylko ta sama domena. */
  frameAncestors?: string[];
  /** Katalog z gotowym panelem; domyślnie dołączony do paczki. */
  root?: string;
}

/** Katalog z gotowym panelem dołączonym do paczki. */
export const panelDir = join(__dirname, '..', 'panel');

interface PanelPageConfig {
  api: string;
  base: string;
  title: string;
  embedded?: boolean;
  parentOrigin?: string;
}

type Req = IncomingMessage & { baseUrl?: string; originalUrl?: string };
type Next = (error?: unknown) => void;

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
};

function escapeAttr(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function cleanBase(value: string): string {
  const trimmed = `/${value}`.replace(/\/{2,}/g, '/').replace(/\/$/, '');
  return /^[A-Za-z0-9/_.~-]*$/.test(trimmed) ? trimmed : '';
}

function renderIndex(template: string, config: PanelPageConfig): string {
  return template
    .replace(/<head>(\s*<meta charset="utf-8" \/>)?/, (head) => `${head}\n    <base href="${escapeAttr(config.base)}/">\n    <meta name="smtailor-admin" content="${escapeAttr(JSON.stringify(config))}">`)
    .replace(/<title>[^<]*<\/title>/, `<title>${escapeAttr(config.title)}</title>`);
}

export interface ExportPanelOptions {
  /** Ścieżka, pod którą przeglądarka zobaczy panel, np. `/admin-kit`. */
  base: string;
  title?: string;
  /** Panel w ramce: adres API i token poda strona nadrzędna (np. SMTailor). */
  embedded?: boolean;
  /** Adres API, gdy panel nie jest osadzony. */
  api?: string;
  /** Domena strony nadrzędnej, gdy jest inna niż domena panelu. */
  parentOrigin?: string;
  /** Katalog z gotowym panelem; domyślnie dołączony do paczki. */
  root?: string;
}

/**
 * Kopiuje gotowy panel do katalogu plików statycznych innej aplikacji (np. `public/admin-kit`)
 * z wpisaną konfiguracją. Tak SMTailor osadza panele aplikacji u siebie.
 */
export function exportPanel(targetDir: string, options: ExportPanelOptions): void {
  const base = cleanBase(options.base);
  if (!base) throw new Error('[smtailor] exportPanel: podaj ścieżkę panelu, np. /admin-kit.');
  const source = options.root ?? panelDir;
  const template = readFileSync(join(source, 'index.html'), 'utf8');
  mkdirSync(targetDir, { recursive: true });
  cpSync(source, targetDir, { recursive: true });
  const config: PanelPageConfig = {
    api: options.embedded ? '' : (options.api ?? '/smtailor').replace(/\/$/, ''),
    base,
    title: options.title ?? 'Panel',
    ...(options.embedded ? { embedded: true } : {}),
    ...(options.parentOrigin ? { parentOrigin: options.parentOrigin } : {}),
  };
  writeFileSync(join(targetDir, 'index.html'), renderIndex(template, config));
}

function originOf(url: string): string | null {
  try {
    return /^https?:\/\//i.test(url) ? new URL(url).origin : null;
  } catch {
    return null;
  }
}

/**
 * Panel administracyjny jako middleware (Express, Connect albo czysty `http`).
 *
 * ```js
 * const { serveAdmin } = require('@smtailor/admin-kit');
 * app.use('/smtailor', kit.router());
 * app.use('/admin', serveAdmin({ api: '/smtailor' }));
 * ```
 */
export function serveAdmin(options: ServeAdminOptions = {}) {
  const root = options.root ?? panelDir;
  const api = (options.api ?? '/smtailor').replace(/\/$/, '');
  let template: string | null = null;

  const loadTemplate = () => {
    if (template === null) {
      try {
        template = readFileSync(join(root, 'index.html'), 'utf8');
      } catch {
        throw new Error(`[smtailor] Brak zbudowanego panelu w ${root}. Uruchom „npm run build” w paczce @smtailor/admin-kit.`);
      }
    }
    return template;
  };
  // Błąd budowy widać od razu przy starcie aplikacji, a nie przy pierwszym wejściu na panel.
  loadTemplate();

  const apiOrigin = originOf(api);
  const csp = [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: https:",
    "font-src 'self' data:",
    `connect-src 'self'${apiOrigin ? ` ${apiOrigin}` : ''}`,
    `frame-ancestors 'self'${options.frameAncestors?.length ? ` ${options.frameAncestors.join(' ')}` : ''}`,
    "base-uri 'self'",
    "form-action 'self'",
    "object-src 'none'",
  ].join('; ');

  const sendIndex = (req: Req, res: ServerResponse) => {
    const base = cleanBase(options.base ?? req.baseUrl ?? '');
    const html = renderIndex(loadTemplate(), { api, base, title: options.title ?? 'Panel' });
    res.statusCode = 200;
    res.setHeader('Content-Type', TYPES['.html']);
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Content-Security-Policy', csp);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.end(req.method === 'HEAD' ? undefined : html);
  };

  return function smtailorAdmin(req: Req, res: ServerResponse, next?: Next) {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      if (next) return next();
      res.statusCode = 405;
      return res.end();
    }
    let path: string;
    try {
      path = decodeURIComponent((req.url || '/').split('?')[0]);
    } catch {
      res.statusCode = 400;
      return res.end();
    }

    if (path === '' || path === '/' || path === '/index.html') return sendIndex(req, res);

    const extension = extname(path);
    if (!extension) return sendIndex(req, res); // ścieżka panelu, np. /r/users/123

    const file = normalize(join(root, path));
    if (!file.startsWith(root.endsWith(sep) ? root : root + sep)) {
      res.statusCode = 404;
      return res.end();
    }
    let size: number;
    try {
      const stats = statSync(file);
      if (!stats.isFile()) throw new Error('not a file');
      size = stats.size;
    } catch {
      if (next) return next();
      res.statusCode = 404;
      return res.end();
    }
    res.statusCode = 200;
    res.setHeader('Content-Type', TYPES[extension] ?? 'application/octet-stream');
    res.setHeader('Content-Length', String(size));
    res.setHeader('X-Content-Type-Options', 'nosniff');
    // Pliki w assets/ mają skrót w nazwie, więc mogą być trzymane w pamięci przeglądarki na zawsze.
    res.setHeader('Cache-Control', path.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'public, max-age=3600');
    if (req.method === 'HEAD') return res.end();
    createReadStream(file).on('error', () => res.destroy()).pipe(res);
  };
}
