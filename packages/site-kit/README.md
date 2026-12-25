# @smtailor/site-kit

Front aplikacji w SMTailor. Programista pisze komponenty w React, a klient w SMTailor:

- układa **sekcje** stron informacyjnych (dodaje, usuwa, zmienia kolejność, ukrywa) i edytuje ich pola,
- zmienia **teksty i wygląd ekranów aplikacji** (logowanie, panel klienta…), których logika zostaje w kodzie,
- ustawia **wygląd** całej strony: kolory, czcionkę, logo,
- widzi wszystko **na żywo w podglądzie** w edytorze SMTailor, a potem publikuje.

Treść jest zapisana w aplikacji (app-kit z `site: true`), nie w SMTailor. Kontrakt: `smtailor.site/1`.

## Opis strony

```js
import { defineSection, defineScreen, defineSite, defineTheme, field, paragraphs } from '@smtailor/site-kit';

const text = defineSection({
  type: 'text',
  label: 'Tekst',
  category: 'Treść',
  fields: {
    title: field.text('Tytuł', { default: 'Doradztwo' }),
    body: field.textarea('Treść', { help: 'Akapity rozdziel pustą linią.' }),
    button: field.link('Przycisk', { default: { label: 'Kontakt', href: '/kontakt' } }),
  },
  render: ({ data }) => (
    <section>
      <h2>{data.title}</h2>
      {paragraphs(data.body).map((p, i) => <p key={i}>{p}</p>)}
      {data.button.label && <a href={data.button.href}>{data.button.label}</a>}
    </section>
  ),
});

// Ekran aplikacji: logika w kodzie, teksty w SMTailor.
const login = defineScreen({
  type: 'login',
  label: 'Logowanie',
  fields: { title: field.text('Tytuł', { default: 'Witaj ponownie' }), submit: field.text('Przycisk', { default: 'Zaloguj się' }) },
});

const theme = defineTheme({
  fields: { accent: field.color('Kolor główny', { default: '#242423' }), logo: field.image('Logo') },
  css: (v) => ({ '--accent': v.accent }),
});

export const site = defineSite({
  name: 'eKomis',
  theme,
  sections: [text],
  screens: [login],
  pages: [
    { id: 'doradztwo', path: '/doradztwo', title: 'Doradztwo', group: 'Usługi', sections: [{ type: 'text' }] },
    { id: 'login', path: '/login', title: 'Logowanie', group: 'Konto', screen: 'login' },
  ],
});
```

Pola (`field.*`): `text`, `textarea`, `image` (`{ url, alt }`, zdjęcie z Multimediów SMTailor), `link` (`{ label, href, bg?, fg? }`),
`href`, `toggle`, `color` (`#rrggbb` albo pusty), `select`, `list` (pozycje z własnymi polami). Każde pole ma `default`.
Wartości z SMTailor są sprowadzane do typu pola, a adresy odnośników i zdjęć są sprawdzane (bez `javascript:` itp.).

Przy każdym polu `link` edytor SMTailor pozwala ustawić „Kolory przycisku” (`bg`, `fg`). Nałóż je na swój przycisk przez
`buttonStyle`: `<a href={link.href} className="button" style={buttonStyle(link)}>{link.label}</a>` — bez własnych kolorów
zwraca `undefined` i przycisk zostaje przy wyglądzie strony. Przycisk bez tego stylu ignoruje kolory ustawione w edytorze.

`defineSite` sprawdza opis i rzuca `SiteDefinitionError` z listą problemów (zła nazwa, nieznana sekcja, zła wartość domyślna…).

## W aplikacji (React)

```jsx
import { SiteProvider, Sections, useScreen, useTheme, usePreview, fill } from '@smtailor/site-kit/react';

function Root() {
  const location = useLocation();
  const navigate = useNavigate();
  return (
    <SiteProvider site={site} contentUrl={`${API_URL}/smtailor/site`} location={location.pathname} navigate={navigate}>
      <Routes>
        <Route path="/doradztwo" element={<Sections page="doradztwo" />} />
        <Route path="/login" element={<Login />} />
      </Routes>
    </SiteProvider>
  );
}

function Login() {
  const t = useScreen('login');
  return <form><h1>{t.title}</h1><button>{t.submit}</button></form>;
}
```

