// Kontrakt smtailor.site/1: podgląd strony w edytorze SMTailor.
// Edytor otwiera stronę w ramce z parametrem ?smtailor-preview=1 i rozmawia z nią przez postMessage:
//   strona → edytor   { source: 'smtailor-site', type: 'ready', contract, manifest, path }
//                     { source: 'smtailor-site', type: 'location', path, page }
//                     { source: 'smtailor-site', type: 'select', target }
//                     { source: 'smtailor-site', type: 'frame', hover, selected, width, height }  (0.4: położenie
//                       wskazanego i zaznaczonego elementu — edytor rysuje obok ramki etykietę i przyciski)
//   edytor → strona   { source: 'smtailor-editor', type: 'hello' }            (prośba o „ready”)
//                     { source: 'smtailor-editor', type: 'content', content }  (szkic do pokazania)
//                     { source: 'smtailor-editor', type: 'navigate', path }
//                     { source: 'smtailor-editor', type: 'highlight', target }
//                     { source: 'smtailor-editor', type: 'mode', mode, scale } (0.4: „edit” — kliknięcie zaznacza,
//                       „browse” — strona działa jak u klienta; scale — pomniejszenie ramki w edytorze)
// Strona przyjmuje wiadomości tylko od rodzica z dozwolonego adresu (previewOrigins).
import type { SiteContent, SiteManifest } from './define.js';

export const SITE_CONTRACT = 'smtailor.site/1';
export const KIT_VERSION = '0.11.0';
export const PREVIEW_PARAM = 'smtailor-preview';
export const DEFAULT_PREVIEW_ORIGINS = ['https://smtailor.com', 'https://*.smtailor.com'];

export type PreviewTarget = { kind: 'section'; page: string; id: string } | { kind: 'screen'; screen: string } | { kind: 'theme' };

/** Role kolorów sekcji — jak w edytorze stron SMTailor. */
export const COLOR_ROLES = ['background', 'text', 'accent', 'surface'] as const;
export type ColorRole = (typeof COLOR_ROLES)[number];

/** Położenie elementu w oknie strony (px), z nazwą do etykiety w edytorze. */
export type PreviewBox = { target: PreviewTarget; label: string; top: number; left: number; width: number; height: number };

export type PreviewMode = 'edit' | 'browse';

export type SiteMessage =
  | { source: 'smtailor-site'; type: 'ready'; contract: string; manifest: SiteManifest; path: string; page: string | null }
  | { source: 'smtailor-site'; type: 'location'; path: string; page: string | null }
  | { source: 'smtailor-site'; type: 'select'; target: PreviewTarget }
  | { source: 'smtailor-site'; type: 'frame'; hover: PreviewBox | null; selected: PreviewBox | null; width: number; height: number };

export type EditorMessage =
  | { source: 'smtailor-editor'; type: 'hello' }
  | { source: 'smtailor-editor'; type: 'content'; content: SiteContent }
  | { source: 'smtailor-editor'; type: 'navigate'; path: string }
  | { source: 'smtailor-editor'; type: 'highlight'; target: PreviewTarget | null }
  | { source: 'smtailor-editor'; type: 'mode'; mode: PreviewMode; scale?: number };

const escape = (value: string) => value.replace(/[.+?^${}()|[\]\\]/g, '\\$&');

/** Czy adres (origin) pasuje do któregoś wzorca, np. `https://*.smtailor.com`, `http://localhost:*`. */
export function originAllowed(origin: string, patterns: string[]): boolean {
  if (!origin || origin === 'null') return false;
  return patterns.some((pattern) => {
    const match = /^(https?):\/\/([^/:]+)(?::(\d+|\*))?$/.exec(String(pattern).trim());
    if (!match) return false;
    const [, scheme, host, port] = match;
    const hostRe = host.startsWith('*.') ? `(?:[a-z0-9-]+\\.)+${escape(host.slice(2))}` : escape(host);
    const portRe = port === '*' ? '(?::\\d+)?' : port ? `:${port}` : '';
    return new RegExp(`^${scheme}://${hostRe}${portRe}$`, 'i').test(origin);
  });
}

export function isEditorMessage(data: unknown): data is EditorMessage {
  if (!data || typeof data !== 'object') return false;
  const message = data as { source?: unknown; type?: unknown };
  return message.source === 'smtailor-editor' && ['hello', 'content', 'navigate', 'highlight', 'mode'].includes(String(message.type));
}

/** Klucz elementu do zaznaczenia w podglądzie: `section:<strona>:<id>`, `screen:<ekran>`. */
export function targetKey(target: PreviewTarget | null | undefined): string {
  if (!target) return '';
  if (target.kind === 'section') return `section:${target.page}:${target.id}`;
  if (target.kind === 'screen') return `screen:${target.screen}`;
  return 'theme';
}

export function parseTargetKey(key: string | null | undefined): PreviewTarget | null {
  const parts = String(key || '').split(':');
  if (parts[0] === 'section' && parts.length === 3 && parts[1] && parts[2]) return { kind: 'section', page: parts[1], id: parts[2] };
  if (parts[0] === 'screen' && parts.length === 2 && parts[1]) return { kind: 'screen', screen: parts[1] };
  if (parts[0] === 'theme' && parts.length === 1) return { kind: 'theme' };
  return null;
}
