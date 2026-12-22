/**
 * Panel osadzony w ramce (np. w SMTailor).
 *
 * Strona nadrzędna podaje adres API i token przez `postMessage`, a panel odpowiada, gdy
 * jest gotowy albo gdy serwer odrzuci token. Panel przyjmuje wiadomości tylko od okna
 * nadrzędnego i tylko z dozwolonej domeny. Token jest trzymany wyłącznie w pamięci.
 *
 * Panel → strona:   { source: 'smtailor-admin', type: 'ready' | 'unauthorized' | 'navigate', path? }
 * Strona → panel:   { source: 'smtailor-host', type: 'init', api, token, start? }
 *                   { source: 'smtailor-host', type: 'token', token }
 */

export interface HostInit {
  api: string;
  token: string;
  start?: string;
}

export interface HostBridge {
  token(): string | null;
  unauthorized(): void;
  navigated(path: string): void;
}

const HOST = 'smtailor-host';
const PANEL = 'smtailor-admin';

function safeApi(value: unknown): string | null {
  if (typeof value !== 'string' || !value) return null;
  if (value.startsWith('/')) return value;
  try {
    const url = new URL(value);
    if (url.protocol === 'https:') return value;
    if (url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) return value;
  } catch {
    /* zły adres */
  }
  return null;
}

/** Czeka na `init` od strony nadrzędnej. Zwraca dane startowe i most do dalszej rozmowy. */
export function connectToHost(parentOrigin: string | undefined): Promise<{ init: HostInit; bridge: HostBridge }> {
  const allowed = parentOrigin || window.location.origin;
  const post = (message: Record<string, unknown>) => {
    if (window.parent && window.parent !== window) window.parent.postMessage({ source: PANEL, ...message }, allowed);
  };
  let token: string | null = null;

  return new Promise((resolve) => {
    let started = false;
    window.addEventListener('message', (event: MessageEvent) => {
      if (event.source !== window.parent || event.origin !== allowed) return;
      const data = event.data;
      if (!data || typeof data !== 'object' || data.source !== HOST) return;
      if (typeof data.token === 'string' && data.token) token = data.token;
      if (data.type === 'init' && !started) {
        const api = safeApi(data.api);
        if (!api || !token) return;
        started = true;
        resolve({
          init: { api, token, ...(typeof data.start === 'string' && data.start.startsWith('/') ? { start: data.start } : {}) },
          bridge: {
            token: () => token,
            unauthorized: () => post({ type: 'unauthorized' }),
            navigated: (path: string) => post({ type: 'navigate', path }),
          },
        });
      }
    });
    post({ type: 'ready' });
  });
}
