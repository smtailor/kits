import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inspect } from 'node:util';
import { bool, defineEnv, describeEnv, envExample, EnvError, list, number, oneOf, secret, text, url } from '../src/env';

const specs = {
  MONGODB_URI: secret({ from: 'smtailor', label: 'Baza danych' }),
  SESSION_SECRET: secret({ from: 'smtailor', generate: true, minLength: 16 }),
  PAYMENTS_KEY: secret({ from: 'client', label: 'Klucz płatności', help: 'Panel operatora → API' }),
  PAYMENTS_MODE: oneOf(['test', 'live'] as const, { byEnvironment: { production: 'live' }, default: 'test' }),
  PUBLIC_URL: url(),
  PORT: number({ default: 5001, integer: true }),
  CORS_ORIGINS: list({ optional: true }),
  FEATURE_X: bool({ default: false }),
  SUPPORT_EMAIL: text({ optional: true }),
};

const good = {
  MONGODB_URI: 'mongodb://user:pass@db/app',
  SESSION_SECRET: 'x'.repeat(32),
  PAYMENTS_KEY: 'pk_live_123',
  PUBLIC_URL: 'https://ekomis.pl/',
  CORS_ORIGINS: 'https://a.pl, https://b.pl',
};

test('zwraca wartości z typami, domyślnymi i wartościami zależnymi od środowiska', () => {
  const env = defineEnv(specs, { source: { ...good, NODE_ENV: 'development' } });
  assert.equal(env.PORT, 5001);
  assert.equal(env.PAYMENTS_MODE, 'test');
  assert.equal(env.PUBLIC_URL, 'https://ekomis.pl');
  assert.deepEqual(env.CORS_ORIGINS, ['https://a.pl', 'https://b.pl']);
  assert.equal(env.FEATURE_X, false);
  assert.equal(env.SUPPORT_EMAIL, undefined);

  const prod = defineEnv(specs, { source: { ...good, SMTAILOR_ENV: 'production', NODE_ENV: 'development' } });
  assert.equal(prod.PAYMENTS_MODE, 'live');
});

test('wypisuje braki i błędy z nazwami, bez wartości', () => {
  assert.throws(
    () => defineEnv(specs, { source: { MONGODB_URI: 'mongodb://tajne-haslo@x', SESSION_SECRET: 'krotki', PUBLIC_URL: 'ftp://x', PORT: '12.5' } }),
    (error: unknown) => {
      assert.ok(error instanceof EnvError);
      assert.match(error.message, /Brakuje: PAYMENTS_KEY/);
      assert.match(error.message, /SESSION_SECRET: ma mieć co najmniej 16 znaków/);
      assert.match(error.message, /PUBLIC_URL: adres ma zaczynać się od http:\/\/ albo https:\/\//);
      assert.match(error.message, /PORT: ma być liczbą całkowitą/);
      assert.doesNotMatch(error.message, /tajne-haslo|krotki/);
      return true;
    },
  );
});

test('maskuje sekrety w console.log i JSON', () => {
  const env = defineEnv(specs, { source: good });
  const printed = inspect(env);
  assert.doesNotMatch(printed, /pk_live_123|user:pass/);
  assert.match(printed, /PAYMENTS_KEY: '••••'/);
  assert.doesNotMatch(JSON.stringify(env), /pk_live_123/);
  assert.equal(env.PAYMENTS_KEY, 'pk_live_123');
  assert.throws(() => {
    (env as any).PORT = 1;
  });
});

test('odrzuca przedrostek SMTAILOR_ i złe nazwy', () => {
  assert.throws(() => defineEnv({ SMTAILOR_PROJECT_ID: text() }, { source: { SMTAILOR_PROJECT_ID: 'x' } }), /zarezerwowany/);
  assert.throws(() => defineEnv({ 'zla-nazwa': text() } as any, { source: {} }), /wielkich liter/);
});

test('opis i .env.example nie zawierają wartości sekretów', () => {
  const description = describeEnv(specs);
  const payments = description.find((d) => d.name === 'PAYMENTS_KEY')!;
  assert.equal(payments.secret, true);
  assert.equal(payments.from, 'client');
  assert.equal(payments.label, 'Klucz płatności');
  assert.equal(description.find((d) => d.name === 'PORT')!.default, 5001);
  assert.equal(description.find((d) => d.name === 'SESSION_SECRET')!.generate, true);

  const fromValues = describeEnv(defineEnv(specs, { source: good }));
  assert.deepEqual(fromValues, description);

  const example = envExample(specs);
  assert.match(example, /^PAYMENTS_KEY=$/m);
  assert.match(example, /^PORT=5001$/m);
  assert.match(example, /Klucz płatności — Panel operatora → API \(sekret, wymagana, podaje klient\)/);
  assert.match(example, /dozwolone: test, live/);
});
