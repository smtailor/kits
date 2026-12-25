// Strona narysowana na serwerze (0.11): rzeczy z pamięci przeglądarki nie wchodzą do pierwszego rysunku —
// HTML z serwera i pierwszy rysunek w przeglądarce muszą być takie same.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type React from 'react';
import { renderToString } from 'react-dom/server';
import { ClientOnly, useCart, useHydrated, useStored } from '../src/react.js';

/** Pamięć przeglądarki z zapisanym koszykiem — na serwerze jej nie ma, ale nawet gdyby była, pierwszy rysunek jej nie czyta. */
function withStorage<T>(values: Record<string, string>, run: () => T): T {
  const store = new Map(Object.entries(values));
  (globalThis as any).localStorage = { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => void store.set(key, value), removeItem: (key: string) => void store.delete(key) };
  try {
    return run();
  } finally {
    delete (globalThis as any).localStorage;
  }
}

test('useHydrated i ClientOnly: na serwerze „jeszcze nie w przeglądarce”', () => {
  const Flag = () => <i>{String(useHydrated())}</i>;
  assert.equal(renderToString(<Flag />), '<i>false</i>');
  assert.equal(renderToString(<ClientOnly fallback={<p>Wczytywanie koszyka…</p>}><b>Koszyk</b></ClientOnly>), '<p>Wczytywanie koszyka…</p>');
  assert.equal(renderToString(<ClientOnly><b>Koszyk</b></ClientOnly>), '');
});

test('useStored i useCart: pierwszy rysunek ma wartość pustą i nie nadpisuje pamięci przeglądarki', () => {
  const saved = JSON.stringify([{ variantId: 7, quantity: 2 }]);
  withStorage({ 'smtailor-cart': saved, wybor: '"zapisany"' }, () => {
    let reads = 0;
    let writes = 0;
    const Choice = () => {
      const [value, , loaded] = useStored(
        () => {
          reads += 1;
          return JSON.parse(localStorage.getItem('wybor') || '""') as string;
        },
        () => {
          writes += 1;
        },
        'pusty',
      );
      return <i>{value}:{String(loaded)}</i>;
    };
    assert.equal(renderToString(<Choice />), '<i>pusty<!-- -->:<!-- -->false</i>');
    assert.equal(reads, 0);
    assert.equal(writes, 0);

    const Cart = () => {
      const cart = useCart(null);
      return <i>{cart.lines.length}:{String(cart.loaded)}</i>;
    };
    assert.equal(renderToString(<Cart />), '<i>0<!-- -->:<!-- -->false</i>');
    assert.equal(localStorage.getItem('smtailor-cart'), saved, 'zapisany koszyk zostaje nietknięty');
  });
});

test('DataProvider: dane ekranów dla części aplikacji nad SiteProvider — jeden magazyn dla całej strony', async () => {
  const { DataProvider, SiteProvider, useSiteData, createSiteDataStore } = await import('../src/react.js');
  const { defineSite } = await import('../src/index.js');
  const { settleSiteData } = await import('../src/server.js');
  const site = defineSite({ name: 'Dane', sections: [], pages: [{ id: 'start', path: '/', title: 'Start', screen: 'x' }], screens: [{ type: 'x', label: 'X', fields: {} }] });
  let loads = 0;
  const Above = ({ children }: { children: React.ReactNode }) => {
    const { data } = useSiteData('katalog', async () => {
      loads += 1;
      return ['Gamer 1'];
    });
    return <div data-above={(data || []).join(',')}>{children}</div>;
  };
  const Inside = () => <i>{(useSiteData<string[]>('katalog', async () => ['inne']).data || []).join(',')}</i>;
  const store = createSiteDataStore();
  const tree = (
    <DataProvider data={store}>
      <Above>
        <SiteProvider site={site} initialContent={null}>
          <Inside />
        </SiteProvider>
      </Above>
    </DataProvider>
  );
  assert.equal(renderToString(tree), '<div data-above=""><i></i></div>');
  await settleSiteData(store, 1000);
  assert.equal(renderToString(tree), '<div data-above="Gamer 1"><i>Gamer 1</i></div>');
  assert.equal(loads, 1, 'jedno pobranie: komponent nad stroną i ekran w stronie czytają ten sam magazyn');
});
