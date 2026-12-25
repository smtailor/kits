# @smtailor/app-kit

Backend aplikacji budowanej w SMTailor. Z kilku opisów w kodzie powstaje API panelu administracyjnego (kontrakt `smtailor.admin/1`). Panel rysuje `@smtailor/admin-kit` albo SMTailor.

- **Zmienne środowiskowe**: jedno miejsce, typy, sekrety zamaskowane w logach (`defineEnv`).
- **Zasoby**: lista, wyszukiwanie, filtry, szczegóły, edycja, dodawanie i kosz na zwykłych modelach Mongoose (`defineResource`).
- **Akcje**: przyciski na rekordzie, na zaznaczonych rekordach albo nad listą, z mini-formularzem i potwierdzeniem.
- **Ustawienia** firmy edytowane w panelu (`defineSettings`) i **liczby** na stronie startowej (`defineMetric`).
- **Konta panelu** z poziomami `view` / `edit` / `owner`, **dziennik zmian** każdej operacji.

Działa z Express 4 i 5 oraz Mongoose 7, 8 i 9, w CommonJS i ESM. Aplikacja z app-kit działa samodzielnie, bez SMTailor.

## Instalacja

```bash
npm install @smtailor/app-kit
```

## Przykład

```js
// src/admin.js
const { smtailor } = require('@smtailor/app-kit');
const User = require('./models/User');
const Vehicle = require('./models/Vehicle');

const kit = smtailor({ name: 'Ekomis' });

kit.defineResource('users', {
  model: User,
  label: { one: 'Użytkownik', many: 'Użytkownicy' },
  title: (u) => u.nazwa || u.mail,
  fields: {
    nazwa: { type: 'text', label: 'Nazwa firmy', required: true },
    mail: { type: 'email', label: 'E-mail', required: true, createOnly: true },
    nip: { type: 'text', label: 'NIP', pattern: /^\d{10}$/, patternMessage: 'NIP to 10 cyfr.' },
    status: { type: 'select', options: { active: 'Aktywny', blocked: 'Zablokowany' }, readOnly: true },
    data_waznosci: { type: 'date', label: 'Konto ważne do' },
  },
  list: { columns: ['nazwa', 'mail', 'status', 'data_waznosci'], sort: 'nazwa' },
  search: ['nazwa', 'mail', 'nip'],
  filters: { status: true, data_waznosci: true },
  actions: {
    block: {
      label: 'Zablokuj',
      danger: true,
      bulk: true,
      input: { reason: { type: 'textarea', label: 'Powód', required: true } },
      visible: (u) => u.status !== 'blocked',
      run: async (user, { reason }, ctx) => {
        user.status = 'blocked';
        user.blockedReason = reason;
        await user.save();
        ctx.log(`Powód: ${reason}`);
        return 'Konto zablokowane.';
      },
    },
  },
});

kit.defineResource('vehicles', {
  model: Vehicle,
  softDelete: 'deletedAt',
  title: (v) => `${v.marka} ${v.model} (${v.rocznik})`,
  fields: {
    marka: { type: 'text', required: true },
    model: { type: 'text' },
    rocznik: { type: 'text', pattern: /^\d{4}$/ },
    'masy.opony': { type: 'number', label: 'Opony', unit: 'kg', min: 0 },
    idusera: { type: 'ref', resource: 'users', label: 'Właściciel', required: true },
  },
  filters: { idusera: true },
  access: { delete: 'owner' },
});

module.exports = kit;
```

```js
// src/app.js
const express = require('express');
const kit = require('./admin');

const app = express();
app.set('trust proxy', 1); // za Traefikiem w Coolify: poprawny adres klienta i HTTPS
app.use('/smtailor', kit.router()); // przed własnym CORS aplikacji
app.use(cors(/* … */));
// … trasy aplikacji
```

`kit.router()` sprawdza opis z modelami. Przy błędzie aplikacja nie wystartuje, a komunikat wskaże miejsce i podpowie poprawkę:

```
DefinitionError: Opis panelu SMTailor zawiera błędy:
  ✖ vehicles.list.columns: pole „numerVim” nie ma opisu w fields (chodziło o „numerVin”?)
  ✖ vehicles.idusera: wskazuje na zasób „uzytkownicy”, którego nie ma
  ✖ users.password: pole jest w modelu ukryte (select: false), więc nie może trafić do panelu
```

W CI wystarczy `kit.check()`: zwraca `{ errors }` bez uruchamiania serwera.

## Pierwsze konto