- `SiteProvider` pobiera opublikowaną treść (`GET /smtailor/site` z app-kit), pamięta ją w przeglądarce i ustawia zmienne CSS
  z `theme.css` na `<html>`. Bez `contentUrl` pokazuje treść domyślną z kodu.
- `Sections` rysuje sekcje strony w kolejności z SMTailor.
- `useScreen(typ)` — teksty ekranu, `useTheme()` — wygląd, `fill('Dzień dobry, {name}', { name })` — wstawianie wartości.
- `usePreview()` — `true` w podglądzie edytora: pokaż dane przykładowe zamiast prawdziwych (w podglądzie nie ma zalogowanego klienta).
- `useEditable(cel)` — atrybuty dla elementu, który w podglądzie da się kliknąć i edytować (menu, stopka, nagłówek ekranu).
  Poza podglądem zwraca `{}`:

  ```jsx
  const menu = useEditable({ kind: 'screen', screen: 'layout' });
  return <aside className="sidebar" {...menu}>…</aside>;
  ```
- `usePreviewMode()` — `'edit'` (kliknięcie zaznacza w edytorze) albo `'browse'` (podgląd jak u klienta, odnośniki działają).

### Ustawienia strony

Każda strona ma te same ustawienia, które właściciel zmienia w SMTailor („Ustawienia strony”): **tytuł** i **opis** strony
oraz **ikonę w karcie przeglądarki**. Programista niczego nie definiuje — `SiteProvider` sam wpisuje je do dokumentu
(`<title>`, `<meta name="description">`, `<link rel="icon">`). Dopóki właściciel nie ustawi ikony, zostaje ta z `index.html`.

```js
export const site = defineSite({
  name: 'Sklep',
  settings: { title: 'Sklep z komputerami', description: 'Komputery składane na zamówienie.' }, // wartości na start (opcjonalnie)
  …
});
```

- `usePageTitle('Koszyk')` — tytuł bieżącej podstrony: karta pokazuje „Koszyk · Sklep z komputerami”. Zamiast
  `document.title = …` w kodzie: nazwa strony po kropce zawsze jest tą z SMTailor.
- `useSiteSettings()` — `{ title, description, favicon: { url, alt } }`, gdy strona chce pokazać je sama.
- `settings: false` — aplikacja sama pilnuje tytułu i ikony; blok znika z SMTailor.
- Tytuł, opis i ikona są wpisywane w przeglądarce. Wyszukiwarki, które uruchamiają skrypty (Google), je widzą;
  podglądy odnośników w komunikatorach czytają sam `index.html`.

### Tytuł i opis podstrony (0.9)

Podstrona może mieć własny tytuł i opis w wyszukiwarce. Programista podaje wartości na start, a właściciel zmienia
je w SMTailor („Ustawienia strony” → „Ta podstrona w wyszukiwarce”):

```js
pages: [
  { id: 'oferta', path: '/oferta', title: 'Oferta', sections: [...], meta: { title: 'Oferta — komputery do gier', description: 'Zestawy składane na zamówienie.' } },
]
```

`SiteProvider` wpisuje je do dokumentu (podaj mu `location`, żeby wiedział, która podstrona jest otwarta). Pusty tytuł
podstrony — zostaje tytuł strony. Tytuł podany wprost przez `usePageTitle` (np. nazwa produktu) wygrywa z tytułem
podstrony. Na serwerze to samo zwraca `site.pageHead(content, 'oferta')` → `{ title, description, icon }`.

## Wersje językowe (0.9)

Strona w kilku językach ma **osobny opis dla każdego języka**: te same sekcje i ekrany, a strony z adresami
i treścią na start w tym języku.

