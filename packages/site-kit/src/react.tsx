// Strona w przeglądarce: treść z aplikacji (opublikowana) albo z edytora SMTailor (podgląd szkicu).
import { Component, createContext, useCallback, useContext, useEffect, useInsertionEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent, type ReactElement, type ReactNode } from 'react';
import type { BlockColors, BlockContext, ResolvedContent, ResolvedVariant, SectionInstance, Site, SiteContent, SiteHead, Values } from './define.js';
import { usesBlocks } from './define.js';
import {
  PREVIEW_PARAM,
  SITE_CONTRACT,
  isEditorMessage,
  originAllowed,
  parseTargetKey,
  targetKey,
  type PreviewBox,
  type PreviewMode,
  type PreviewTarget,
  type SiteMessage,
} from './protocol.js';

import { colorProps } from './static.js';
import { DataContext, createSiteDataStore, serverState, type SiteDataStore } from './data.js';

export { fill, paragraphs, lines, buttonStyle } from './format.js';
// Sklep SMTailor: katalog i koszyk.
export { useShopCatalog, useCart } from './shop-react.js';
// Dane ekranów w HTML z serwera i stan z serwera strony (0.10).
export { useSiteData, serverState, createSiteDataStore, SERVER_STATE_KEY, useHydrated, useStored, ClientOnly, DataProvider } from './data.js';
export type { SiteData, SiteDataStore, ServerState } from './data.js';

type SiteState = {
  site: Site;
  content: ResolvedContent;
  preview: boolean;
  ready: boolean;
  /** Podgląd w edytorze: „edit” (kliknięcie zaznacza) albo „browse” (strona działa jak u klienta). */
  mode: PreviewMode;
  /** Tytuł i opis bieżącej podstrony do karty przeglądarki (usePageTitle). */
  setPageTitle: (title: string | null, description?: string | null) => void;
  /** Przejście w aplikacji (`navigate` z SiteProvider); false — strona nie podała nawigacji. */
  go: (path: string) => boolean;
};

const SiteContext = createContext<SiteState | null>(null);