```bash
npx smtailor-admin create --email szef@firma.pl --name "Jan Kowalski" --level owner
```

Polecenie wypisze hasło tymczasowe. Przy pierwszym logowaniu trzeba ustawić własne. Kolejne konta dodaje właściciel w panelu (zakładka „Konta panelu”). Pozostałe polecenia: `smtailor-admin reset-password --email …` i `smtailor-admin list`. Adres bazy pochodzi z `MONGODB_URI` (albo `DATABASE_URL`, `MONGO_URI`, `--uri`).

## Zmienne środowiskowe

Zmienne środowiskowe służą tylko do sekretów i do wartości, które różnią się między środowiskami. Stałe aplikacji trzymaj w kodzie (`src/config.js`). Ustawienia biznesowe, które klient zmienia sam, trzymaj w panelu (`defineSettings`). `process.env` czyta się wyłącznie w `src/env.js`:

```js
// src/env.js
const { defineEnv, secret, url, number, oneOf, list } = require('@smtailor/app-kit/env');

module.exports = defineEnv({
  MONGODB_URI: secret({ from: 'smtailor', label: 'Baza danych' }),
  JWT_SECRET: secret({ from: 'smtailor', generate: true, minLength: 32 }),
  EMAIL_PASSWORD: secret({ from: 'client', label: 'Hasło skrzynki', help: 'Hasło aplikacji z panelu poczty' }),
  PUBLIC_URL: url({ label: 'Adres strony' }),
  PAYMENTS_MODE: oneOf(['test', 'live'], { default: 'test', byEnvironment: { production: 'live' } }),
  CORS_ORIGINS: list({ optional: true }),
  PORT: number({ default: 5001, integer: true }),
});
```

Gdy czegoś brakuje, start kończy się czytelnym błędem z nazwami zmiennych, bez ich wartości. Sekrety w `console.log(env)` i `JSON.stringify(env)` są zamaskowane (`••••`). `from` mówi, kto dostarcza wartość: `smtailor` (platforma), `client` (klient, np. klucz operatora płatności) albo `developer`. SMTailor pokazuje to w formularzu zmiennych projektu. `envExample(spec)` tworzy `.env.example`, a `describeEnv(spec)` zwraca opis bez wartości. Przedrostek `SMTAILOR_` jest zarezerwowany dla platformy.

## Pola

| `type`             | W panelu                      | Uwagi                                                              |
| ------------------ | ----------------------------- | ------------------------------------------------------------------ |
| `text`, `textarea` | pole tekstowe                 | `minLength`, `maxLength`, `pattern`, `patternMessage`              |
| `email`, `url`, `phone` | pole z walidacją         |                                                                    |
| `number`           | liczba                        | `min`, `max`, `integer`, `unit`                                    |
| `date`, `datetime` | kalendarz                     | `date` zapisuje północ UTC, zwraca `RRRR-MM-DD`                    |
| `select`           | lista wyboru                  | `options`: `{ wartość: 'Etykieta' }` albo tablica                  |
| `toggle`           | przełącznik                   |                                                                    |
| `ref`              | wybór rekordu innego zasobu   | `resource`; identyfikator zapisany tekstem zostaje tekstem         |
| `json`             | podgląd (tylko odczyt)        |                                                                    |
| `tags`             | lista fraz, każda w linii     | tablica tekstów, bez pustych i bez powtórek (wielkość liter bez znaczenia); `maxItems`, `maxLength`, `pattern` dla każdej frazy |
| `image`            | adres zdjęcia z podglądem     | adres `http(s)://`                                                 |
| `list`             | wiersze z polami (np. podwarianty) | `fields` (pola wiersza, bez zagnieżdżeń), `itemKey` (unikalny klucz wiersza), `itemLabel`, `maxItems`; pole wiersza może mieć `default` |

**Lista wierszy.** Wiersz z tym samym `itemKey` po zapisie z panelu zachowuje to, czego panel nie zna: dane spoza `fields` i pola `readOnly` (np. ostatnia cena ustawiana przez program). Błąd w wierszu wraca przy polu (`fields['warianty.2.klucz']`) i jako zbiorczy komunikat (`fields.warianty`).

```js
variants: {
  type: 'list',
  label: 'Podwarianty',
  itemKey: 'key',
  itemLabel: 'label',
  fields: {
    key: { type: 'text', label: 'Klucz', required: true, pattern: /^[a-z0-9-]+$/ },
    label: { type: 'text', label: 'Nazwa' },
    queries: { type: 'tags', label: 'Frazy wyszukiwania' },
    enabled: { type: 'toggle', label: 'Włączony', default: true },
    lastPrice: { type: 'number', label: 'Ostatnia cena', unit: 'zł', readOnly: true },
  },
},
```