```js
const LANGUAGES = [
  { code: 'pl', label: 'Polski', path: '/pl' },   // path — strona główna w tym języku
  { code: 'en', label: 'English', path: '/en' },
];

export const siteFor = (language, texts) =>
  defineSite({
    name: 'Moja strona',
    languages: LANGUAGES,
    language,
    sections: [hero, text],
    screens: [menu],
    pages: [
      {
        id: 'home',                       // to samo id w każdym języku
        path: `/${language}`,
        title: texts.homeTitle,
        sections: [{ type: 'hero', data: { title: texts.heroTitle } }],   // treść na start w tym języku
        alternates: { pl: '/pl', en: '/en' },                              // ta podstrona w innych językach
      },
    ],
  });
```

- Treść z SMTailor jest zapisana osobno dla każdego języka (`languages.<kod>` w treści), a **wygląd i ustawienia
  strony są wspólne**. Strony albo ekranu, którego właściciel nie zmienił, nie ma w zapisanej treści — pokazuje
  się treść na start z kodu.
- Edytor SMTailor pokazuje wybór języka i po zmianie otwiera tę samą podstronę w wybranym języku
  (`alternates`, a bez niego `path` języka). Strona w nowym języku zgłasza się edytorowi ze swoim opisem.
- W przeglądarce ładuj tylko teksty bieżącego języka (np. `import()` pliku z tekstami), nie wszystkich.

## Strona rysowana na serwerze (0.9)

Dla stron, którym zależy na wyszukiwarkach i szybkości (landing, sklep), są dwie drogi.

**1. Odwiedzający dostają HTML z serwera bez dodatkowego JavaScriptu** — `StaticSections` z `@smtailor/site-kit/static`.
Moduł nie ma hooków ani kontekstu, więc działa w komponentach serwera (Next.js):

```jsx
import { StaticSections } from '@smtailor/site-kit/static';

export default async function Page() {
  const content = site.resolve(await publishedContent());   // GET /smtailor/site, z pamięcią podręczną serwera
  return <StaticSections site={site} content={content} page="home" />;
}

export async function generateMetadata() {
  const head = site.pageHead(site.resolve(await publishedContent()), 'home');
  return { title: head.title, description: head.description };
}
```

Komponent sekcji dostaje `content` (całą treść), więc teksty ekranów bierze z `content.screens.menu` zamiast
z `useScreen` — wtedy ten sam komponent działa na serwerze i w podglądzie. `SiteProvider` i `Sections` ładuj
tylko w podglądzie edytora (`?smtailor-preview` w ramce), np. przez `import()` po sprawdzeniu `isPreview()`.

**2. Cała strona w React, a serwer daje pierwszą treść** — `SiteProvider` z `initialContent`:

```jsx
<SiteProvider site={site} initialContent={sliceContent(content, { language: 'pl', pages: ['home'] })} head={false}>
  <Sections page="home" />
</SiteProvider>
```

- `initialContent` — opublikowana treść pobrana na serwerze (`null` = treść z kodu). Strona rysuje ją od razu,
  także w HTML z serwera; w podglądzie edytora zaczyna od tego samego HTML i dopiero potem włącza zaznaczanie.
- `sliceContent(content, { language, pages, screens })` — wycinek dla jednej podstrony, żeby HTML nie niósł
  treści wszystkich podstron i języków.
- `head={false}` — tytuł, opis i ikonę wpisuje serwer (`site.pageHead`), `SiteProvider` nie rusza nagłówka.

Strona, która przy przejściu między podstronami ładuje się od nowa (zwykłe odnośniki), zostaje w podglądzie:
`isPreview()` pamięta podgląd w pamięci sesji ramki. Podaj `navigate={(path) => window.location.assign(path)}`,
żeby edytor mógł otworzyć wybraną podstronę. Tytuł i opis podstrony podane w kodzie (`meta`) trafiają na stronę
co do znaku — przenoszona strona zachowuje to, co ma dziś w wyszukiwarce.

### Kolory sekcji

Jak w edytorze stron SMTailor, pojedyncza sekcja może mieć własne kolory. Wygląd mówi, które pola kolorów sekcja
może zmienić (role: `background` — tło sekcji, `text` — nagłówki i treść, `accent` — przyciski i wyróżnienia,
`surface` — karty):

