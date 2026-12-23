# @smtailor/cli

Narzędzie programisty projektów SMTailor (repozytoria z szablonu [smtailor/project-template]: `api/` z panelem i `web/` ze stroną).

```bash
npm run dev      # = smtailor dev
npm run check    # = smtailor check
```

| Polecenie | Co robi |
| --- | --- |
| `smtailor dev` | MongoDB lokalnie (dane w `.smtailor/db`), API z przeładowaniem po zapisie pliku, strona (Vite). Przy pierwszym uruchomieniu zakłada konto panelu `dev@example.com` i raz pokazuje hasło tymczasowe. Z ustawionym `MONGODB_URI` używa tej bazy. |
| `smtailor check` | To samo, co CI projektu (bez obrazów Docker): opis panelu, testy API, zgodność `.env.example` z `src/env.js`, testy i budowa strony. |
| `smtailor rename "Nazwa"` | Nazwa projektu w kodzie: pliki z `nameFiles` w `smtailor.json`. |
| `smtailor create <katalog> --name "Nazwa"` | Nowy projekt z szablonu, bez SMTailor (zwykle projekt zakłada się w SMTailor przyciskiem „Nowy projekt”). |
| `smtailor upgrade --from <katalog kits>` | Nowe wersje bibliotek SMTailor w `vendor/` (pakuje je z repozytorium kits i podmienia wpisy w `package.json`). |

## smtailor.json

Opis projektu w katalogu głównym repozytorium (kontrakt `smtailor.project/1`). Czyta go to narzędzie i SMTailor przy zakładaniu projektu.

```json
{
  "contract": "smtailor.project/1",
  "placeholder": "Nowy projekt",
  "nameFiles": ["api/src/config.js", "web/src/config.js", "web/index.html"],
  "api": { "dir": "api", "port": 5001, "health": "/api/health" },
  "web": { "dir": "web", "port": 80 }
}
```

- `placeholder` — obecna nazwa w plikach z `nameFiles`; `rename` (i SMTailor przy zakładaniu) zamienia ją na nową,
  w `.js` jak napis JavaScript, w `.html` jak tekst HTML.
- `api`, `web` — katalogi (osobne obrazy Docker), port i adres sprawdzania stanu API.

[smtailor/project-template]: https://github.com/smtailor/project-template