Wspólne opcje: `label`, `help`, `placeholder`, `required`, `readOnly`, `createOnly`, `section`, `sensitive` (wartość zamaskowana w dzienniku), `visibleIf` i `default`.

**Pole zależne od innego (`visibleIf`).** `socket: { type: 'text', visibleIf: { type: ['CPU', 'Motherboard'] } }` — panel pokazuje pole tylko przy tych wartościach pola `type` (w formularzu od razu po zmianie). Ukrycie dotyczy tylko panelu, zapisana wartość zostaje. **Wartość startowa (`default`)** działa w nowym wierszu listy i w formularzu akcji.

Klucz może być ścieżką w podschemacie (`'masy.opony'`). Pola spoza `fields` nie trafiają do panelu, a pól ukrytych w modelu (`select: false`, np. hasła) nie da się opisać.

## Zasób: wszystkie opcje

```js
kit.defineResource('nazwa', {
  model,                         // model Mongoose
  label: { one, many },          // nazwa w menu i nagłówkach
  description,
  title: (rekord) => '…',        // nazwa rekordu w nagłówku, dzienniku i odnośnikach
  softDelete: 'deletedAt',       // kosz zamiast kasowania (pole Date); dodaje akcję „Przywróć”
  fields: { … },
  list: { columns: [...], sort: '-createdAt', pageSize: 25 },
  search: ['pole', …],           // wyszukiwanie tekstowe (+ po identyfikatorze)
  filters: {
    status: true,                // filtr z pola (zakres dla liczb i dat, wybór dla select/ref)
    bezVin: { label: 'Bez VIN', where: { numerVin: { $in: [null, ''] } } }, // filtr nazwany
  },
  scope: { typ: 'firma' },       // warunek zawsze dokładany (też funkcja ctx => warunek)
  access: { read: 'view', create: 'edit', update: 'edit', delete: 'edit' }, // poziom, true/false albo (ctx, rekord) => bool
  defaults: { … },               // wartości startowe nowego rekordu (też funkcja ctx => …); panel pokazuje je w formularzu „Dodaj”
  hooks: { beforeSave, afterSave, beforeDelete, afterDelete },
  hints: (wartości, ctx, rekord) => ({ pole: 'tekst' }), // podpowiedzi na żywo w formularzu (niżej)
  actions: { … },
  views: { … },                  // zakładki na stronie rekordu (niżej)
  menu: { group: 'Sprzedaż', order: 10, hidden: false },
});
```

**Hooki.** `beforeSave(zmiany, ctx, rekord | null)` może zmienić `zmiany` albo przerwać zapis przez `throw kit.userError('Komunikat', { pole: 'Błąd przy polu' })`. Komunikat zobaczy osoba w panelu.

**Podpowiedzi na żywo (`hints`).** Krótki tekst pod polem formularza, liczony z tego, co jest teraz wpisane — zanim osoba zapisze. Na przykład cena wybranej części albo suma liczona z kilku pól:

```js
hints: async (values, ctx, record) => {
  // values: szkic formularza (tylko pola, które osoba może zmienić); record: zapisany rekord albo null przy dodawaniu
  const part = values.part ? await Part.findById(values.part).lean() : null;
  return {
    part: part ? `${part.price} zł` : null,
    pricingMode: part ? `Cena teraz: ${part.price + (values.surcharge || 0)} zł` : 'Wybierz część, żeby zobaczyć cenę.',
  };
},
```

Panel pyta po otwarciu formularza i chwilę po każdej zmianie (`POST /admin/:zasób/_hints`). Szkic nie jest sprawdzany jak przy zapisie: puste pole wymagane ma wartość `null`, a pole z wartością nie do odczytania jest pomijane — weź je wtedy z `record`. Tekst ma najwyżej 300 znaków i trafia tylko pod pola opisane w `fields`. Podpowiedź niczego nie blokuje: błąd funkcji trafia do logu, a formularz działa dalej bez podpowiedzi. Do sprawdzania danych służy `beforeSave`.

**Gdzie to naprawić (`fix`).** Błąd może wskazać miejsce, w którym da się usunąć jego przyczynę. SMTailor pokaże wtedy przy komunikacie przycisk (także przy zadaniu w tle, które się nie udało):