```js
const theme = defineTheme({
  fields: { bg: field.color('Tło'), ink: field.color('Tekst'), button: field.color('Przyciski'), card: field.color('Karty') },
  css: (v) => ({ '--bg': v.bg, '--ink': v.ink, '--button': v.button, '--card': v.card }),
  sectionColors: { background: 'bg', text: 'ink', accent: 'button', surface: 'card' },
});
```

Sekcja z własnymi kolorami dostaje na swoim elemencie (`.smtailor-section`) zmienne CSS z `css` policzone z tymi
kolorami, `background-color` i `color` (przy tle i tekście) oraz `data-smtailor-colors="background accent"` — do
własnego CSS, np. odstępu wokół sekcji z tłem. Sekcja bez kolorów z wyglądu (mapa, film) ma `colors: false`.

### Kolory ekranów

Ekrany aplikacji (menu, logowanie, formularze) mają kolory tak samo jak sekcje: w SMTailor zaznacza się element
z `useEditable({ kind: 'screen', screen })` i ustawia „Kolory”. Element dostaje te same atrybuty co sekcja
(`style` ze zmiennymi CSS i `data-smtailor-colors`) — także na stronie u klientów, nie tylko w podglądzie. Gdy
element ma własny `style`, połącz go: `style={{ ...area.style, ...mojStyl }}`.

Gdy w elemencie rola ma zmieniać inne pole wyglądu, podaj własną mapę — np. akcent menu to kolor aktywnej pozycji,
a nie przycisków:

```js
const layout = defineScreen({ type: 'layout', label: 'Menu i stopka', colors: { accent: 'menuColor' }, fields: { … } });
```

Mapa łączy się z `theme.sectionColors` (ta sama składnia działa w `defineSection`); `colors: false` wyłącza kolory
ekranu.

## Strona w wyszukiwarkach — automatycznie (0.10)

Aplikacja na site-kit nie wymaga pracy nad SEO przy każdej podstronie. Wszystko wynika z opisu strony
(`defineSite`) i treści z SMTailor, a podaje to **serwer strony** — polecenie `smtailor-site`, które zastępuje
nginx przy zbudowanej stronie (Vite):

| Co | Skąd |
|---|---|
| treść w HTML (nagłówki, teksty, produkty) — robot nie musi uruchamiać JavaScriptu | `render` z `src/entry-server` |
| `<title>` i opis każdej podstrony, zawsze inne | SMTailor („Ta podstrona w wyszukiwarce”), a bez wpisu: „Nazwa podstrony · Tytuł strony” i początek treści; gdy treści do streszczenia nie ma — „Nazwa — opis strony” (0.11) |
| adres kanoniczny, `hreflang` wersji językowych, `<html lang>` | adresy z opisu strony, adres główny z API (`site.origin`) |
| podgląd linku (Open Graph), dane strukturalne (`WebSite`, `Organization`, `BreadcrumbList`, `Product`) | treść i ustawienia strony, rekordy podstron |
| `/sitemap.xml` i `/robots.txt` | strony z opisu strony i rekordy podstron z `:fragmentem` (app-kit `site.records`) |
| status 404 dla adresu, którego nie ma; przekierowanie adresu z ukośnikiem na końcu | opis strony |
| przekierowanie na stałe (301) ze starego adresu podstrony (0.11) | `redirects` w opisie strony |
| kolory i krój pisma z SMTailor oraz CSS wybranych wyglądów już w HTML — bez mignięcia domyślnym wyglądem (0.11) | treść strony, biblioteka wariantów |
| kompresja, pamięć podręczna plików, gotowe podstrony w pamięci serwera | serwer strony |
| odświeżenie po publikacji w SMTailor | `POST /__smtailor/refresh` (app-kit `site.onPublish`) |

Właściciel ma w SMTailor („Ustawienia strony”) trzy nowe pola: **zdjęcie przy udostępnianiu linku**,
**strona widoczna w wyszukiwarkach** (wyłączona — `noindex` na każdej podstronie i pusta mapa strony)
i **kod weryfikacyjny Google** (Search Console).

### Co dopisuje programista

