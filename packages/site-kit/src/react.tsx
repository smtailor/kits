// Strona w przeglądarce: treść z aplikacji (opublikowana) albo z edytora SMTailor (podgląd szkicu).
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { ResolvedContent, SectionInstance, Site, SiteContent, Values } from './define.js';
import { PREVIEW_PARAM, SITE_CONTRACT, isEditorMessage, originAllowed, type PreviewTarget, type SiteMessage } from './protocol.js';

export { fill, paragraphs, lines } from './format.js';

type SiteState = {
  site: Site;
  content: ResolvedContent;
  preview: boolean;
  ready: boolean;
  selected: PreviewTarget | null;
  select: (target: PreviewTarget) => void;
};

const SiteContext = createContext<SiteState | null>(null);

let previewFlag: boolean | null = null;

/**
 * Czy strona jest w podglądzie edytora: w ramce i otwarta z ?smtailor-preview. Liczone raz, przy pierwszym
 * wywołaniu — przejścia między stronami w aplikacji (router) nie wyłączają podglądu.
 */
export function isPreview(): boolean {
  if (previewFlag !== null) return previewFlag;
  if (typeof window === 'undefined') return false;
  let framed = false;
  try {
    framed = window.parent !== window;
  } catch {
    framed = true;
  }
  previewFlag = framed && new URLSearchParams(window.location.search).has(PREVIEW_PARAM);
  return previewFlag;
}

/** Tylko do testów. */
export function resetPreviewFlag(value: boolean | null = null) {
  previewFlag = value;
}

const cacheKey = (site: Site) => `smtailor-site:${site.name}`;

function readCache(site: Site): SiteContent | null {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(cacheKey(site)) : null;
    return raw ? (JSON.parse(raw) as SiteContent) : null;
  } catch {
    return null;
  }
}

function writeCache(site: Site, content: SiteContent | null) {
  try {
    if (typeof localStorage === 'undefined') return;
    if (content) localStorage.setItem(cacheKey(site), JSON.stringify(content));
    else localStorage.removeItem(cacheKey(site));
  } catch {
    // Pełna albo wyłączona pamięć przeglądarki: strona pobierze treść następnym razem.
  }
}

const PREVIEW_CSS = `
[data-smtailor-section]{position:relative;cursor:pointer}
[data-smtailor-section]::after{content:"";position:absolute;inset:-4px;border-radius:10px;pointer-events:none;outline:2px solid transparent;transition:outline-color .12s}
[data-smtailor-section]:hover::after{outline-color:rgba(64,120,255,.45)}
[data-smtailor-section][data-smtailor-selected]::after{outline-color:#4078ff}
[data-smtailor-section][data-smtailor-hidden]{opacity:.38}
`;

export interface SiteProviderProps {
  site: Site;
  /**
   * Adres opublikowanej treści, np. `${API_URL}/smtailor/site` (app-kit z `site: true`).
   * Bez adresu strona pokazuje treść domyślną z kodu.
   */
  contentUrl?: string;
  /** Bieżący adres (np. `useLocation().pathname`): edytor przechodzi razem ze stroną. */
  location?: string;
  /** Przejście na stronę na prośbę edytora (np. `useNavigate()` z react-router). */
  navigate?: (path: string) => void;
  /** Co pokazać, zanim przyjdzie treść (pierwsze wejście). Domyślnie nic. */
  fallback?: ReactNode;
  /** Po ilu ms pokazać treść domyślną, gdy aplikacja nie odpowiada. Domyślnie 2500. */
  timeoutMs?: number;
  children?: ReactNode;
}