```js
throw kit.userError('Brak klucza eBay.', { fix: { target: 'env' } });              // „Zmienne i klucze” aplikacji
throw kit.userError('Włącz wysyłkę.', { fix: { link: { resource: 'ustawienia' } } }); // widok panelu (lista z filtrami albo rekord)
kit.shop.assertConnected();                                                           // brak klucza sklepu → „Połącz ze sklepem”
```

`target: 'shop'` prowadzi administratora SMTailor do „Połącz ze sklepem”. `label` zmienia napis na przycisku. Komunikaty przy polach podaje się wtedy jako `{ fields, fix }`. W akcji zbiorczej taki błąd przy pierwszym rekordzie przerywa całą akcję, bo dotyczy wszystkich rekordów.

**Akcje.** Opcje to `label`, `run(rekord, input, ctx)`, `input` (pola mini-formularza), `confirm`, `bulk` (wiele rekordów naraz), `global` (bez rekordu), `danger`, `inTrash`, `level` i `visible(rekord, ctx)`. `run` zwraca tekst albo `{ message, secret: { label, value } }`. `secret` panel pokaże raz, z przyciskiem „Kopiuj” (np. hasło tymczasowe), i nie trafia ono do dziennika. Zmiany rekordu wykonane w akcji trafiają do dziennika automatycznie, a `ctx.log('…')` dopisuje komentarz.

**Akcje w tle.** Z `background: true` akcja od razu oddaje numer zadania, a panel pokazuje pasek postępu z przyciskiem „Przerwij” (także po zamknięciu okna i u innych osób, nad listą i nad rekordem). W `run` jest `ctx.job`:

```js
search: {
  label: 'Szukaj ofert',
  background: true,
  run: async (part, input, ctx) => {
    for (const [i, source] of sources.entries()) {
      if (await ctx.job.cancelled()) return 'Przerwano.';
      await ctx.job.progress(i, sources.length, `Szukam: ${source.name}`);
      await source.search(part);
    }
    return 'Znaleziono 42 oferty.';
  },
},
```

Zadanie w tle można też uruchomić z kodu, np. z harmonogramu. Panel pokaże je nad listą zasobu tak samo; przerwać może osoba z prawem edycji zasobu:

```js
if (!(await kit.runningJobs('czesci')).length) {
  await kit.startJob('czesci', { label: 'Odświeżanie cen', action: 'refresh' }, async (job) => {
    await job.progress(0, parts.length);
    return 'Odświeżono 15 części.';
  });
}
```

Postęp zapisuje się najwyżej raz na sekundę. Zadanie, które przestało dawać znaki życia (np. restart serwera), panel pokazuje jako przerwane. Błąd spoza `kit.userError` osoba widzi jako „Błąd serwera”, a szczegóły zostają w logach. Akcja zbiorcza w tle liczy postęp sama, rekord po rekordzie. Zadania znikają po 30 dniach.

**Zakładki rekordu (`views`).** Obok „Dane” i „Historia zmian”:

```js
views: {
  // Rekordy innego zasobu wskazujące na ten (pole `ref`), z jego akcjami zbiorczymi i globalnymi.
  offers: { type: 'related', label: 'Oferty', resource: 'offers', field: 'part', columns: ['title', 'price'], sort: '-price', pageSize: 20 },
  // Wykres liniowy w czasie, jedna oś. Brak wartości (null) przerywa linię.
  history: {
    type: 'chart', label: 'Historia cen', format: 'currency', // currency = złote; też 'number' z `unit` albo 'percent'
    data: async (part) => ({
      series: [{ key: 'median', label: 'Mediana' }, { key: 'safe', label: 'Cena bezpieczna' }],
      points: (await Search.find({ part: part._id })).map((s) => ({ at: s.createdAt, values: { median: s.median, safe: s.safe } })),
    }),
  },
  // Tabela liczona w locie.
  variants: { type: 'table', label: 'Ceny wariantów', data: (part) => ({ columns: [{ key: 'name', label: 'Wariant' }, { key: 'price', label: 'Cena', format: 'currency' }], rows: [...] }) },
},
```

Wiersz tabeli z `$link` jest klikalny: `{ resource, filter }` otwiera listę zasobu z filtrami (nazwy z `filters` tamtego zasobu), a `{ resource, id }` otwiera rekord. Na przykład wiersz podwariantu prowadzi do jego ofert: `$link: { resource: 'oferty', filter: { currentPartId: part._id, variantKey: v.key } }`. Link do zasobu, którego ta osoba nie widzi, znika, a nieznane filtry są pomijane.

