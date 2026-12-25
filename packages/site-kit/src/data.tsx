// Dane ekranów w HTML z serwera i stan, który serwer strony zapisuje dla przeglądarki (0.10).
import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import type { SiteContent } from './define.js';

/**
 * Dane ekranów pobierane także na serwerze (0.10, `useSiteData`): wartości gotowe i te, na które serwer jeszcze czeka.
 * Serwer strony (`@smtailor/site-kit/server`) tworzy magazyn, rysuje stronę, czeka na dane i rysuje jeszcze raz.
 */
export interface SiteDataStore {
  values: Record<string, unknown>;
  pending: Map<string, Promise<unknown>>;
  failed: Set<string>;
}

export function createSiteDataStore(values: Record<string, unknown> = {}): SiteDataStore {
  return { values: { ...values }, pending: new Map(), failed: new Set() };
}

export const DataContext = createContext<SiteDataStore | null>(null);

/** To, co serwer strony zapisał w HTML dla przeglądarki: treść podstrony, jej tytuł i opis, dane ekranów. */
export interface ServerState {
  content: SiteContent | null;
  head?: { path: string; title: string; description: string };
  data?: Record<string, unknown>;
}

export const SERVER_STATE_KEY = '__SMTAILOR_STATE__';

/**
 * Stan zapisany w HTML przez serwer strony (0.10) albo `undefined`, gdy strona nie przyszła narysowana z serwera
 * (zwykły start w przeglądarce, podgląd w edytorze). Z nim strona startuje bez pobierania treści:
 *
 * ```jsx
 * const state = serverState();
 * if (state) hydrateRoot(root, <App initialContent={state.content} />);
 * else createRoot(root).render(<App />);
 * ```
 */
export function serverState(): ServerState | undefined {
  if (typeof window === 'undefined') return undefined;
  const state = (window as unknown as Record<string, unknown>)[SERVER_STATE_KEY];
  return state && typeof state === 'object' ? (state as ServerState) : undefined;
}

export interface SiteData<T> {
  data: T | undefined;
  loading: boolean;
  error: unknown;
  /** Pobiera dane jeszcze raz. */
  reload: () => void;
}

const hasOwn = (object: object, key: string) => Object.prototype.hasOwnProperty.call(object, key);

/**
 * Dane ekranu, które mają być w HTML z serwera (0.10): lista produktów, wpis, oferta. Serwer strony wywołuje
 * `load`, czeka na wynik i rysuje stronę z danymi, więc wyszukiwarka dostaje gotową treść; przeglądarka zaczyna
 * od tych samych danych bez drugiego pobierania. Bez serwera strony działa jak zwykłe pobranie w przeglądarce.
 *
 * `key` — stała nazwa danych (inna dla każdego zestawu, np. `produkt:${slug}`); `null` — nic nie pobiera.
 * Wynik musi dać się zapisać jako JSON.
 *
 * ```js
 * const { data: product, loading } = useSiteData(`produkt:${slug}`, () => api.product(slug));
 * usePageTitle(product?.name, product?.description);
 * ```
 */
export function useSiteData<T>(key: string | null | undefined, load: () => Promise<T>): SiteData<T> {
  const store = useContext(DataContext);
  const name = key || null;
  const ready = name !== null && store !== null && hasOwn(store.values, name);
  // Serwer: zgłaszamy, czego potrzeba — serwer strony poczeka i narysuje stronę jeszcze raz.
  if (typeof window === 'undefined' && name !== null && store && !ready && !store.pending.has(name) && !store.failed.has(name)) {
    const promise = Promise.resolve().then(load);
    promise.catch(() => undefined);
    store.pending.set(name, promise);
  }
  type State = { key: string | null; data: T | undefined; loading: boolean; error: unknown };
  const [state, setState] = useState<State>(() => ({ key: name, data: ready ? (store!.values[name!] as T) : undefined, loading: name !== null && !ready, error: null }));
  const [tick, setTick] = useState(0);
  const loadRef = useRef(load);
  useEffect(() => {
    loadRef.current = load;
  });
  useEffect(() => {
    if (name === null) {
      setState({ key: null, data: undefined, loading: false, error: null });
      return undefined;
    }
    // Dane z serwera: używamy ich raz (pierwsze rysowanie), kolejne wejście na ekran pobiera świeże.
    if (tick === 0 && store && hasOwn(store.values, name)) {
      const given = store.values[name] as T;
      delete store.values[name];
      setState({ key: name, data: given, loading: false, error: null });
      return undefined;
    }
    let active = true;
    setState((current) => ({ key: name, data: current.key === name ? current.data : undefined, loading: true, error: null }));
    Promise.resolve()
      .then(() => loadRef.current())
      .then(
        (result) => active && setState({ key: name, data: result, loading: false, error: null }),
        (error: unknown) => active && setState({ key: name, data: undefined, loading: false, error }),
      );
    return () => {
      active = false;
    };
  }, [name, tick, store]);
  const reload = useCallback(() => setTick((value) => value + 1), []);
  // Zmiana klucza między rysowaniami: nie pokazujemy danych poprzedniego klucza.
  const current: State = state.key === name ? state : { key: name, data: ready ? (store!.values[name!] as T) : undefined, loading: name !== null && !ready, error: null };
  return { data: current.data, loading: current.loading, error: current.error, reload };
}