1. Podstrony nie dla wyszukiwarek (logowanie, konto, koszyk): `index: false` w opisie strony.
   Tytuł sekcji rysuj znacznikiem z właściwości `heading` (`h1` w pierwszej widocznej sekcji, `h2` w kolejnych):
   `render: ({ data, heading: Title }) => <Title>{data.title}</Title>` — podstrona ma wtedy jeden nagłówek główny,
   jakkolwiek klient ułoży sekcje.
2. `src/entry-server.jsx` — opis strony i rysowanie na serwerze:

```jsx
import { renderToString } from 'react-dom/server';
import { StaticRouter } from 'react-router-dom/server';
import { site } from './site';
import { Pages } from './App';

export { site };                       // strona z wersjami językowymi: export const sites = [sitePl, siteEn]
export function render({ url, content, data }) {
  return renderToString(
    <StaticRouter location={url}>
      <Pages initialContent={content} data={data} />   {/* → <SiteProvider initialContent data> */}
    </StaticRouter>,
  );
}
```

3. Start w przeglądarce od HTML z serwera (`src/main.jsx`):

```jsx
import { serverState } from '@smtailor/site-kit/react';

const state = serverState();           // undefined: podgląd w edytorze albo strona bez serwera strony
if (state) hydrateRoot(root, <App initialContent={state.content} />);
else createRoot(root).render(<App />);
```

4. Budowanie i start: `vite build && vite build --ssr src/entry-server.jsx --outDir dist-server`, potem
   `smtailor-site` (zmienne `PORT`, `API_URL`; opcje `--dist`, `--entry`, `--port`).

Kod rysowany na serwerze nie może sięgać do `window`, `document` ani `localStorage` w trakcie rysowania —
tylko w `useEffect` i w obsłudze zdarzeń. Błąd rysowania nie psuje strony: robot dostaje wtedy nagłówek SEO,
a treść rysuje przeglądarka (błąd jest w logu serwera).

5. Stare adresy. Podstrona zmieniła adres albo zniknęła — wpisz to w opisie strony, a serwer strony odpowie
   przekierowaniem na stałe i wyszukiwarka przeniesie pozycję na nowy adres:

```js
defineSite({
  redirects: { '/czesci': '/konfigurator', '/blog/stary-wpis': '/blog/nowy-wpis' },
  // …
});
```

   W aplikacji te same adresy bierze router: `Object.entries(site.redirects)` (przejście bez przeładowania
   i praca bez serwera strony).

### Pamięć przeglądarki przy starcie z serwera (0.11)

Pierwszy rysunek w przeglądarce musi być taki sam jak HTML z serwera, a serwer nie zna koszyka, zalogowanego
klienta ani niczego z `localStorage`. Zamiast czytać pamięć w trakcie rysowania:

```jsx
import { ClientOnly, useHydrated, useStored } from '@smtailor/site-kit/react';

// Wartość z pamięci przeglądarki: na serwerze i przy pierwszym rysunku `empty`, zaraz potem zapisana wartość.
const [lines, setLines, loaded] = useStored(readCart, writeCart, []);

const hydrated = useHydrated();        // false na serwerze i przy pierwszym rysunku, potem true

// Ekran, który ma sens tylko w przeglądarce (koszyk, zamówienie, konto): serwer rysuje `fallback`.
<ClientOnly fallback={<Skeleton />}><Checkout /></ClientOnly>
```

`useCart` (sklep SMTailor) działa tak od razu i zwraca `loaded`. Dopóki `loaded` jest `false`, nie pokazuj
„koszyk jest pusty” — pokaż szkielet.

Dostawca danych aplikacji, który stoi **nad** `SiteProvider` (np. katalog sklepu potrzebny w nagłówku),
dostaje magazyn danych serwera przez `DataProvider`:

```jsx
export function Shop({ initialContent, data }) {
  return (
    <DataProvider data={data}>         {/* `data` z render({ url, content, data }) */}
      <ShopProvider>                   {/* useSiteData / useShopCatalog działają już tutaj */}
        <Pages initialContent={initialContent} />
      </ShopProvider>
    </DataProvider>
  );
}
```

### Dane ekranów w HTML — `useSiteData`

Ekran, który pobiera dane (lista produktów, wpis), dostaje je już na serwerze:

