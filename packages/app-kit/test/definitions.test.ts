import { test } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { smtailor } from '../src';
import { DefinitionError } from '../src/errors';
import { models } from './helpers';

const { User, Vehicle } = models();

function kitWith(define: (kit: ReturnType<typeof smtailor>) => void, warnings: string[] = []) {
  const kit = smtailor({ mongoose, accounts: false, logger: { info() {}, warn: (m: string) => warnings.push(m), error() {} } });
  define(kit);
  return kit;
}

test('poprawny opis przechodzi, ścieżki z podschematu są rozpoznane', () => {
  const warnings: string[] = [];
  const kit = kitWith((kit) => {
    kit.defineResource('users', { model: User, fields: { nazwa: { type: 'text' }, mail: { type: 'email' } } });
    kit.defineResource('vehicles', {
      model: Vehicle,
      softDelete: 'deletedAt',
      fields: {
        marka: { type: 'text' },
        rocznik: { type: 'text', pattern: /^\d{4}$/ },
        'masy.opony': { type: 'number', min: 0 },
        idusera: { type: 'ref', resource: 'users' },
      },
    });
  }, warnings);
  assert.deepEqual(kit.check().errors, []);
  assert.deepEqual(warnings, []);
  assert.doesNotThrow(() => kit.router());
});

test('błędy w opisie zatrzymują start z podpowiedzią', () => {
  const kit = kitWith((kit) => {
    kit.defineResource('vehicles', {
      model: Vehicle,
      softDelete: 'marka',
      fields: {
        marka: { type: 'text' },
        numerVin: { type: 'text' },
        vin2: { type: 'text' },
        idusera: { type: 'ref', resource: 'uzytkownicy' },
        dziwne: { type: 'kolor' as any },
      },
      list: { columns: ['marka', 'numerVim'], sort: '-dataWprowadzenia' },
      search: ['marka', 'idusera'],
      filters: { rocznk: true },
      actions: { zla: {} as any },
      hints: 'cena' as any,
    });
    kit.defineResource('users', { model: User, fields: { password: { type: 'text' } } });
  });
  const { errors } = kit.check();
  const text = errors.join('\n');
  assert.match(text, /vehicles\.list\.columns: pole „numerVim” nie ma opisu w fields \(chodziło o „numerVin”\?\)/);
  assert.match(text, /vehicles\.list\.sort: pole „dataWprowadzenia” nie ma opisu w fields/);
  assert.match(text, /vehicles\.search: pole „idusera” \(ref\) nie jest tekstowe/);
  assert.match(text, /vehicles\.filters\.rocznk: pole „rocznk” nie ma opisu w fields/);
  assert.match(text, /vehicles\.fields\.dziwne: nieznany typ „kolor”/);
  assert.match(text, /vehicles\.actions\.zla: akcja wymaga funkcji `run`/);
  assert.match(text, /vehicles\.hints: podaj funkcję/);
  assert.match(text, /vehicles\.vin2: w modelu TVehicle nie ma pola „vin2”/);
  assert.match(text, /vehicles\.idusera: wskazuje na zasób „uzytkownicy”, którego nie ma/);
  assert.match(text, /vehicles\.softDelete: pole „marka” ma być datą \(Date\), a jest String/);
  assert.match(text, /users\.password: pole jest w modelu ukryte \(select: false\)/);
  assert.throws(() => kit.router(), DefinitionError);
});

test('niezgodny typ pola i luźny podschemat dają ostrzeżenia, nie błędy', () => {
  const warnings: string[] = [];
  const kit = kitWith((kit) => {
    kit.defineResource('vehicles', {
      model: Vehicle,
      fields: { rocznik: { type: 'number' }, 'masy.oleje': { type: 'number' } },
    });
  }, warnings);
  assert.deepEqual(kit.check().errors, []);
  assert.ok(warnings.some((w) => /vehicles\.rocznik: w modelu jest String, a w opisie type: 'number'/.test(w)));
  assert.ok(warnings.some((w) => /vehicles\.masy\.oleje: ścieżki nie ma w schemacie modelu \(schemat jest luźny/.test(w)));
});

test('nie można dodawać definicji po zbudowaniu routera ani używać zarezerwowanych nazw', () => {
  const kit = kitWith((kit) => kit.defineResource('users', { model: User, fields: { nazwa: { type: 'text' } } }));
  kit.router();
  assert.throws(() => kit.defineResource('other', { model: User, fields: { nazwa: { type: 'text' } } }), /przed wywołaniem kit.router/);

  const reserved = kitWith((kit) => kit.defineResource('smtailor-x', { model: User, fields: { nazwa: { type: 'text' } } }));
  assert.match(reserved.check().errors.join('\n'), /przedrostek smtailor- jest zarezerwowany/);
});