const barePath = (path: string) => {
  const clean = String(path || '/').split(/[?#]/)[0] || '/';
  return clean.length > 1 ? clean.replace(/\/+$/, '') || '/' : clean;
};

/** Dodatki aplikacji dla wariantów z biblioteki: obiekt albo funkcja, która go zwraca przy rysowaniu. */
export type BlockContextInput = Partial<BlockContext> | (() => Partial<BlockContext>);

const BlockContextInputContext = createContext<BlockContextInput | undefined>(undefined);

let previewFlag: boolean | null = null;

const PREVIEW_STORAGE_KEY = 'smtailor-preview';

/**
 * Czy strona jest w podglądzie edytora: w ramce i otwarta z ?smtailor-preview. Liczone raz, przy pierwszym
 * wywołaniu — przejścia między stronami w aplikacji (router) nie wyłączają podglądu. Strona, która przy
 * przejściu ładuje się od nowa (zwykłe odnośniki, Next.js bez routera po stronie przeglądarki), zostaje
 * w podglądzie do końca sesji tej ramki (0.9): znacznik jest w `sessionStorage` ramki.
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
  if (!framed) {
    previewFlag = false;
    return previewFlag;
  }
  let opened = new URLSearchParams(window.location.search).has(PREVIEW_PARAM);
  try {
    if (opened) window.sessionStorage.setItem(PREVIEW_STORAGE_KEY, '1');
    else opened = window.sessionStorage.getItem(PREVIEW_STORAGE_KEY) === '1';
  } catch {
    // Przeglądarka nie daje pamięci sesji w ramce: podgląd tylko z parametrem w adresie.
  }
  previewFlag = opened;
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

// Podgląd w edytorze: kursor nad elementami do edycji i przygaszone ukryte sekcje. Ramki zaznaczenia rysuje
// nakładka (niżej), a etykiety i przyciski — edytor SMTailor obok ramki strony.
const PREVIEW_CSS = `
html.smtailor-edit [data-smtailor-area]{cursor:pointer}
[data-smtailor-hidden]{opacity:.3;filter:grayscale(1)}
`;

const HOVER_COLOR = 'rgba(37,99,235,0.38)';
const SELECTED_COLOR = '#2563EB';

type Rect = { top: number; left: number; width: number; height: number };

function rectOf(element: Element | null): Rect | null {
  if (!element || !element.isConnected) return null;
  const box = element.getBoundingClientRect();
  if (!box.width && !box.height) {
    // Opakowanie wariantu nie ma własnego pudełka (display: contents) — obrys jego dzieci.
    let top = Infinity;
    let left = Infinity;
    let right = -Infinity;
    let bottom = -Infinity;
    for (const child of Array.from(element.children)) {
      const inner = child.getBoundingClientRect();
      if (!inner.width && !inner.height) continue;
      top = Math.min(top, inner.top);
      left = Math.min(left, inner.left);
      right = Math.max(right, inner.right);
      bottom = Math.max(bottom, inner.bottom);
    }
    if (right <= left && bottom <= top) return null;
    return { top: Math.round(top), left: Math.round(left), width: Math.round(right - left), height: Math.round(bottom - top) };
  }
  return { top: Math.round(box.top), left: Math.round(box.left), width: Math.round(box.width), height: Math.round(box.height) };
}

function areaSelector(key: string) {
  return `[data-smtailor-area="${key.replace(/["\\]/g, '')}"]`;
}

/**
 * Nakładka podglądu: ramka pod kursorem i ramki zaznaczonego elementu (fixed, nad stroną, bez przechwytywania
 * kliknięć), a edytorowi co klatkę — gdy coś się zmieni — położenie obu elementów.
 */
function startOverlay(options: {
  getSelectedKey: () => string;
  getMode: () => PreviewMode;
  getScale: () => number;
  onSelect: (target: PreviewTarget) => void;
  post: (message: SiteMessage) => void;
}) {
  const root = document.createElement('div');
  root.setAttribute('data-smtailor-ui', '');
  root.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:2147483646;';
  document.body.appendChild(root);
  const boxes: HTMLDivElement[] = [];
  const boxAt = (index: number) => {
    while (boxes.length <= index) {
      const box = document.createElement('div');
      box.style.cssText = 'position:fixed;box-sizing:border-box;pointer-events:none;border-style:solid;display:none;';
      root.appendChild(box);
      boxes.push(box);
    }
    return boxes[index];
  };

  let hovered: Element | null = null;
  let last = '';
  let frame = 0;

  const onOver = (event: Event) => {
    const target = event.target as Element | null;
    hovered = target && typeof target.closest === 'function' ? target.closest('[data-smtailor-area]') : null;
  };
  const onOut = (event: MouseEvent) => {
    if (!event.relatedTarget) hovered = null;
  };
  // W trybie edycji kliknięcie zaznacza element; odnośniki, przyciski i formularze nie działają.
  const onClick = (event: MouseEvent) => {
    if (options.getMode() !== 'edit') return;
    const target = event.target as Element | null;
    if (target && typeof target.closest === 'function' && target.closest('[data-smtailor-ui]')) return;
    event.preventDefault();
    event.stopPropagation();
    const area = target && typeof target.closest === 'function' ? target.closest('[data-smtailor-area]') : null;
    const picked = parseTargetKey(area?.getAttribute('data-smtailor-area'));
    if (picked) options.onSelect(picked);
  };
  const onSubmit = (event: Event) => {
    if (options.getMode() === 'edit') event.preventDefault();
  };
  document.addEventListener('mouseover', onOver, true);
  document.addEventListener('mouseout', onOut, true);
  document.addEventListener('click', onClick, true);
  document.addEventListener('submit', onSubmit, true);

  const describe = (element: Element | null, rect: Rect | null): PreviewBox | null => {
    const target = parseTargetKey(element?.getAttribute('data-smtailor-area'));
    if (!element || !rect || !target) return null;
    return { target, label: element.getAttribute('data-smtailor-label') || '', ...rect };
  };

  const tick = () => {
    frame = window.requestAnimationFrame(tick);
    const edit = options.getMode() === 'edit';
    const key = edit ? options.getSelectedKey() : '';
    const selected = key ? Array.from(document.querySelectorAll(areaSelector(key))) : [];
    const hover = edit && hovered && hovered.isConnected && !selected.includes(hovered) ? hovered : null;
    const width = Math.max(1, Math.round(2 / Math.max(0.2, options.getScale() || 1)));
    const shown: { rect: Rect; color: string }[] = [];
    for (const element of selected) {
      const rect = rectOf(element);
      if (rect) shown.push({ rect, color: SELECTED_COLOR });
    }
    const hoverRect = rectOf(hover);
    if (hoverRect) shown.push({ rect: hoverRect, color: HOVER_COLOR });
    shown.forEach(({ rect, color }, index) => {
      const box = boxAt(index);
      box.style.display = 'block';
      box.style.top = `${rect.top}px`;
      box.style.left = `${rect.left}px`;
      box.style.width = `${rect.width}px`;
      box.style.height = `${rect.height}px`;
      box.style.borderWidth = `${width}px`;
      box.style.borderColor = color;
    });
    for (let index = shown.length; index < boxes.length; index += 1) boxes[index].style.display = 'none';

    const message = {
      hover: describe(hover, hoverRect),
      selected: describe(selected[0] || null, selected[0] ? rectOf(selected[0]) : null),
      width: window.innerWidth,
      height: window.innerHeight,
    };
    const json = JSON.stringify(message);
    if (json !== last) {
      last = json;
      options.post({ source: 'smtailor-site', type: 'frame', ...message });
    }
  };
  frame = window.requestAnimationFrame(tick);

  return () => {
    window.cancelAnimationFrame(frame);
    document.removeEventListener('mouseover', onOver, true);
    document.removeEventListener('mouseout', onOut, true);
    document.removeEventListener('click', onClick, true);
    document.removeEventListener('submit', onSubmit, true);
    root.remove();
  };
}

/**
 * Wpisuje do dokumentu tytuł karty, opis i ikonę z ustawień strony. Zwraca funkcję, która przywraca opis i ikonę
 * wbudowane w aplikację (tytuł zostaje — ustawi go następne wywołanie).
 */
export function applySiteHead(doc: Document, head: Pick<SiteHead, 'title' | 'description' | 'icon'>): () => void {
  const undo: (() => void)[] = [];
  if (head.title && doc.title !== head.title) doc.title = head.title;
  if (head.description) {
    const existing = doc.head.querySelector('meta[name="description"]');
    if (existing) {
      const before = existing.getAttribute('content');
      existing.setAttribute('content', head.description);
      undo.push(() => (before === null ? existing.removeAttribute('content') : existing.setAttribute('content', before)));
    } else {
      const meta = doc.createElement('meta');
      meta.setAttribute('name', 'description');
      meta.setAttribute('content', head.description);
      doc.head.appendChild(meta);
      undo.push(() => meta.remove());
    }
  }
  if (head.icon) {
    // Przeglądarki nie zawsze odświeżają ikonę po zmianie adresu w istniejącym <link> — wymieniamy elementy.
    const builtIn = Array.from(doc.head.querySelectorAll('link[rel~="icon"], link[rel="apple-touch-icon"]'));
    const places = builtIn.map((link) => ({ link, next: link.nextSibling }));
    for (const link of builtIn) link.remove();
    const added = ['icon', 'apple-touch-icon'].map((rel) => {
      const link = doc.createElement('link');
      link.setAttribute('rel', rel);
      link.setAttribute('href', head.icon);
      link.setAttribute('data-smtailor-head', '');
      doc.head.appendChild(link);
      return link;
    });
    undo.push(() => {
      for (const link of added) link.remove();
      for (const { link, next } of places.reverse()) doc.head.insertBefore(link, next && next.parentNode === doc.head ? next : null);
    });
  }
  return () => {
    for (const step of undo.reverse()) step();
  };
}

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
  /**
   * Dodatki aplikacji dla wariantów z biblioteki (`defineSite({ blocks })`), np. koszyk do odnośnika w nagłówku:
   * `{ cart: { count, href: '/koszyk' } }`. Obiekt albo funkcja, która go zwraca.
   */
  blockContext?: BlockContextInput;
  /**
   * Opublikowana treść pobrana na serwerze (0.9), np. w Next.js: strona jest narysowana od razu, z tą treścią,
   * także w HTML z serwera. `null` — treść domyślna z kodu. Podaj wycinek dla bieżącej podstrony
   * (`sliceContent`), żeby strona nie niosła całej treści. Zmiana wartości (przejście na inną podstronę)
   * podmienia treść. Z `contentUrl` strona dodatkowo odświeża treść w przeglądarce.
   */
  initialContent?: SiteContent | null;
  /**
   * `false` — strona sama wpisuje tytuł, opis i ikonę (np. na serwerze, z `site.pageHead`), a `SiteProvider`
   * nie zmienia nagłówka dokumentu. Domyślnie `true`.
   */
  head?: boolean;
  /** Magazyn danych ekranów (0.10) — podaje go serwer strony przy rysowaniu; w przeglądarce niepotrzebny. */
  data?: SiteDataStore;
  children?: ReactNode;
}

export function SiteProvider({ site, contentUrl, location, navigate, fallback = null, timeoutMs = 2500, blockContext, initialContent, head = true, data, children }: SiteProviderProps) {
  // Strona rysowana na serwerze: pierwsze rysowanie w przeglądarce musi dać ten sam HTML, więc podgląd edytora
  // (atrybuty zaznaczania, ukryte sekcje) włącza się dopiero po nim.
  const server = initialContent !== undefined;
  const [preview, setPreview] = useState<boolean>(() => (server ? false : isPreview()));
  useEffect(() => {
    if (server && isPreview()) setPreview(true);
  }, [server]);
  const [raw, setRaw] = useState<SiteContent | null>(() => (server ? (initialContent ?? null) : preview ? null : readCache(site)));
  const [ready, setReady] = useState<boolean>(() => server || preview || !contentUrl || readCache(site) !== null);
  // Nowa treść z serwera (inna podstrona). W podglądzie treść przysyła edytor — nie nadpisujemy jej.
  const [given, setGiven] = useState(initialContent);
  if (server && given !== initialContent) {
    setGiven(initialContent);
    if (!preview) setRaw(initialContent ?? null);
  }
  const [mode, setMode] = useState<PreviewMode>('edit');
  // Zaznaczenie i pomniejszenie żyją poza Reactem: nakładka czyta je co klatkę, strona się nie przerysowuje.
  const selectedKey = useRef('');
  const modeRef = useRef<PreviewMode>('edit');
  const scaleRef = useRef(1);
  const parentOrigin = useRef<string | null>(null);
  const navigateRef = useRef(navigate);
  const locationRef = useRef(location);
  useEffect(() => {
    navigateRef.current = navigate;
    locationRef.current = location;
  });

  const content = useMemo(() => site.resolve(raw), [site, raw]);
  const [pageHeadOwn, setPageHeadOwn] = useState<{ title: string | null; description: string | null }>({ title: null, description: null });
  const setPageTitle = useCallback((title: string | null, description?: string | null) => {
    const next = { title: title || null, description: description || null };
    setPageHeadOwn((current) => (current.title === next.title && current.description === next.description ? current : next));
  }, []);
  // Dane ekranów: na serwerze magazyn z `data`, w przeglądarce — dane zapisane w HTML przez serwer strony.
  // Magazyn danych ekranów: z serwera strony (`data`), z `DataProvider` nad stroną albo własny ze stanu w HTML.
  const outerData = useContext(DataContext);
  const [dataStore] = useState<SiteDataStore>(() => data || outerData || createSiteDataStore(serverState()?.data));

  // Ustawienia strony: tytuł karty, opis i ikona (podstrona może mieć własny tytuł i opis). Zanim przyjdzie
  // treść, zostaje to, co ma index.html.
  const pageId = location === undefined ? undefined : (site.pageForPath(location)?.id ?? null);
  useEffect(() => {
    if (!head || typeof document === 'undefined' || site.def.settings === false || !ready) return undefined;
    const current = pageId === undefined ? (site.pageForPath(window.location.pathname)?.id ?? null) : pageId;
    const next = site.pageHead(content, current, pageHeadOwn.title, pageHeadOwn.description);
    // Podstrona narysowana na serwerze ma już tytuł i opis (np. z nazwy produktu) — zostają, dopóki ekran
    // nie poda własnych albo odwiedzający nie przejdzie dalej.
    const fromServer = serverState()?.head;
    const keep = fromServer && !pageHeadOwn.title && !pageHeadOwn.description && barePath(fromServer.path) === barePath(window.location.pathname);
    return applySiteHead(document, keep ? { ...next, title: fromServer.title || next.title, description: fromServer.description || next.description } : next);
  }, [head, site, content, pageId, pageHeadOwn, ready]);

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
      } else if (message.type === 'highlight') {
        const key = targetKey(message.target ?? null);
        const changed = key !== selectedKey.current;
        selectedKey.current = key;
        // Wybór z listy w edytorze: element przewija się do widoku.
        if (changed && key) {
          window.requestAnimationFrame(() => {
            const element = document.querySelector(`[data-smtailor-area="${key.replace(/["\\]/g, '')}"]`);
            element?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' });
          });
        }
      } else if (message.type === 'mode') {
        const next: PreviewMode = message.mode === 'browse' ? 'browse' : 'edit';
        modeRef.current = next;
        if (typeof message.scale === 'number' && message.scale > 0) scaleRef.current = message.scale;
        document.documentElement.classList.toggle('smtailor-edit', next === 'edit');
        setMode(next);
      }
    };
    window.addEventListener('message', onMessage);
    document.documentElement.classList.toggle('smtailor-edit', modeRef.current === 'edit');
    const stopOverlay = startOverlay({
      getSelectedKey: () => selectedKey.current,
      getMode: () => modeRef.current,
      getScale: () => scaleRef.current,
      onSelect: (target) => {
        selectedKey.current = targetKey(target);
        post({ source: 'smtailor-site', type: 'select', target });
      },
      post,
    });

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
      stopOverlay();
      document.documentElement.classList.remove('smtailor-edit');
      style.remove();
    };
  }, [preview, site, sendReady, post]);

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

  // Warianty z biblioteki: CSS biblioteki trafia do <head> dopiero, gdy strona rysuje choć jeden wariant.
  const withBlocks = useMemo(() => usesBlocks(site, content), [site, content]);
  useInsertionEffect(() => {
    const library = site.blocks;
    if (!withBlocks || !library || !library.css || typeof document === 'undefined') return undefined;
    const id = `${library.name}@${library.version}`;
    // Serwer strony (0.11) podał już CSS biblioteki w HTML — drugi raz go nie dokładamy.
    if (Array.from(document.head.querySelectorAll('[data-smtailor-blocks]')).some((node) => node.getAttribute('data-smtailor-blocks') === id)) return undefined;
    const style = document.createElement('style');
    style.setAttribute('data-smtailor-blocks', id);
    style.textContent = library.css;
    document.head.appendChild(style);
    return () => style.remove();
  }, [site, withBlocks]);

  const go = useCallback((path: string) => {
    const run = navigateRef.current;
    if (!run) return false;
    run(path);
    return true;
  }, []);

  const value = useMemo<SiteState>(() => ({ site, content, preview, ready, mode, setPageTitle, go }), [site, content, preview, ready, mode, setPageTitle, go]);
  return (
    <SiteContext.Provider value={value}>
      <DataContext.Provider value={dataStore}>
        <BlockContextInputContext.Provider value={blockContext}>{ready ? children : fallback}</BlockContextInputContext.Provider>
      </DataContext.Provider>
    </SiteContext.Provider>
  );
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
/** Ustawienia strony z SMTailor: `{ title, description, favicon: { url, alt } }` (puste przy `settings: false`). */
export function useSiteSettings<T extends Values = Values>(): T {
  return useSiteState().content.settings as T;
}

