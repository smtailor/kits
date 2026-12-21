# @smtailor/admin-kit

Gotowy panel administracyjny dla aplikacji z [`@smtailor/app-kit`](../app-kit). Panel nie wymaga żadnego kodu po stronie przeglądarki. Rysuje się sam z opisu zasobów, akcji, ustawień i liczb, który udostępnia app-kit.

- logowanie, wymuszona zmiana hasła tymczasowego, zmiana własnego hasła;
- strona startowa z kafelkami liczb i ostatnimi zmianami;
- listy z wyszukiwaniem, filtrami, sortowaniem, stronami i koszem;
- szczegóły rekordu, edycja z komunikatami przy polach, historia zmian rekordu;
- akcje na rekordzie, zbiorcze i globalne, z formularzem i potwierdzeniem; wartości jednorazowe (np. hasła tymczasowe) pokazane raz z przyciskiem „Kopiuj”;
- ustawienia, dziennik zmian, konta panelu;
- tryb jasny i ciemny, układ na telefon, obsługa klawiatury i czytników ekranu.

## Użycie

```bash
npm install @smtailor/app-kit @smtailor/admin-kit
```

```js
const { serveAdmin } = require('@smtailor/admin-kit');
const kit = require('./admin'); // opis panelu z app-kit

app.set('trust proxy', 1);
app.use('/smtailor', kit.router());
app.use('/admin', serveAdmin({ api: '/smtailor' }));
```

Panel jest pod `/admin`, a jego API pod `/smtailor`, na tej samej domenie co aplikacja. Logowanie działa na ciasteczku `HttpOnly; SameSite=Strict`, więc nie trzeba ustawiać CORS.

Opcje `serveAdmin`:

| Opcja            | Domyślnie        | Opis                                                          |
| ---------------- | ---------------- | ------------------------------------------------------------- |
| `api`            | `/smtailor`      | adres API z app-kit                                           |
| `title`          | `Panel`          | tytuł karty przed zalogowaniem                                |
| `base`           | miejsce montowania | ścieżka panelu widziana przez przeglądarkę (np. za proxy)   |
| `frameAncestors` | tylko ta domena  | strony, które mogą osadzić panel w ramce                      |

`serveAdmin` działa z Express, Connect i czystym `http`. Ustawia własną politykę CSP dla strony panelu (bez skryptów inline). Pliki z `assets/` mają w nazwie skrót, więc przeglądarka trzyma je w pamięci na stałe.

## Rozwój panelu

```bash
npm run dev -w packages/admin-kit     # Vite na :5173, API przykładu na :5001
npm start -w examples/demo            # przykładowa aplikacja z danymi testowymi
npm run test:e2e -w examples/demo     # test całości w przeglądarce (Playwright)
```

## Licencja

MIT
