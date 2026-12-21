import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import type { Api } from './api';
import type { Manifest, ResourceMeta } from './types';

export interface Toast {
  id: number;
  kind: 'success' | 'error' | 'info';
  text: string;
}

interface PanelContext {
  api: Api;
  manifest: Manifest;
  reloadManifest: () => Promise<void>;
  notify: (text: string, kind?: Toast['kind']) => void;
  logout: () => Promise<void>;
}

const Context = createContext<PanelContext | null>(null);

export function PanelProvider({ value, children }: { value: PanelContext; children: ReactNode }) {
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

export function usePanel(): PanelContext {
  const value = useContext(Context);
  if (!value) throw new Error('usePanel poza PanelProvider');
  return value;
}

export function useResource(name: string): ResourceMeta | undefined {
  return usePanel().manifest.resources.find((r) => r.name === name);
}

export function useToasts() {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const counter = useRef(0);
  const notify = useCallback((text: string, kind: Toast['kind'] = 'success') => {
    const id = ++counter.current;
    setToasts((current) => [...current.slice(-3), { id, kind, text }]);
    window.setTimeout(() => setToasts((current) => current.filter((t) => t.id !== id)), kind === 'error' ? 8000 : 4500);
  }, []);
  const dismiss = useCallback((id: number) => setToasts((current) => current.filter((t) => t.id !== id)), []);
  return { toasts, notify, dismiss };
}

/** Wczytanie danych z obsługą błędu i ponownego wczytania. */
export function useLoad<T>(load: () => Promise<T>, deps: unknown[]) {
  const [state, setState] = useState<{ data?: T; error?: Error; loading: boolean }>({ loading: true });
  const [version, setVersion] = useState(0);
  useEffect(() => {
    let alive = true;
    setState((s) => ({ ...s, loading: true, error: undefined }));
    load().then(
      (data) => alive && setState({ data, loading: false }),
      (error: Error) => alive && setState((s) => ({ ...s, error, loading: false })),
    );
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, version]);
  const reload = useCallback(() => setVersion((v) => v + 1), []);
  const replace = useCallback((data: T) => setState({ data, loading: false }), []);
  return { ...state, reload, replace };
}