/**
 * Tytuł bieżącej podstrony w karcie przeglądarki: „Koszyk · Nazwa strony”. Nazwę strony ustawia właściciel
 * w SMTailor („Ustawienia strony”). Pusty tytuł — tytuł podstrony z opisu strony. Po zejściu z podstrony
 * tytuł wraca. Drugi argument (0.10) — opis tej podstrony dla wyszukiwarek, np. opis produktu.
 *
 * ```js
 * usePageTitle(product?.name, product?.description);
 * ```
 */
export function usePageTitle(title?: string | null, description?: string | null): void {
  const { setPageTitle } = useSiteState();
  const clean = typeof title === 'string' ? title.trim() : '';
  const text = typeof description === 'string' ? description.trim() : '';
  useEffect(() => {
    setPageTitle(clean || null, text || null);
    return () => setPageTitle(null);
  }, [clean, text, setPageTitle]);
}

export function usePreview(): boolean {
  return useSiteState().preview;
}

/** Tryb podglądu: „edit” (kliknięcie zaznacza w edytorze) albo „browse” (strona działa jak u klienta). Poza podglądem — „browse”. */
export function usePreviewMode(): PreviewMode {
  const { preview, mode } = useSiteState();
  return preview ? mode : 'browse';
}

/** Nazwa elementu do etykiety w edytorze. */
function targetLabel(site: Site, target: PreviewTarget): string {
  if (target.kind === 'section') return '';
  if (target.kind === 'screen') return site.screen(target.screen)?.label || target.screen;
  return 'Wygląd';
}


