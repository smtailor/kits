import { useSyncExternalStore, type AnchorHTMLAttributes, type MouseEvent } from 'react';

const EVENT = 'smtailor:navigate';
let base = '';

export function setBase(value: string) {
  base = value.replace(/\/$/, '');
}

export function href(to: string): string {
  return base + (to.startsWith('/') ? to : `/${to}`);
}

function subscribe(callback: () => void) {
  window.addEventListener('popstate', callback);
  window.addEventListener(EVENT, callback);
  return () => {
    window.removeEventListener('popstate', callback);
    window.removeEventListener(EVENT, callback);
  };
}

function snapshot() {
  return window.location.pathname + window.location.search;
}

export interface Location {
  path: string;
  search: string;
  params: URLSearchParams;
}

export function useLocation(): Location {
  const value = useSyncExternalStore(subscribe, snapshot);
  const [pathname, search = ''] = value.split('?');
  const path = pathname.startsWith(base) ? pathname.slice(base.length) || '/' : '/';
  return { path, search: search ? `?${search}` : '', params: new URLSearchParams(search) };
}

export function navigate(to: string, options: { replace?: boolean } = {}) {
  const target = href(to);
  if (target === snapshot()) return;
  if (options.replace) window.history.replaceState(null, '', target);
  else window.history.pushState(null, '', target);
  window.dispatchEvent(new Event(EVENT));
  if (!options.replace) window.scrollTo(0, 0);
}

export function Link({ to, onClick, ...rest }: AnchorHTMLAttributes<HTMLAnchorElement> & { to: string }) {
  const handle = (event: MouseEvent<HTMLAnchorElement>) => {
    onClick?.(event);
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    navigate(to);
  };
  return <a {...rest} href={href(to)} onClick={handle} />;
}

/** Zapytanie z obecnego adresu z podmienionymi parametrami (`null` usuwa parametr). */
export function withParams(params: URLSearchParams, changes: Record<string, string | null>): string {
  const next = new URLSearchParams(params);
  for (const [key, value] of Object.entries(changes)) {
    if (value === null || value === '') next.delete(key);
    else next.set(key, value);
  }
  const text = next.toString();
  return text ? `?${text}` : '';
}
