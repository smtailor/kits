# SMTailor kits

Otwarte biblioteki SMTailor do budowania aplikacji z panelem administracyjnym. Aplikacja zbudowana na nich działa samodzielnie na dowolnym serwerze. W SMTailor dostaje dodatkowo zakładki zespołu, zmienne środowiskowe i wdrożenia.

| Paczka                                        | Do czego                                                                                     |
| --------------------------------------------- | -------------------------------------------------------------------------------------------- |
| [`@smtailor/app-kit`](packages/app-kit)       | backend: zmienne środowiskowe, zasoby i akcje panelu, ustawienia, liczby, konta, dziennik     |
| [`@smtailor/admin-kit`](packages/admin-kit)   | panel administracyjny rysowany z opisu udostępnianego przez app-kit                           |
| [`@smtailor/site-kit`](packages/site-kit)     | strona edytowana w SMTailor: sekcje, ekrany aplikacji, wygląd, podgląd na żywo                |
| [`@smtailor/cli`](packages/cli)               | narzędzie programisty projektu: `smtailor dev`, `check`, `rename`, `create`, `upgrade`        |

Nowy projekt zaczyna się od szablonu [smtailor/project-template](https://github.com/smtailor/project-template) — w SMTailor przyciskiem „Nowy projekt”.

## Praca w repozytorium

Wymagany Node 20.19 albo nowszy.

```bash
npm install
npm run typecheck
npm test        # testy uruchamiają MongoDB w pamięci (mongodb-memory-server)
npm run build
npm start -w examples/demo            # przykładowa aplikacja z panelem na http://localhost:5001/admin/
npm run test:e2e -w examples/demo     # test panelu w przeglądarce (Playwright)
```

Przykład w `examples/demo` używa wyłącznie wymyślonych danych.

Zmiany trafiają na `main` przez pull request z zielonym CI. Wersje paczek publikuje zespół SMTailor.

## Licencja

MIT
