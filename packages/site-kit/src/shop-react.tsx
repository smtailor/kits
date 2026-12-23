// Sklep SMTailor w React: katalog z pośrednika aplikacji i koszyk zapamiętany w przeglądarce.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { addToCart, cartSummary, createShopApi, readCart, setCartQuantity, writeCart, ShopError, type CartLine, type ShopApi, type ShopCatalog } from './shop.js';

/** Katalog sklepu (produkty z parametrami, dostawa, płatności); `reload()` pobiera go ponownie. */
export function useShopCatalog(api: ShopApi | string = '/api/shop') {
  const client = useMemo(() => (typeof api === 'string' ? createShopApi(api) : api), [api]);
  const [catalog, setCatalog] = useState<ShopCatalog | null>(null);
  const [error, setError] = useState<ShopError | null>(null);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    let active = true;
    client.catalog().then(
      (result) => {
        if (!active) return;
        setCatalog(result.catalog);
        setError(null);
      },
      (issue: unknown) => active && setError(issue instanceof ShopError ? issue : new ShopError(0, 'UNKNOWN', 'Nie udało się wczytać sklepu.')),
    );
    return () => {
      active = false;
    };
  }, [client, version]);

  const reload = useCallback(() => setVersion((value) => value + 1), []);
  return { catalog, error, loading: !catalog && !error, reload, api: client };
}

/** Koszyk zapisany w przeglądarce (`storageKey` — osobny koszyk, np. na konfigurator). */
export function useCart(catalog: ShopCatalog | null, storageKey = 'smtailor-cart') {
  const [lines, setLines] = useState<CartLine[]>(() => readCart(storageKey));
  useEffect(() => writeCart(lines, storageKey), [lines, storageKey]);
  const summary = useMemo(() => cartSummary(lines, catalog), [lines, catalog]);
  return {
    lines,
    ...summary,
    add: useCallback((variantId: number, quantity = 1) => setLines((current) => addToCart(current, variantId, quantity)), []),
    set: useCallback((variantId: number, quantity: number) => setLines((current) => setCartQuantity(current, variantId, quantity)), []),
    remove: useCallback((variantId: number) => setLines((current) => setCartQuantity(current, variantId, 0)), []),
    /** Zastępuje koszyk (np. gotowy zestaw z konfiguratora). */
    replace: useCallback((next: CartLine[]) => setLines(next.reduce((out, line) => addToCart(out, line.variantId, line.quantity), [] as CartLine[])), []),
    clear: useCallback(() => setLines([]), []),
  };
}