```jsx
const { data: product, loading } = useSiteData(`produkt:${slug}`, () => api.product(slug));
usePageTitle(product?.name, product?.description);   // tytuł i opis podstrony po przejściu w przeglądarce
```

Serwer wywołuje funkcję, czeka na wynik (najdłużej 4 s) i rysuje stronę z danymi; przeglądarka zaczyna od tych
samych danych bez drugiego pobierania. `useShopCatalog` działa tak od razu — produkty sklepu są w HTML.
Wynik musi dać się zapisać jako JSON.

Od 0.11 serwer pamięta wynik przez minutę (`dataTtlMs` w `createSiteServer`), więc
wszystkie podstrony — także adresy z `?…` — korzystają z jednego pobrania. Podstrona z danymi ekranów jest
po tym czasie odświeżana w tle: odwiedzający dostaje od razu gotową wersję, następny już nową. Gdy pobranie
się nie uda, serwer próbuje ponownie po 5 s, a nie dopiero po publikacji w SMTailor.

### Strażnik SEO w CI

```
smtailor-site check                        # uruchamia zbudowaną stronę i sprawdza ją jak robot
smtailor-site check --base https://adres   # sprawdza stronę, która już działa
```

Przechodzi po mapie strony i odnośnikach. **Błędy** (kod wyjścia 1): podstrona bez treści w HTML, brak albo
więcej niż jeden `<h1>`, brak tytułu albo ten sam tytuł na dwóch podstronach, brak albo zły adres kanoniczny,
brak `lang` albo `viewport`, zdjęcie bez `alt`, odnośnik do adresu, którego nie ma, `noindex` albo
przekierowanie w mapie strony, wersja językowa bez odnośnika zwrotnego, zepsute dane strukturalne, adres, którego
nie ma, z odpowiedzią inną niż 404. **Uwagi**: brak albo powtórzony opis, za długi tytuł lub opis, podstrona
z odnośnika, której nie ma w mapie strony, odnośnik do starego adresu (przekierowanie).

Adres z `?…`, którego adres kanoniczny wskazuje inną podstronę (filtr listy, wybrany produkt w konfiguratorze),
to odmiana tej podstrony (0.11): nie musi być w mapie strony ani mieć własnego tytułu — strażnik sprawdza
tylko, czy wskazana podstrona istnieje.

### Bez serwera strony

Moduł `@smtailor/site-kit/seo` nie zależy od przeglądarki ani Reacta: `pageSeo`, `seoTags`, `injectSeo`,
`sitemapEntries`, `sitemapXml`, `robotsTxt`. W Next.js można nim zasilić `generateMetadata`, `sitemap.ts`
i `robots.ts`; `createSiteServer` z `@smtailor/site-kit/server` da się wpiąć we własny serwer HTTP (`handler`).

## Role i warianty

**Rola** mówi, po co element jest na stronie, niezależnie od tego, jak wygląda: nagłówek, baner, pytania i odpowiedzi,
stopka. Sekcja albo ekran z rolą ma w SMTailor etykietę roli, a gdy strona podaje **bibliotekę wariantów**, można go
tam zamienić na inny wygląd tej samej roli z edytora stron SMTailor („Zmień wygląd”).

```js
const hero = defineSection({
  type: 'hero',
  label: 'Baner',
  role: 'hero',
  // Pola puli roli → pola tej sekcji, gdy nazywają się inaczej (te same nazwy nie potrzebują wpisu).
  roleFields: { headline: 'title', lead: 'text', primary: 'button' },
  fields: { title: field.text('Nagłówek'), text: field.textarea('Opis'), button: field.link('Przycisk') },
  render: Hero,
});

const header = defineScreen({ type: 'header', label: 'Nagłówek', global: true, role: 'header', roleFields: { brand: 'brandName' }, fields: { … } });
```

Role to klucze ze słownika SMTailor — lista `SECTION_ROLES`: `header`, `hero`, `promo`, `text`, `features`, `offer`,
`gallery`, `stats`, `testimonials`, `faq`, `products`, `sale-products`, `product`, `product-search`,
`product-filters`, `product-categories`, `product-page`, `cart`, `cart-button`, `delivery`, `legal`, `form`, `cta`,
`map`, `contact`, `footer`. Nieznana rola albo `roleFields` wskazujące pole, którego element nie ma, to błąd opisu
strony (`defineSite` go zgłasza). Po `roleFields` SMTailor przenosi treść elementu na wybrany wariant.