Zakładka `related` widać tylko z prawem odczytu tamtego zasobu. Globalna akcja tamtego zasobu dostaje pole `ref` do tego rekordu wypełnione z góry, a „Dodaj” otwiera formularz z wypełnionym `field`.

## Ustawienia i liczby

```js
kit.defineSettings('firma', {
  label: 'Dane firmy',
  fields: {
    nazwa: { type: 'text', required: true },
    telefon: { type: 'phone' },
    dniWaznosciKonta: { type: 'number', integer: true, min: 1 },
  },
  defaults: { nazwa: 'Ekomis', dniWaznosciKonta: 365 },
  public: ['nazwa', 'telefon'], // dostępne bez logowania: GET /smtailor/public/settings
});

const { dniWaznosciKonta } = await kit.settings('firma'); // w kodzie aplikacji

kit.defineMetric('prosby', {
  label: 'Prośby o przedłużenie',
  value: () => ExtensionRequest.countDocuments({ status: 'pending' }),
  link: { resource: 'extension-requests', filter: { status: 'pending' } },
  attention: true, // wyróżniony kafelek, gdy liczba > 0
  ttl: 60,         // liczona najwyżej raz na 60 sekund (domyślnie); 0 = przy każdym wejściu
});
```

## Wejście z SMTailor

Gdy aplikacja działa w SMTailor, osoby z zespołu biznesu wchodzą do panelu przez SMTailor, bez osobnych kont. SMTailor sprawdza uprawnienia osoby i dokleja do każdego zapytania przepustkę: token ważny około minuty, podpisany kluczem Ed25519 platformy, wystawiony na jedno konkretne zapytanie (metoda i ścieżka). Aplikacja sprawdza podpis kluczem publicznym pobranym z SMTailor i nie zna żadnego sekretu platformy.

Wejście włącza się samo, gdy SMTailor ustawi zmienne `SMTAILOR_API_URL` i `SMTAILOR_PROJECT_ID`. Projekt ich nie deklaruje w `src/env.js`. Żeby SMTailor mógł pokazać formularz „Zmienne i klucze”, przekaż opis zmiennych:

```js
// src/kit.js
const { smtailor } = require('@smtailor/app-kit');
const env = require('./env');

module.exports = smtailor({ name: 'eKomis', env });
```

- W dzienniku zmian wpis wygląda jak „Anna Nowak (SMTailor)”.
- Poziom osoby (`view`, `edit`, `owner`) wynika z jej roli w zespole biznesu w SMTailor.
- Konta panelu w aplikacji działają dalej. Zła przepustka nigdy nie przechodzi na ciasteczko panelu.
- `smtailor: false` wyłącza wejście. Do testów: `smtailor: { apiUrl, projectId }`.

## Sklep SMTailor (`kit.shop`)

Aplikacja może prowadzić produkty i ceny w sklepie SMTailor i sprzedawać przez niego:
koszyk, płatności, dostawy, zwroty, e-maile i statystyki zostają w SMTailor. Właściciel widzi
w Sklepie produkty i bieżące ceny. Klucz sklepu (`SMTAILOR_SHOP_KEY`) wpisuje SMTailor
przyciskiem „Połącz ze sklepem” w panelu admina. Projekt nie deklaruje go w `src/env.js`.

```js
const { smtailor, pricingSettings } = require('@smtailor/app-kit');

// Ustawienia cen w panelu aplikacji: marża ogólna i dla kategorii, minimalny zysk, zaokrąglenie.
kit.defineSettings('pricing', pricingSettings({ categories: [{ key: 'gpu', label: 'Karty graficzne' }] }));

// Skąd brać koszty (np. ceny dostawców z bazy aplikacji). Po zapisaniu ustawień cen kit przelicza
// ceny i wysyła do sklepu tylko różnice; wynik widać po zapisie i w dzienniku.
kit.shop.pricing({
  costs: async () => (await Part.find().lean()).map((part) => ({ externalId: part.sku, cost: part.cost, category: part.group, stock: part.stock })),
});

// Pośrednik sprzedaży dla strony: klucz zostaje na serwerze, IP kupującego idzie do sklepu.
// `{ unlisted: true }` — katalog także z produktami ukrytymi na stronach sklepu (pole `listed: false`), np. dla konfiguratora.
app.use('/api/shop', kit.shop.storefrontRouter());

// Powiadomienia o zamówieniach (podpisane przez SMTailor, każde obsłużone raz).
kit.shop.on('order.paid', async (event) => Build.create({ order: event.data.order.number }));

// Import i aktualizacje — np. w skrypcie albo zadaniu co godzinę.
await kit.shop.client.importProducts(parts, { createCategories: true });
await kit.shop.pushPrices();
```