export interface EditableProps {
  'data-smtailor-area'?: string;
  'data-smtailor-label'?: string;
  'data-smtailor-colors'?: string;
  style?: Record<string, string>;
}

/**
 * Element strony do zaznaczenia w edytorze SMTailor (np. menu, stopka, nagłówek ekranu). Zwraca atrybuty do
 * rozłożenia na elemencie: w podglądzie kliknięcie zaznacza go w edytorze i otwiera jego pola. Ekran z własnymi
 * kolorami (SMTailor: „Kolory” ekranu) dostaje też `style` ze zmiennymi CSS — także poza podglądem. Gdy element
 * ma własny `style`, połącz go: `style={{ ...area.style, ...mojStyl }}`.
 *
 * ```jsx
 * const menu = useEditable({ kind: 'screen', screen: 'layout' });
 * return <aside className="sidebar" {...menu}>…</aside>;
 * ```
 */
export function useEditable(target: PreviewTarget | null | undefined, label?: string): EditableProps {
  const { site, preview, content } = useSiteState();
  const screen = target?.kind === 'screen' ? target.screen : null;
  const style = screen ? content.screenStyles[screen] : undefined;
  const look = useMemo(() => (screen && style ? site.screenCss(content.theme, screen, style) : null), [site, content.theme, screen, style]);
  const colors = look ? colorProps(look) : {};
  if (!preview || !target) return colors;
  return { ...colors, 'data-smtailor-area': targetKey(target), 'data-smtailor-label': label || targetLabel(site, target) };
}

