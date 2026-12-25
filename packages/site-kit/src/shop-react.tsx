// Sklep SMTailor w React: katalog z pośrednika aplikacji i koszyk zapamiętany w przeglądarce.
import { useCallback, useMemo } from 'react';
import { useSiteData, useStored } from './data.js';
import { addToCart, cartSummary, createShopApi, readCart, setCartQuantity, writeCart, ShopError, type CartLine, type ShopApi, type ShopCatalog } from './shop.js';

/**
 * Katalog sklepu (produkty z parametrami, dostawa, płatności); `reload()` pobiera go ponownie. Z serwerem strony
 * (0.10) katalog jest już w HTML — wyszukiwarka widzi produkty, a przeglądarka nie pobiera go drugi raz.
 */
export function useShopCatalog(api: ShopApi | string = '/api/shop') {
  const client = useMemo(() => (typeof api === 'string' ? createShopApi(api) : api), [api]);
  const key = typeof api === 'string' ? `smtailor-shop:${api}` : 'smtailor-shop';
  const { data, error: issue, reload } = useSiteData<ShopCatalog>(key, () => client.catalog().then((result) => result.catalog));
  const catalog = data ?? null;
  const error = !issue ? null : issue instanceof ShopError ? issue : new ShopError(0, 'UNKNOWN', 'Nie udało się wczytać sklepu.');
  return { catalog, error, loading: !catalog && !error, reload, api: client };
}

const NO_LINES: CartLine[] = [];

/**
 * Koszyk zapisany w przeglądarce (`storageKey` — osobny koszyk, np. na konfigurator). Przy stronie z serwera
 * pierwszy rysunek ma pusty koszyk (jak HTML z serwera), zapisany koszyk wchodzi zaraz po nim; `loaded` mówi,
 * czy koszyk z pamięci przeglądarki jest już wczytany.
 */
export function useCart(catalog: ShopCatalog | null, storageKey = 'smtailor-cart') {
  const [lines, setLines, loaded] = useStored<CartLine[]>(
    () => readCart(storageKey),
    (value) => writeCart(value, storageKey),
    NO_LINES,
  );
  const summary = useMemo(() => cartSummary(lines, catalog), [lines, catalog]);
  return {
    lines,
    loaded,
    ...summary,
    add: useCallback((variantId: number, quantity = 1) => setLines((current) => addToCart(current, variantId, quantity)), []),
    set: useCallback((variantId: number, quantity: number) => setLines((current) => setCartQuantity(current, variantId, quantity)), []),
    remove: useCallback((variantId: number) => setLines((current) => setCartQuantity(current, variantId, 0)), []),
    /** Zastępuje koszyk (np. gotowy zestaw z konfiguratora). */
    replace: useCallback((next: CartLine[]) => setLines(next.reduce((out, line) => addToCart(out, line.variantId, line.quantity), [] as CartLine[])), []),
    clear: useCallback(() => setLines([]), []),
  };
}