- **Klient.** `kit.shop.client` to `ShopClient`:
  - `info()`;
  - `listProducts({ q, category, managed, params })`, `allProducts()`, `getProduct(externalId)`;
  - `importProducts(products, { removeMissing, createCategories })`, `upsertProduct()`, `removeProduct()`;
  - `updatePrices(items)`, `job(id)`, `log()`;
  - `orders()`, `order(id)`.

  Bez klucza wyrzuca błąd 503 `SHOP_NOT_CONNECTED` z podpowiedzią, co zrobić, i wskazówką `fix: { target: 'shop' }`. Ten sam błąd daje `kit.shop.assertConnected()`, np. na początku akcji „Wyślij do sklepu”.
- **Produkty.**
  - Ceny są w groszach. `externalId` to numer w aplikacji albo u dostawcy.
  - `params` to parametry do filtrowania, np. `{ 'pc.socket': 'AM5', 'pc.tdp': 105, 'pc.ddr': ['DDR5'] }`.
  - Wariant ma `options` i własny `externalId`.
  - Ponowny import tego samego numeru zachowuje warianty, więc koszyki i zamówienia działają dalej.
  - **Zestaw** to produkt z polem `set`: `{ pricing: 'live' | 'fixed', components: [{ externalId, variantExternalId?, quantity? }] }` — np. gotowy komputer z części. Przy `live` cena w sklepie to suma aktualnych cen części, a `price` to dopłata (może być 0), więc zmiana ceny części od razu zmienia cenę zestawu. Przy `fixed` `price` to cena zestawu. Zestaw nie ma wariantów ani własnego stanu: sprzedaż zdejmuje stan części, a `stock` w odczycie mówi, ile zestawów da się złożyć. Części wysyła się przed zestawem (w jednym imporcie — wcześniej na liście). W odczycie `price` to to, co ustawiono, `currentPrice` — cena w sklepie, a `set.components` niesie części z cenami i stanami; część ma `inSets` i nie da się jej usunąć, dopóki zestaw istnieje.
  - `marketing: false` — produkt domyślnie nie trafia do postów, rolek ani harmonogramu biznesu (np. części, których nie warto reklamować pojedynczo). Właściciel może to zmienić w SMTailor (Oferta → produkt → „Pokazuj w postach i rolkach”), a jego wybór zostaje, dopóki aplikacja nie wyśle innej wartości.
  - `listed: false` — produkt domyślnie nie jest widoczny na stronach sklepu (listy, wyszukiwarka, karta produktu), np. część sprzedawana tylko w zestawie albo w konfiguratorze. Dalej może być częścią zestawu i da się go zamówić przez API. Właściciel może to zmienić w SMTailor (Sklep → produkt → „Widoczność”), a jego wybór zostaje, dopóki aplikacja nie wyśle innej wartości. Odczyt produktu zwraca `listed` (stan teraz) i `listedDefault` (ostatnia wartość z aplikacji).
- **Ceny.**
  - `priceFromCost(cost, rules, category)` liczy cenę z kosztu.
  - `pricingRules(values)` zamienia ustawienia na zasady.
  - `kit.shop.priceList()` pokazuje, co poszłoby do sklepu.
  - `pushPrices()` wysyła ceny partiami po 2000.
  - Zaokrąglenia: `none`, `zl` (do pełnych złotych w górę), `99` (…,99 zł), `9` (…9 zł), `10` (do dziesiątek).
  - Marża liczona (`basis`): `cost` — narzut na koszt (85 zł + 15% = 97,75 zł); `price` — udział w cenie sprzedaży (85 zł przy 15% → 100 zł, bo 15% ze 100 zł to marża). Ustawienia z `pricingSettings()` mają pole „Marża liczona”.
- **Powiadomienia.**
  - Trafiają na `POST /smtailor/shop/events`.
  - Zdarzenia: `order.created`, `order.paid`, `order.expired`, `order.cancelled`, `order.fulfillment`.
  - Podpis Ed25519 platformy jest wystawiony na tę ścieżkę i tę treść (`bh` = SHA-256).
  - Przepustka zdarzenia nie wpuszcza do panelu, a przepustka osoby nie jest zdarzeniem.
  - Powtórka tego samego zdarzenia nie wywołuje obsługi drugi raz (kolekcja `smtailor_shop_events`, 30 dni).
  - Błąd w obsłudze daje odpowiedź 500, więc SMTailor ponowi wysyłkę.