/**
 * Adres do przejścia w aplikacji dla odnośnika z wariantu: ścieżka tej samej strony (`/koszyk`, także pełny
 * adres z tym samym początkiem). null — odnośnik zostaje przeglądarce (inna strona, nowa karta, kotwica, plik).
 */
export function blockLinkPath(link: { href?: string | null; target?: string | null; download?: boolean }, origin = ''): string | null {
  const href = String(link.href || '').trim();
  if (!href || link.download) return null;
  if (link.target && link.target !== '_self') return null;
  if (href.startsWith('/') && !href.startsWith('//')) return href;
  if (origin && href.startsWith(`${origin}/`)) return href.slice(origin.length);
  return null;
}

/** Kliknięcie odnośnika wewnątrz wariantu: przejście przez `navigate` aplikacji, bez przeładowania strony. */
function useBlockClick() {
  const { go } = useSiteState();
  return useCallback(
    (event: ReactMouseEvent<HTMLElement>) => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const target = event.target as Element | null;
      const link = target && typeof target.closest === 'function' ? target.closest('a[href]') : null;
      if (!link) return;
      const path = blockLinkPath(
        { href: link.getAttribute('href'), target: link.getAttribute('target'), download: link.hasAttribute('download') },
        typeof window === 'undefined' ? '' : window.location.origin,
      );
      if (path && go(path)) event.preventDefault();
    },
    [go],
  );
}

