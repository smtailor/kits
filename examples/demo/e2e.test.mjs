// Test całości w przeglądarce: app-kit + admin-kit na przykładowej aplikacji.
// Uruchomienie: npm run build && npm run test:e2e -w examples/demo
// Zrzuty ekranu: SHOTS=/ścieżka/katalogu npm run test:e2e -w examples/demo
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');
const { chromium } = require('playwright');
const { createApp } = require('./app.js');
const { seed } = require('./seed.js');

let memory;
let server;
let browser;
let base;
let ownerTemp;

const shot = async (page, name) => {
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}.png`, fullPage: true });
};

async function newPage(viewport = { width: 1280, height: 860 }) {
  const context = await browser.newContext({ viewport, deviceScaleFactor: 1, locale: 'pl-PL', permissions: ['clipboard-read', 'clipboard-write'] });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(String(error)));
  page.errors = errors;
  return page;
}

async function login(page, email, password, { newPassword } = {}) {
  await page.goto(`${base}/admin/`);
  await page.getByLabel('E-mail').fill(email);
  await page.getByLabel('Hasło', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Zaloguj się' }).click();
  if (newPassword) {
    await page.getByRole('heading', { name: 'Ustaw własne hasło' }).waitFor();
    await page.getByLabel('Hasło tymczasowe').fill(password);
    await page.getByLabel('Nowe hasło', { exact: true }).fill(newPassword);
    await page.getByLabel('Powtórz nowe hasło').fill(newPassword);
    await page.getByRole('button', { name: 'Zmień hasło' }).click();
  }
  await page.getByRole('heading', { name: /^(Dzień dobry|Dobry wieczór)/ }).waitFor();
}

const toast = (page, text) => page.locator('.toast', { hasText: text }).waitFor();
const sidebar = (page) => page.getByRole('navigation', { name: 'Zakładki' });
const nav = (page, name) => sidebar(page).getByRole('link', { name, exact: true }).click();

before(async () => {
  memory = await MongoMemoryServer.create();
  await mongoose.connect(memory.getUri('e2e'));
  const { app, kit } = createApp();
  await seed();
  ownerTemp = (await kit.createAdmin({ email: 'owner@example.com', name: 'Właściciel Demo', level: 'owner' })).password;
  server = await new Promise((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  base = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch();
});

after(async () => {
  await browser?.close();
  await new Promise((resolve) => server?.close(resolve));
  await mongoose.disconnect();
  await memory?.stop();
});

test('panel: logowanie, liczby, akcje, edycja, kosz, ustawienia, konta', { timeout: 120_000 }, async () => {
  const page = await newPage();

  // Pierwsze logowanie wymusza własne hasło.
  await login(page, 'owner@example.com', ownerTemp, { newPassword: 'haslo-wlasciciela-demo' });
  const pending = page.locator('a.metric', { hasText: 'Zgłoszenia do decyzji' });
  await assert.doesNotReject(pending.getByText('4').waitFor());
  await shot(page, '01-start');

  // Kafelek prowadzi do listy z filtrem; akcja zbiorcza na dwóch zgłoszeniach.
  await pending.click();
  await page.getByRole('heading', { name: 'Zgłoszenia serwisowe' }).waitFor();
  const rows = page.locator('tbody tr');
  await rows.first().waitFor();
  assert.equal(await rows.count(), 4);
  await rows.nth(0).getByRole('checkbox').check();
  await rows.nth(1).getByRole('checkbox').check();
  await page.locator('.bulk-bar').getByRole('button', { name: 'Przyjmij' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Przyjmij (2)' }).click();
  await toast(page, 'Wykonano dla 2 z 2.');
  await page.waitForFunction(() => document.querySelectorAll('tbody tr').length === 2);

  // Akcja z potwierdzeniem na jednym rekordzie.
  await rows.first().locator('.title-cell a').click();
  await page.getByRole('button', { name: 'Odrzuć' }).click();
  await page.getByRole('dialog').getByText('Firma dostanie informację o odrzuceniu').waitFor();
  await page.getByRole('dialog').getByRole('button', { name: 'Odrzuć' }).click();
  await toast(page, 'Zgłoszenie odrzucone.');
  await page.locator('dd', { hasText: 'Odrzucone' }).waitFor();
  assert.equal(await page.getByRole('button', { name: 'Odrzuć' }).count(), 0, 'akcja znika po wykonaniu');

  // Wyszukiwanie, edycja z błędem walidacji, historia zmian.
  await nav(page, 'Firmy');
  await page.getByRole('searchbox').fill('omega');
  await page.waitForFunction(() => document.querySelectorAll('tbody tr').length === 1);
  await page.locator('tbody tr .title-cell a').click();
  await page.getByRole('heading', { name: /Transport Omega/ }).waitFor();
  await shot(page, '02-firma');
  await page.getByRole('button', { name: 'Edytuj' }).click();
  await page.getByLabel('Telefon').fill('abc');
  await page.getByRole('button', { name: 'Zapisz zmiany' }).click();
  await page.locator('.field-message', { hasText: 'Wpisz numer telefonu' }).waitFor();
  await shot(page, '03-blad-walidacji');
  await page.getByLabel('Telefon').fill('+48 600 999 111');
  await page.getByLabel('Miasto').fill('Wrocław');
  await page.getByRole('button', { name: 'Zapisz zmiany' }).click();
  await toast(page, 'Zapisano zmiany.');
  await page.locator('dd', { hasText: 'Wrocław' }).waitFor();
  await page.getByRole('tab', { name: 'Historia zmian' }).click();
  await page.locator('.audit-item', { hasText: 'Edycja' }).locator('td.after', { hasText: 'Wrocław' }).waitFor();

  // Akcja z formularzem: przedłużenie konta.
  await page.getByRole('tab', { name: 'Dane' }).click();
  await page.getByRole('button', { name: 'Odblokuj' }).click();
  await toast(page, 'Firma odblokowana.');
  await page.getByRole('button', { name: 'Przedłuż konto' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Przedłuż konto' }).click();
  await page.getByRole('dialog').locator('.field-message', { hasText: 'To pole jest wymagane.' }).waitFor();
  await page.getByLabel('O ile dni').fill('30');
  await page.getByRole('dialog').getByRole('button', { name: 'Przedłuż konto' }).click();
  await toast(page, 'Konto ważne do');

  // Dodawanie: brak wymaganego pola, potem zapis i przejście do rekordu.
  await nav(page, 'Firmy');
  await page.getByRole('button', { name: 'Dodaj' }).click();
  await page.getByLabel('Nazwa').fill('Nowa Firma Testowa');
  await page.getByRole('button', { name: 'Zapisz' }).click();
  await page.locator('.field-message', { hasText: 'To pole jest wymagane.' }).waitFor();
  await page.getByLabel('E-mail').fill('nowa.firma@example.com');
  await page.getByRole('button', { name: 'Zapisz' }).click();
  await page.getByRole('heading', { name: 'Nowa Firma Testowa' }).waitFor();
  await toast(page, 'Dodano: Nowa Firma Testowa');

  // Pojazd z polem wskazującym na firmę (wyszukiwanie w liście).
  await nav(page, 'Pojazdy');
  await page.getByRole('button', { name: 'Dodaj' }).click();
  await page.getByLabel('Marka').fill('Iveco');
  await page.getByLabel('Rocznik').fill('2021');
  await page.getByRole('combobox', { name: 'Właściciel' }).fill('Nowa Firma');
  await page.getByRole('option', { name: 'Nowa Firma Testowa' }).click();
  await page.getByLabel('Opony').fill('12,5');
  await shot(page, '04-nowy-pojazd');
  await page.getByRole('button', { name: 'Zapisz' }).click();
  await page.getByRole('heading', { name: 'Iveco (2021)' }).waitFor();
  await page.getByRole('link', { name: 'Nowa Firma Testowa' }).waitFor();
  await page.locator('dd', { hasText: '12,5 kg' }).waitFor();

  // Kosz i przywracanie.
  await page.getByRole('button', { name: 'Przenieś do kosza' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Przenieś do kosza' }).click();
  await toast(page, 'Przeniesiono do kosza.');
  await page.getByRole('tab', { name: 'Kosz' }).click();
  await page.locator('tbody tr', { hasText: 'Iveco' }).locator('.title-cell a').click();
  await page.getByText('w koszu').first().waitFor();
  await page.getByRole('button', { name: 'Przywróć z kosza' }).click();
  await toast(page, 'Przywrócono z kosza.');
  assert.equal(await page.getByText('w koszu').count(), 0);

  // Filtr nazwany i filtr zakresu.
  await nav(page, 'Pojazdy');
  await page.getByRole('button', { name: /Filtry/ }).click();
  await page.getByLabel('Bez VIN').check();
  await page.waitForFunction(() => document.querySelector('.pagination .muted')?.textContent?.includes('z 9'));
  await page.getByLabel('Bez VIN').uncheck();
  await page.getByLabel('Opony od').fill('50');
  await page.getByLabel('Opony od').press('Enter');
  await page.waitForURL(/filter%5Bmass\.tyres%5D%5Bgte%5D=50|filter\[mass\.tyres\]\[gte\]=50/);
  await shot(page, '05-filtry');

  // Ustawienia.
  await nav(page, 'Ustawienia');
  await page.getByLabel('Telefon').fill('+48 12 345 67 89');
  await page.getByRole('button', { name: 'Zapisz' }).click();
  await toast(page, 'Zapisano: Dane operatora.');
  const publicSettings = await (await fetch(`${base}/smtailor/public/settings`)).json();
  assert.equal(publicSettings.company.phone, '+48 12 345 67 89');

  // Konto z poziomem „podgląd”: hasło pokazane raz, potem ograniczony panel.
  await nav(page, 'Konta panelu');
  await page.getByRole('button', { name: 'Dodaj konto' }).click();
  await page.getByLabel('Imię i nazwisko').fill('Osoba Podgląd');
  await page.getByRole('dialog').getByLabel('E-mail').fill('podglad@example.com');
  await page.getByLabel('Uprawnienia').selectOption('view');
  await page.getByRole('dialog').getByRole('button', { name: 'Dodaj konto' }).click();
  const secret = await page.getByTestId('secret-value').textContent();
  assert.match(secret, /^[A-Za-z0-9]{4}(-[A-Za-z0-9]{4}){3}$/);
  await shot(page, '06-haslo-tymczasowe');
  await page.getByRole('button', { name: 'Zapisałem, zamknij' }).click();
  await page.getByRole('button', { name: 'Wyloguj' }).click();
  await page.getByRole('button', { name: 'Zaloguj się' }).waitFor();

  await login(page, 'podglad@example.com', secret, { newPassword: 'haslo-osoby-podglad' });
  assert.equal(await sidebar(page).getByRole('link', { name: 'Dziennik zmian' }).count(), 0);
  assert.equal(await sidebar(page).getByRole('link', { name: 'Konta panelu' }).count(), 0);
  await nav(page, 'Firmy');
  await page.locator('tbody tr').first().waitFor();
  assert.equal(await page.getByRole('button', { name: 'Dodaj' }).count(), 0);
  await page.locator('tbody tr .title-cell a').first().click();
  await page.getByRole('tab', { name: 'Dane' }).waitFor();
  assert.equal(await page.getByRole('button', { name: 'Edytuj' }).count(), 0);

  assert.deepEqual(page.errors, []);
});

test('panel na telefonie: menu wysuwane', { timeout: 60_000 }, async () => {
  const page = await newPage({ width: 390, height: 800 });
  await login(page, 'owner@example.com', 'haslo-wlasciciela-demo');
  await page.getByRole('button', { name: 'Menu' }).click();
  await nav(page, 'Pojazdy');
  await page.locator('tbody tr').first().waitFor();
  assert.equal(await page.locator('.shell.menu-open').count(), 0, 'menu zamyka się po wyborze');
  await page.waitForTimeout(300);
  await shot(page, '07-telefon');
  await page.getByRole('button', { name: 'Menu' }).click();
  await page.waitForTimeout(300);
  await shot(page, '08-telefon-menu');
  assert.deepEqual(page.errors, []);
});
