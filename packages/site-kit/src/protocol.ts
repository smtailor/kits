// Kontrakt smtailor.site/1: podgląd strony w edytorze SMTailor.
// Edytor otwiera stronę w ramce z parametrem ?smtailor-preview=1 i rozmawia z nią przez postMessage:
//   strona → edytor   { source: 'smtailor-site', type: 'ready', contract, manifest, path }
//                     { source: 'smtailor-site', type: 'location', path, page }
//                     { source: 'smtailor-site', type: 'select', target }
//   edytor → strona   { source: 'smtailor-editor', type: 'hello' }            (prośba o „ready”)
//                     { source: 'smtailor-editor', type: 'content', content }  (szkic do pokazania)
//                     { source: 'smtailor-editor', type: 'navigate', path }
//                     { source: 'smtailor-editor', type: 'highlight', target }
// Strona przyjmuje wiadomości tylko od rodzica z dozwolonego adresu (previewOrigins).
import type { SiteContent, SiteManifest } from './define.js';

export const SITE_CONTRACT = 'smtailor.site/1';
export const KIT_VERSION = '0.3.0';
export const PREVIEW_PARAM = 'smtailor-preview';
export const DEFAULT_PREVIEW_ORIGINS = ['https://smtailor.com', 'https://*.smtailor.com'];

export type PreviewTarget = { kind: 'section'; page: string; id: string } | { kind: 'screen'; screen: string } | { kind: 'theme' };

export type SiteMessage =
  | { source: 'smtailor-site'; type: 'ready'; contract: string; manifest: SiteManifest; path: string; page: string | null }
  | { source: 'smtailor-site'; type: 'location'; path: string; page: string | null }
  | { source: 'smtailor-site'; type: 'select'; target: PreviewTarget };

export type EditorMessage =
  | { source: 'smtailor-editor'; type: 'hello' }
  | { source: 'smtailor-editor'; type: 'content'; content: SiteContent }
  | { source: 'smtailor-editor'; type: 'navigate'; path: string }
  | { source: 'smtailor-editor'; type: 'highlight'; target: PreviewTarget | null };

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
  return message.source === 'smtailor-editor' && ['hello', 'content', 'navigate', 'highlight'].includes(String(message.type));
}