/** Wariant, który się wysypał, nie może zabrać całej strony: zamiast niego `fallback` (własny wygląd albo nic). */
class BlockBoundary extends Component<{ fallback: ReactNode; children?: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(error: unknown) {
    console.error('[smtailor] wariant z biblioteki nie narysował się:', error);
  }
  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

function BlockView({ id, variant, colors }: { id: string; variant: ResolvedVariant; colors: BlockColors }) {
  const { preview } = useSiteState();
  const input = useContext(BlockContextInputContext);
  const extra = typeof input === 'function' ? input() : input;
  const context: BlockContext = { ...(extra && typeof extra === 'object' ? extra : {}), preview };
  const Block = variant.block.Component;
  return <Block id={id} data={variant.data} colors={colors} context={context} />;
}

/**
 * Wygląd ekranu wybrany w SMTailor z biblioteki wariantów („Zmień wygląd”) — gotowy element albo `null`,
 * gdy ekran rysuje się po swojemu (nie ma roli, strona nie ma biblioteki albo nic nie wybrano).
 *
 * ```jsx
 * function Header() {
 *   const variant = useScreenVariant('header');
 *   if (variant) return variant;
 *   return <header>…własny nagłówek…</header>;
 * }
 * ```
 *
 * Element wariantu da się zaznaczyć w podglądzie jak element z `useEditable`. Odnośniki `/…` w wariancie
 * przechodzą przez `navigate` z `SiteProvider`, a koszyk i inne dodatki aplikacji idą przez `blockContext`.
 */
export function useScreenVariant(type: string, label?: string): ReactElement | null {
  const { site, content, preview } = useSiteState();
  const def = site.screen(type);
  if (!def) throw new Error(`Nie ma ekranu „${type}” w opisie strony.`);
  const stored = content.screenVariants[type];
  const style = content.screenStyles[type];
  const variant = useMemo(() => site.screenVariant(type, stored), [site, type, stored]);
  const colors = useMemo(() => site.blockColors(content.theme, { kind: 'screen', type }, style), [site, content.theme, type, style]);
  const onClick = useBlockClick();
  if (!variant) return null;
  const area = preview ? { 'data-smtailor-area': targetKey({ kind: 'screen', screen: type }), 'data-smtailor-label': label || def.label } : {};
  return (
    <div className="smtailor-block" data-block-type={variant.type} style={{ display: 'contents' }} {...area} onClick={onClick}>
      <BlockBoundary key={variant.type} fallback={null}>
        <BlockView id={`screen-${type}`} variant={variant} colors={colors} />
      </BlockBoundary>
    </div>
  );
}

function SectionView({ page, instance, heading }: { page: string; instance: SectionInstance; heading: 'h1' | 'h2' }) {
  const { site, preview, content } = useSiteState();
  const def = site.section(instance.type);
  const look = useMemo(() => site.sectionCss(content.theme, instance.style, instance.type), [site, content.theme, instance.style, instance.type]);
  const variant = useMemo(() => site.sectionVariant(instance), [site, instance]);
  const blockColors = useMemo(
    () => (variant ? site.blockColors(content.theme, { kind: 'section', type: instance.type }, instance.style) : null),
    [site, variant, content.theme, instance.type, instance.style],
  );
  const onBlockClick = useBlockClick();
  if (!def) return null;
  const Render = def.render;
  const previewProps = preview
    ? {
        'data-smtailor-area': targetKey({ kind: 'section', page, id: instance.id }),
        'data-smtailor-label': def.label,
        ...(instance.hidden ? { 'data-smtailor-hidden': '' } : {}),
      }
    : {};
  const own = <Render id={instance.id} data={instance.data} page={page} preview={preview} content={content} heading={heading} />;
  // Wygląd z biblioteki wybrany w SMTailor: wariant rysuje się zamiast komponentu sekcji i sam bierze kolory.
  if (variant && blockColors) {
    return (
      <div className="smtailor-section" data-section-type={instance.type} data-block-type={variant.type} {...previewProps} onClick={onBlockClick}>
        <BlockBoundary key={variant.type} fallback={own}>
          <BlockView id={instance.id} variant={variant} colors={blockColors} />
        </BlockBoundary>
      </div>
    );
  }
  return (
    <div
      className="smtailor-section"
      data-section-type={instance.type}
      {...colorProps(look)}
      {...previewProps}
    >
      {own}
    </div>
  );
}

/** Sekcje strony w kolejności ustawionej w SMTailor. */
export function Sections({ page }: { page: string }) {
  const { site, content, preview } = useSiteState();
  if (!site.page(page)?.sections) throw new Error(`Strona „${page}” nie ma sekcji (ma screen albo jej nie ma).`);
  const items = content.pages[page]?.sections || [];
  // Nagłówek główny podstrony: tytuł pierwszej widocznej sekcji.
  const first = items.find((item) => !item.hidden)?.id;
  return (
    <>
      {items
        .filter((item) => preview || !item.hidden)
        .map((item) => (
          <SectionView key={item.id} page={page} instance={item} heading={item.id === first ? 'h1' : 'h2'} />
        ))}
    </>
  );
}
