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

Pola (`field.*`): `text`, `textarea`, `image` (`{ url, alt }`, zdjęcie z Multimediów SMTailor), `link` (`{ label, href }`),
`href`, `toggle`, `color` (`#rrggbb` albo pusty), `select`, `list` (pozycje z własnymi polami). Każde pole ma `default`.
Wartości z SMTailor są sprowadzane do typu pola, a adresy odnośników i zdjęć są sprawdzane (bez `javascript:` itp.).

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

## Podgląd w edytorze SMTailor

Edytor otwiera stronę w ramce z `?smtailor-preview=1`. Strona wysyła mu opis (`site.manifest()`: pola, ekrany, strony
i sekcje na start), a edytor odsyła szkic przy każdej zmianie. Kliknięcie sekcji w podglądzie wybiera ją do edycji.

Wiadomości są przyjmowane tylko z adresów `previewOrigins` (domyślnie `https://smtailor.com` i `https://*.smtailor.com`).
Serwer strony musi pozwolić SMTailor na ramkę, np. w nginx:

```nginx
add_header Content-Security-Policy "frame-ancestors 'self' https://smtailor.com https://*.smtailor.com" always;
```

## Backend

W app-kit włącz stronę: `smtailor({ name: 'eKomis', site: true })` (albo `site: { publish: 'owner' }`). Szkic zapisuje edytor SMTailor
przez przepustki, publikacja trafia do dziennika zmian, a `GET /smtailor/site` zwraca treść opublikowaną.
