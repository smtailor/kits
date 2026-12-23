#!/usr/bin/env node
'use strict';
const { parseArgs } = require('node:util');
const { ProjectError, findProject, renameProject } = require('../src/project');

const HELP = `smtailor — narzędzie projektów SMTailor

Użycie:
  smtailor dev [--api-port 5001] [--web-port 3000]   baza, API (z przeładowaniem) i strona lokalnie
  smtailor check                                      to samo, co CI: testy, opis panelu, .env.example, budowa strony
  smtailor rename "Nowa nazwa"                        nazwa projektu w kodzie (pliki z smtailor.json → nameFiles)
  smtailor create <katalog> --name "Nazwa"            nowy projekt z szablonu (bez SMTailor)
  smtailor upgrade --from <katalog kits>              nowe wersje bibliotek SMTailor w vendor/

Projekt zakłada się zwykle w SMTailor („Nowy projekt”): repozytorium, staging i kopie bazy powstają same.`;

async function main(argv = process.argv.slice(2)) {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      name: { type: 'string' },
      from: { type: 'string' },
      template: { type: 'string' },
      'api-port': { type: 'string' },
      'web-port': { type: 'string' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  const [command, arg] = positionals;
  if (values.help || !command) {
    console.log(HELP);
    return command || values.help ? 0 : 1;
  }
  if (command === 'dev') {
    const port = (value, fallback) => (value ? Number(value) : fallback);
    await require('../src/dev').dev({ apiPort: port(values['api-port'], 5001), webPort: port(values['web-port'], 3000) });
    return 0;
  }
  if (command === 'check') return require('../src/check').check();
  if (command === 'rename') {
    const { root, config } = findProject();
    const changed = renameProject(root, config, arg ?? values.name);
    console.log(changed.length ? `Zmieniono: ${changed.join(', ')}.` : 'Żaden plik nie zawierał poprzedniej nazwy.');
    return 0;
  }
  if (command === 'create') {
    await require('../src/create').create({ dir: arg, name: values.name, ...(values.template ? { template: values.template } : {}) });
    return 0;
  }
  if (command === 'upgrade') {
    await require('../src/upgrade').upgrade({ from: values.from });
    return 0;
  }
  console.error(`Nieznane polecenie „${command}”.\n\n${HELP}`);
  return 1;
}

main().then(
  (code) => {
    if (code) process.exitCode = code;
  },
  (error) => {
    console.error(error instanceof ProjectError || error?.code === 'ERR_PARSE_ARGS_UNKNOWN_OPTION' ? error.message : error);
    process.exitCode = 1;
  },
);