export function SiteProvider({ site, contentUrl, location, navigate, fallback = null, timeoutMs = 2500, children }: SiteProviderProps) {
  const preview = isPreview();
  const [raw, setRaw] = useState<SiteContent | null>(() => (preview ? null : readCache(site)));
  const [ready, setReady] = useState<boolean>(() => preview || !contentUrl || readCache(site) !== null);
  const [selected, setSelected] = useState<PreviewTarget | null>(null);
  const parentOrigin = useRef<string | null>(null);
  const navigateRef = useRef(navigate);
  const locationRef = useRef(location);
  useEffect(() => {
    navigateRef.current = navigate;
    locationRef.current = location;
  });

  const content = useMemo(() => site.resolve(raw), [site, raw]);

  // Opublikowana treść z aplikacji.
  useEffect(() => {
    if (preview || !contentUrl) return undefined;
    let active = true;
    const timer = setTimeout(() => active && setReady(true), timeoutMs);
    fetch(contentUrl, { headers: { accept: 'application/json' }, credentials: 'omit' })
      .then((response) => (response.ok ? response.json() : Promise.reject(new Error(`HTTP ${response.status}`))))
      .then((data: { contract?: string; content?: SiteContent | null }) => {
        if (!active) return;
        const next = data && typeof data === 'object' && data.content && typeof data.content === 'object' ? data.content : null;
        writeCache(site, next);
        setRaw(next);
        setReady(true);
      })
      .catch(() => {
        if (active) setReady(true);
      });
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [preview, contentUrl, site, timeoutMs]);

  const post = useCallback((message: SiteMessage) => {
    if (!parentOrigin.current || typeof window === 'undefined') return;
    window.parent.postMessage(message, parentOrigin.current);
  }, []);

  const sendReady = useCallback(() => {
    const path = locationRef.current ?? window.location.pathname;
    post({ source: 'smtailor-site', type: 'ready', contract: SITE_CONTRACT, manifest: site.manifest(), path, page: site.pageForPath(path)?.id ?? null });
  }, [post, site]);

  // Rozmowa z edytorem SMTailor.
  useEffect(() => {
    if (!preview) return undefined;
    const style = document.createElement('style');
    style.setAttribute('data-smtailor-preview', '');
    style.textContent = PREVIEW_CSS;
    document.head.appendChild(style);

    const onMessage = (event: MessageEvent) => {
      if (event.source !== window.parent || !originAllowed(event.origin, site.previewOrigins)) return;
      if (!isEditorMessage(event.data)) return;
      parentOrigin.current = event.origin;
      const message = event.data;
      if (message.type === 'hello') sendReady();
      else if (message.type === 'content') setRaw(message.content && typeof message.content === 'object' ? message.content : null);
      else if (message.type === 'navigate') {
        if (typeof message.path === 'string' && message.path.startsWith('/') && !message.path.startsWith('//')) navigateRef.current?.(message.path);
      } else if (message.type === 'highlight') setSelected(message.target ?? null);
    };
    window.addEventListener('message', onMessage);

    // Edytor może już czekać: zgłoś się pod adres, z którego otwarto ramkę.
    try {
      const origin = document.referrer ? new URL(document.referrer).origin : '';
      if (origin && originAllowed(origin, site.previewOrigins)) {
        parentOrigin.current = origin;
        sendReady();
      }
    } catch {
      // Brak albo zły adres strony nadrzędnej: edytor wyśle „hello”.
    }
    return () => {
      window.removeEventListener('message', onMessage);
      style.remove();
    };
  }, [preview, site, sendReady]);

  useEffect(() => {
    if (!preview || location === undefined) return;
    post({ source: 'smtailor-site', type: 'location', path: location, page: site.pageForPath(location)?.id ?? null });
  }, [preview, location, post, site]);

  // Wygląd: zmienne CSS na <html>.
  useEffect(() => {
    if (typeof document === 'undefined') return undefined;
    const vars = site.css(content.theme);
    const root = document.documentElement;
    for (const [key, value] of Object.entries(vars)) root.style.setProperty(key, value);
    return () => {
      for (const key of Object.keys(vars)) root.style.removeProperty(key);
    };
  }, [site, content.theme]);

  const select = useCallback(
    (target: PreviewTarget) => {
      setSelected(target);
      post({ source: 'smtailor-site', type: 'select', target });
    },
    [post],
  );

  const value = useMemo<SiteState>(() => ({ site, content, preview, ready, selected, select }), [site, content, preview, ready, selected, select]);
  return <SiteContext.Provider value={value}>{ready ? children : fallback}</SiteContext.Provider>;
}

function useSiteState(): SiteState {
  const state = useContext(SiteContext);
  if (!state) throw new Error('Komponent strony musi być wewnątrz <SiteProvider>.');
  return state;
}

/** Strona, treść (połączona z domyślną) i czy to podgląd w edytorze. */
export function useSite() {
  const { site, content, preview, ready } = useSiteState();
  return { site, content, preview, ready };
}

/** Teksty i ustawienia ekranu aplikacji (z SMTailor albo domyślne). */
export function useScreen<T extends Values = Values>(type: string): T {
  const { site, content } = useSiteState();
  if (!site.screen(type)) throw new Error(`Nie ma ekranu „${type}” w opisie strony.`);
  return content.screens[type] as T;
}

/** Wartości wyglądu (kolory, czcionka, logo…). */
export function useTheme<T extends Values = Values>(): T {
  return useSiteState().content.theme as T;
}

/** Czy strona jest w podglądzie edytora SMTailor. */
export function usePreview(): boolean {
  return useSiteState().preview;
}

function SectionView({ page, instance }: { page: string; instance: SectionInstance }) {
  const { site, preview, selected, select } = useSiteState();
  const def = site.section(instance.type);
  const ref = useRef<HTMLDivElement>(null);
  const isSelected = selected?.kind === 'section' && selected.page === page && selected.id === instance.id;

  useEffect(() => {
    if (isSelected && preview) ref.current?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' });
  }, [isSelected, preview]);

  if (!def) return null;
  const Render = def.render;
  const previewProps = preview
    ? {
        'data-smtailor-section': instance.id,
        ...(isSelected ? { 'data-smtailor-selected': '' } : {}),
        ...(instance.hidden ? { 'data-smtailor-hidden': '' } : {}),
        // W podglądzie kliknięcie wybiera sekcję do edycji (odnośniki i przyciski nie działają).
        onClickCapture: (event: { preventDefault: () => void; stopPropagation: () => void }) => {
          event.preventDefault();
          event.stopPropagation();
          select({ kind: 'section', page, id: instance.id });
        },
      }
    : {};
  return (
    <div ref={ref} className="smtailor-section" data-section-type={instance.type} {...previewProps}>
      <Render id={instance.id} data={instance.data} page={page} preview={preview} />
    </div>
  );
}

/** Sekcje strony w kolejności ustawionej w SMTailor. */
export function Sections({ page }: { page: string }) {
  const { site, content, preview } = useSiteState();
  if (!site.page(page)?.sections) throw new Error(`Strona „${page}” nie ma sekcji (ma screen albo jej nie ma).`);
  const items = content.pages[page]?.sections || [];
  return (
    <>
      {items
        .filter((item) => preview || !item.hidden)
        .map((item) => (
          <SectionView key={item.id} page={page} instance={item} />
        ))}
    </>
  );
}
