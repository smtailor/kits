#!/usr/bin/env node
'use strict';

/*
 * Konta panelu z wiersza poleceń (np. pierwsze konto po wdrożeniu, w terminalu Coolify):
 *
 *   npx smtailor-admin create --email jan@firma.pl --name "Jan Kowalski" --level owner
 *   npx smtailor-admin reset-password --email jan@firma.pl
 *   npx smtailor-admin list
 *
 * Adres bazy: --uri albo zmienna MONGODB_URI / DATABASE_URL / MONGO_URI.
 */

const { parseArgs } = require('node:util');

const HELP = `Użycie:
  smtailor-admin create --email <e-mail> --name "<imię i nazwisko>" [--level owner|edit|view]
  smtailor-admin reset-password --email <e-mail>
  smtailor-admin list

Opcje:
  --uri <adres>   adres MongoDB (domyślnie z MONGODB_URI, DATABASE_URL albo MONGO_URI)`;

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      email: { type: 'string' },
      name: { type: 'string' },
      level: { type: 'string', default: 'owner' },
      uri: { type: 'string' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  const command = positionals[0];
  if (values.help || !command) {
    console.log(HELP);
    process.exit(command ? 0 : 1);
  }

  const uri = values.uri || process.env.MONGODB_URI || process.env.DATABASE_URL || process.env.MONGO_URI;
  if (!uri) {
    console.error('Brak adresu bazy: podaj --uri albo ustaw MONGODB_URI.');
    process.exit(1);
  }

  const mongoose = require('mongoose');
  const { smtailor } = require('../dist/index.js');
  await mongoose.connect(uri);
  const kit = smtailor({ mongoose });

  try {
    if (command === 'create') {
      if (!values.email || !values.name) throw new Error('Podaj --email i --name.');
      const { admin, password } = await kit.createAdmin({ email: values.email, name: values.name, level: values.level });
      console.log(`Dodano konto ${admin.email} (${admin.level}).`);
      console.log(`Hasło tymczasowe: ${password}`);
      console.log('Przekaż je osobie. Przy pierwszym logowaniu ustawi własne hasło.');
    } else if (command === 'reset-password') {
      if (!values.email) throw new Error('Podaj --email.');
      const password = await kit.resetAdminPassword(values.email);
      console.log(`Nowe hasło tymczasowe dla ${values.email}: ${password}`);
    } else if (command === 'list') {
      const admins = await kit.listAdmins();
      if (!admins.length) console.log('Brak kont.');
      for (const a of admins) console.log(`${a.email}\t${a.name}\t${a.level}${a.disabled ? '\t(wyłączone)' : ''}`);
    } else {
      throw new Error(`Nieznane polecenie „${command}”.\n\n${HELP}`);
    }
  } finally {
    await mongoose.disconnect();
  }
}

main().catch((error) => {
  console.error(error && error.message ? error.message : error);
  process.exit(1);
});
