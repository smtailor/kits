import type { ActionOutput, Actor, AuditEntry, Capabilities, ChartData, Detail, Job, ListResponse, Manifest, Metric, Page, SettingsGroup, TableData } from './types';

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly fields?: Record<string, string>,
  ) {
    super(message);
  }
}

type Listener = (error: ApiError) => void;

export interface ApiOptions {
  /** Token dla nagłówka `Authorization: Bearer` (panel osadzony). Bez niego panel używa ciasteczka sesji. */
  token?: () => string | null;
}

export function createApi(base: string, options: ApiOptions = {}) {
  const root = base.replace(/\/$/, '');
  const crossOrigin = /^https?:\/\//i.test(root) && new URL(root).origin !== window.location.origin;
  const listeners = new Set<Listener>();

  async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
    let response: Response;
    try {
      const token = options.token?.() ?? null;
      response = await fetch(root + path, {
        method,
        credentials: options.token ? 'omit' : crossOrigin ? 'include' : 'same-origin',
        headers: {
          accept: 'application/json',
          ...(token ? { authorization: `Bearer ${token}` } : {}),
          ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
          ...(method !== 'GET' ? { 'x-smtailor-admin': '1' } : {}),
        },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      });
    } catch {
      throw new ApiError(0, 'NETWORK', 'Brak połączenia z serwerem. Sprawdź internet i spróbuj ponownie.');
    }
    let data: any = null;
    try {
      data = await response.json();
    } catch {
      data = null;
    }
    if (!response.ok) {
      const e = data?.error;
      const error = new ApiError(response.status, e?.code ?? `HTTP_${response.status}`, e?.message ?? 'Serwer nie odpowiedział poprawnie. Spróbuj ponownie.', e?.fields);
      listeners.forEach((listener) => listener(error));
      throw error;
    }
    return data as T;
  }

  const enc = encodeURIComponent;

  return {
    onError(listener: Listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    capabilities: () => request<Capabilities>('GET', '/capabilities'),
    me: () => request<{ actor: Actor; app: { name: string } }>('GET', '/auth/me'),
    login: (email: string, password: string) => request<{ actor: Actor }>('POST', '/auth/login', { email, password }),
    logout: () => request<{ ok: true }>('POST', '/auth/logout', {}),
    changePassword: (current: string, next: string) => request<{ ok: true }>('POST', '/auth/password', { current, next }),

    manifest: () => request<Manifest>('GET', '/admin/_manifest'),
    metrics: () => request<{ items: Metric[] }>('GET', '/admin/_metrics'),
    settings: () => request<{ items: SettingsGroup[] }>('GET', '/admin/_settings'),
    saveSettings: (group: string, values: Record<string, unknown>) => request<{ item: SettingsGroup }>('PATCH', `/admin/_settings/${enc(group)}`, values),
    audit: (query: string) => request<Page<AuditEntry>>('GET', `/admin/_audit${query}`),

    list: (resource: string, query: string) => request<ListResponse>('GET', `/admin/${enc(resource)}${query}`),
    lookup: (resource: string, query: string) => request<{ items: { id: string; title: string }[] }>('GET', `/admin/${enc(resource)}/_lookup${query}`),
    get: (resource: string, id: string) => request<Detail>('GET', `/admin/${enc(resource)}/${enc(id)}`),
    /** Podpowiedzi na żywo pod polami formularza: szkic wartości i numer edytowanego rekordu. */
    hints: (resource: string, values: Record<string, unknown>, id?: string) =>
      request<{ hints: Record<string, string> }>('POST', `/admin/${enc(resource)}/_hints`, { values, ...(id ? { id } : {}) }),
    create: (resource: string, values: Record<string, unknown>) => request<Detail>('POST', `/admin/${enc(resource)}`, values),
    update: (resource: string, id: string, values: Record<string, unknown>) => request<Detail>('PATCH', `/admin/${enc(resource)}/${enc(id)}`, values),
    remove: (resource: string, id: string) => request<{ ok: true; trashed: boolean }>('DELETE', `/admin/${enc(resource)}/${enc(id)}`),
    recordAction: (resource: string, id: string, action: string, input: Record<string, unknown>) =>
      request<ActionOutput>('POST', `/admin/${enc(resource)}/${enc(id)}/actions/${enc(action)}`, { input }),
    collectionAction: (resource: string, action: string, input: Record<string, unknown>, ids?: string[]) =>
      request<ActionOutput>('POST', `/admin/${enc(resource)}/_actions/${enc(action)}`, { input, ...(ids ? { ids } : {}) }),
    view: (resource: string, id: string, view: string) => request<ChartData | TableData>('GET', `/admin/${enc(resource)}/${enc(id)}/views/${enc(view)}`),
    job: (id: string) => request<{ job: Job }>('GET', `/admin/_jobs/${enc(id)}`),
    cancelJob: (id: string) => request<{ job: Job }>('POST', `/admin/_jobs/${enc(id)}/cancel`, {}),
    jobs: (resource: string, active = true) => request<{ items: Job[] }>('GET', `/admin/${enc(resource)}/_jobs${active ? '?active=1' : ''}`),
  };
}

export type Api = ReturnType<typeof createApi>;
