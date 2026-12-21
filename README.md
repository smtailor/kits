# SMTailor kits

Otwarte biblioteki SMTailor do budowania aplikacji z panelem administracyjnym. Aplikacja zbudowana na nich działa samodzielnie na dowolnym serwerze. W SMTailor dostaje dodatkowo zakładki zespołu, zmienne środowiskowe i wdrożenia.

| Paczka                                        | Do czego                                                                                     |
| --------------------------------------------- | -------------------------------------------------------------------------------------------- |
| [`@smtailor/app-kit`](packages/app-kit)       | backend: zmienne środowiskowe, zasoby i akcje panelu, ustawienia, liczby, konta, dziennik     |
| `@smtailor/admin-kit` (w przygotowaniu)       | panel administracyjny rysowany z opisu udostępnianego przez app-kit                           |

## Praca w repozytorium

Wymagany Node 20.19 albo nowszy.

```bash
npm install
npm run typecheck
npm test        # testy uruchamiają MongoDB w pamięci (mongodb-memory-server)
npm run build
```

Zmiany trafiają na `main` przez pull request z zielonym CI. Wersje paczek publikuje zespół SMTailor.

## Licencja

MIT