- **Ustawienia.**
  - `kit.onSettingsChange(grupa, (values, ctx, { before, changed }) => …)` pozwala reagować na zapis ustawień.
  - Zwrócony tekst trafia do odpowiedzi (`notice`) i do dziennika.
- `shop: false` wyłącza sklep. Do testów: `shop: { apiUrl, key }`.

## Formularze SMTailor (`kit.forms`)

Właściciel układa formularze w SMTailor (zakładka „Formularze” strony aplikacji): pola, powiadomienia, ochrona
przed spamem. Tam też czyta zgłoszenia. Aplikacja nie buduje własnego formularza kontaktowego ani skrzynki.

```js
app.set('trust proxy', 1); // za Coolify/Traefikiem — żeby limity zgłoszeń liczyły się na odwiedzającego
app.use('/api/forms', kit.forms.router());
```

- Router ma trzy trasy: `GET /:formId` (definicja), `GET /:formId/token` i `POST /:formId/submit` (JSON albo
  multipart z załącznikami). Przekazuje je do SMTailor z adresem odwiedzającego.
- Nie potrzeba żadnego klucza: wystarczą `SMTAILOR_API_URL` i `SMTAILOR_PROJECT_ID`, które wpisuje platforma.
- Na stronie formularz rysuje wygląd roli `form` z `@smtailor/site-blocks` (≥ 0.3). Element strony dostaje
  `role: 'form'`, a strona podaje adres routera: `<SiteProvider blockContext={{ formsUrl: `${API_URL}/api/forms` }}>`.
  Właściciel wybiera wygląd i formularz w edytorze strony („Zmień wygląd”).
- Gdy API jest pod innym adresem niż strona, router musi być objęty CORS aplikacji (jak reszta API strony).
- Do testów: `forms: { apiUrl, projectId }`.

## Bezpieczeństwo

- **Sesje.** Sesja to losowy token w ciasteczku `HttpOnly; SameSite=Strict` (z `Secure` za HTTPS). W bazie zapisywany jest tylko jego skrót. Wygasa po 12 godzinach (`sessionHours`).
- **Hasła.** Hasła są haszowane algorytmem scrypt. Na jeden e-mail i adres przypada 10 prób logowania na 15 minut. Zmiana hasła wylogowuje inne urządzenia.
- **CSRF.** Każde żądanie zmieniające dane musi mieć nagłówek `X-Smtailor-Admin: 1`. Panel z admin-kit wysyła go sam.
- **Przepustki SMTailor.** Podpis Ed25519, odbiorca = projekt, ważność najwyżej 5 minut, metoda i ścieżka zapytania w treści. Klucze publiczne są pobierane z `SMTAILOR_API_URL` tylko przez HTTPS (HTTP wyłącznie na localhost) i trzymane w pamięci 10 minut.
- **Dziennik.** Każda zmiana, akcja i logowanie trafia do dziennika (kolekcja `smtailor_audit`). Retencję ustawia `auditRetentionDays`.
- **Kolekcje.** app-kit tworzy w bazie aplikacji kolekcje `smtailor_admins`, `smtailor_sessions`, `smtailor_audit`, `smtailor_settings` i (gdy sklep jest połączony) `smtailor_shop_events`.

## API (kontrakt `smtailor.admin/1`)

| Metoda i adres                                    | Co robi                                     |
| ------------------------------------------------- | ------------------------------------------- |
| `GET /capabilities`                               | wersja kontraktu, nazwa aplikacji, czy działa wejście z SMTailor |
| `GET /env`                                        | opis zmiennych bez wartości (dla SMTailor i właściciela) |
| `POST /auth/login`, `POST /auth/logout`, `GET /auth/me`, `POST /auth/password` | logowanie |
| `GET /admin/_manifest`                            | opis panelu dla zalogowanej osoby           |
| `GET /admin/:zasób`                               | lista: `q`, `filter[pole]`, `filter[pole][gte]`, `parent[pole]=id`, `sort`, `page`, `pageSize`, `view=trash` |
| `POST /admin/:zasób`                              | dodanie                                     |
| `GET` / `PATCH` / `DELETE /admin/:zasób/:id`      | szczegóły, edycja, usunięcie (do kosza)     |
| `POST /admin/:zasób/:id/actions/:akcja`           | akcja na rekordzie                          |
| `POST /admin/:zasób/_actions/:akcja`              | akcja zbiorcza (`ids`) albo globalna        |
| `GET /admin/:zasób/_lookup`                       | wybór rekordu dla pola `ref`                |
| `POST /admin/:zasób/_hints`                       | podpowiedzi formularza: `{ values, id? }` → `{ hints: { pole: tekst } }` |
| `GET /admin/:zasób/:id/views/:zakładka`           | dane wykresu albo tabeli zakładki           |
| `GET /admin/:zasób/_jobs?active=1`                | zadania w tle zasobu (trwające)             |
| `GET /admin/_jobs/:id`, `POST /admin/_jobs/:id/cancel` | stan zadania, przerwanie               |
| `GET /admin/_settings`, `PATCH /admin/_settings/:grupa` | ustawienia                            |
| `GET /admin/_metrics`, `GET /admin/_audit`        | liczby, dziennik zmian                      |
| `POST /shop/events`                               | powiadomienia sklepu SMTailor (przepustka zdarzenia) |