### Biblioteka wariantów

Wariantów site-kit nie zawiera. Aplikacja dostaje je jako osobną paczkę i podaje w opisie strony:

```js
import { blocks } from '…paczka wariantów…';

export const site = defineSite({ name: 'Sklep', blocks, theme, sections, screens, pages });
```

```ts
interface BlockLibrary {
  name: string;
  version: string;
  css: string; // CSS wszystkich wariantów; trafia do <head> raz, gdy strona rysuje choć jeden wariant
  types: Record<string, { role: string; name?: string; Component: ComponentType<BlockProps>; defaults?: () => Values }>;
}
interface BlockProps {
  id: string; // id sekcji albo `screen-<rodzaj>`
  data: Values; // treść wariantu z SMTailor
  colors: { background: string; text: string; accent: string; surface: string };
  context: BlockContext; // { preview, cart?, …dodatki aplikacji }
}
```

Opis strony (`site.manifest()`) wymienia wtedy warianty, które strona umie narysować:
`blocks: { name, version, types: [{ type, role }] }`.

### Co się rysuje

Wybrany wygląd jest w treści strony: przy sekcji `variant: { type, data }`, przy ekranie
`screenVariants[rodzaj]: { type, data }`. Strona rysuje wariant tylko wtedy, gdy biblioteka ma ten `type` i jego rola
jest równa roli elementu. W każdym innym razie (strona bez biblioteki, starsza paczka bez tego wariantu, inna rola)
element rysuje się po swojemu, a zapisana treść wariantu zostaje nietknięta.

- **Sekcje**: `Sections` samo rysuje wariant zamiast `render` sekcji.
- **Ekrany**: `useScreenVariant(rodzaj)` zwraca gotowy element albo `null`:

```jsx
import { useEditable, useScreen, useScreenVariant } from '@smtailor/site-kit/react';

function Header() {
  const variant = useScreenVariant('header');
  const texts = useScreen('header');
  const area = useEditable({ kind: 'screen', screen: 'header' });
  if (variant) return variant;
  return <header {...area}>{texts.brandName}</header>;
}
```

Element wariantu zaznacza się w podglądzie jak element z `useEditable`. **Kolory** wariantu to cztery role elementu
(tło, tekst, akcent, karty): wartości z wyglądu strony przez `theme.sectionColors` albo własną mapę elementu,
a na wierzchu własne kolory sekcji lub ekranu — „Kolory” w SMTailor działają na wariancie tak samo jak na zwykłym
elemencie. Rola bez pola w wyglądzie ma wartość domyślną (`#ffffff`, `#111111`, `#111111`, `#f5f5f5`).

**Odnośniki** `<a href="/…">` wewnątrz wariantu przechodzą przez `navigate` z `SiteProvider` — bez przeładowania
strony (adresy innych stron, nowa karta i pliki do pobrania zostają przeglądarce). **Dodatki aplikacji**, np. koszyk
do odnośnika w nagłówku, podaje `blockContext` — obiekt albo funkcja:

```jsx
<SiteProvider site={site} contentUrl={…} navigate={navigate} blockContext={{ cart: { count, href: '/koszyk' } }}>
```

Wariant, który się wysypie, nie zabiera strony: sekcja rysuje wtedy własny wygląd, ekran — nic.

### Ekran rozdzielony na dwa

Gdy ekran dzieli się na dwa (np. „Menu i stopka” na nagłówek i stopkę), nowe ekrany wskazują dawną nazwę:

```js
const header = defineScreen({ type: 'header', label: 'Nagłówek', role: 'header', from: 'layout', fields: { … } });
const footer = defineScreen({ type: 'footer', label: 'Stopka', role: 'footer', from: 'layout', fields: { … } });
```