Błędy mają postać `{ error: { code, message, fields? } }`. Komunikaty są po polsku i można je pokazać osobie.

## Licencja

MIT

## Strona (site-kit)

`smtailor({ site: true })` włącza przechowywanie treści strony zbudowanej na `@smtailor/site-kit`:

| Adres | Kto | Co |
|---|---|---|
| `GET /smtailor/site` | każdy (CORS `*`) | treść opublikowana: `{ contract, content, version, publishedAt, origin? }` |
| `GET /smtailor/site/records` | każdy (CORS `*`) | rekordy podstron z `:fragmentem` w adresie: `{ records: { idStrony: [...] } }` (0.8) |
| `GET /smtailor/admin/_site` | podgląd | szkic, wersja opublikowana, `revision`, `dirty`, `canEdit`, `canPublish` |
| `PUT /smtailor/admin/_site/draft` | edycja | zapis szkicu `{ content, revision }` (zła `revision` → 409 `SITE_CONFLICT`) |
| `POST /smtailor/admin/_site/publish` | edycja (albo `site: { publish: 'owner' }`) | szkic staje się treścią strony |
| `POST /smtailor/admin/_site/discard` | edycja | powrót szkicu do treści opublikowanej |

Treść leży w kolekcji `smtailor_site`. Publikacja i odrzucenie zmian trafiają do dziennika zmian (`_site`).
Szkic to JSON do 2 MB (strona z wersjami językowymi trzyma treść każdego języka osobno); typy pól sprawdza
site-kit przy wyświetlaniu.

`site: { onPublish: ({ version, publishedAt }) => … }` — funkcja wywoływana po każdej publikacji, np. żeby strona
rysowana na serwerze odświeżyła gotowe podstrony. Publikacja nie czeka na jej wynik; błąd trafia do logu.

### Strona w wyszukiwarkach (0.8)

Serwer strony z `@smtailor/site-kit` 0.10 sam robi mapę strony, tytuły, opisy i adresy kanoniczne. Z API potrzebuje
dwóch rzeczy:

```js
const kit = smtailor({
  site: {
    // Adres główny strony. SMTailor ustawia FRONTEND_URL i zmienia ją, gdy strona dostaje własną domenę —
    // adres tymczasowy projektu wskazuje wtedy wyszukiwarce domenę jako adres kanoniczny.
    origin: env.FRONTEND_URL,
    // Po publikacji w SMTailor strona od razu podaje nową treść.
    onPublish: () => fetch(`${env.FRONTEND_URL}/__smtailor/refresh`, { method: 'POST' }),
    // Podstrony z :fragmentem w adresie (id strony z opisu strony → lista rekordów).
    records: {
      produkt: () => kit.shop.productRecords(),                       // karty produktów sklepu SMTailor
      wpis: async () =>
        (await Post.find({ published: true }).lean()).map((post) => ({
          params: { slug: post.slug },                                // /blog/:slug
          title: post.title,
          description: post.lead,
          image: post.cover,
          updatedAt: post.updatedAt,
        })),
    },
  },
});
```

- Rekord: `{ params, title?, description?, image?, updatedAt?, product?: { price (grosze), currency?, available?, sku?, brand? } }`.
  Z listy powstają adresy w mapie strony, tytuł, opis i zdjęcie w HTML, cena i dostępność dla wyszukiwarki oraz
  status 404 dla rekordu, którego nie ma.
- Lista jest pamiętana minutę (`recordsTtlSeconds`). Funkcja, która rzuci błąd, nie psuje pozostałych — jej
  podstrony działają dalej, tylko bez listy (błąd trafia do logu).
- `kit.shop.productRecords({ param: 'slug' })` — produkty z katalogu sklepu; bez klucza sklepu pusta lista.