Dopóki nowy ekran nie ma własnej zapisanej treści, bierze wartości pól o tych samych kluczach z treści zapisanej pod
dawną nazwą (a własne kolory — gdy nie ma też swoich) — opublikowana strona nie traci menu ani stopki. Pola zachowują
więc swoje klucze. Opis strony podaje `from` przy ekranie, żeby edytor wczytał starą treść tak samo.

## Sklep SMTailor

Strona sprzedaje przez sklep SMTailor za pośrednictwem serwera aplikacji
(`kit.shop.storefrontRouter()` z `@smtailor/app-kit`, zwykle pod `/api/shop`). Klucz sklepu nie trafia do przeglądarki.
Ceny są w groszach.

```tsx
import { filterByParams, formatPrice } from '@smtailor/site-kit';
import { useCart, useShopCatalog } from '@smtailor/site-kit/react';

function Procesory({ socket }: { socket: string }) {
  const { catalog, error } = useShopCatalog('/api/shop');
  const cart = useCart(catalog);
  if (error) return <p>{error.message}</p>;
  const list = filterByParams(catalog?.products ?? [], { 'pc.socket': socket, 'pc.tdp': { max: 120 } });
  return (
    <>
      {list.map((product) => (
        <button key={product.id} disabled={!product.inStock} onClick={() => cart.add(product.variants[0].id)}>
          {product.name} — {formatPrice(product.price)}
        </button>
      ))}
      <p>W koszyku: {cart.count} szt., {formatPrice(cart.subtotal)}</p>
    </>
  );
}
```

- **Klient.** `createShopApi(adres)` ma metody:
  - `catalog()`, `quote({ lines, deliveryId, codes })`;
  - `placeOrder(dane, kluczIdempotencji?)`, `order(token)`, `pay(token)`, `withdraw(token, dane)`;
  - `points(zapytanie)`.

  Błędy to `ShopError` z `code` i `message` po polsku, gotowym do pokazania.
- **Koszyk.**
  - `useCart(catalog, storageKey?)` zapamiętuje koszyk w przeglądarce.
  - Ma metody `add`, `set`, `remove`, `replace` (np. cały zestaw z konfiguratora) i `clear`.
  - Zwraca `items` z problemami (`missing`, `stock`), `subtotal`, `count` i `ok`.
  - Ostateczną kwotę z promocjami i dostawą liczy sklep: `quote()`. `expectedTotal` w zamówieniu chroni przed zmianą ceny w międzyczasie.
- **Parametry.**
  - `filterByParams(produkty, { klucz: wartość | [lista] | { min, max } })` filtruje produkty.
  - Wielkość liter nie ma znaczenia.
  - Parametr z listą wartości (np. `pc.ddr: ['DDR4', 'DDR5']`) pasuje, gdy pasuje którakolwiek z nich.
- Funkcje bez Reacta (`addToCart`, `setCartQuantity`, `cartSummary`, `readCart`, `writeCart`) działają też poza Reactem.

## Podgląd w edytorze SMTailor

Edytor otwiera stronę w ramce z `?smtailor-preview=1`. Strona wysyła mu opis (`site.manifest()`: pola, ekrany, strony
i sekcje na start), a edytor odsyła szkic przy każdej zmianie. Kliknięcie sekcji albo elementu z `useEditable`
wybiera go do edycji (w trybie edycji odnośniki i przyciski strony nie działają; w trybie podglądu — działają).
Strona rysuje ramki zaznaczenia i podaje edytorowi położenie elementów, a edytor rysuje obok ramki strony etykietę,
przyciski „+” i narzędzia sekcji — tak jak w edytorze stron SMTailor.

Wiadomości są przyjmowane tylko z adresów `previewOrigins` (domyślnie `https://smtailor.com` i `https://*.smtailor.com`).
Serwer strony musi pozwolić SMTailor na ramkę, np. w nginx:

```nginx
add_header Content-Security-Policy "frame-ancestors 'self' https://smtailor.com https://*.smtailor.com" always;
```

## Backend

W app-kit włącz stronę: `smtailor({ name: 'eKomis', site: true })` (albo `site: { publish: 'owner' }`). Szkic zapisuje edytor SMTailor
przez przepustki, publikacja trafia do dziennika zmian, a `GET /smtailor/site` zwraca treść opublikowaną.
