'use strict';
// Narzędzie smtailor na małym projekcie w katalogu tymczasowym (bez sieci i bez instalacji pakietów).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');
const { findProject, nameProblem, replaceName, renameProject, readConfig, steps, create } = require('../src');

const BIN = path.join(__dirname, '..', 'bin', 'smtailor.js');

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'smtailor-cli-'));
  const write = (rel, text) => {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), text);
  };
  write(
    'smtailor.json',
    JSON.stringify({ contract: 'smtailor.project/1', placeholder: 'Nowy projekt', nameFiles: ['api/src/config.js', 'web/index.html', 'brak.js'] }),
  );
  write('api/src/config.js', "module.exports = { APP_NAME: 'Nowy projekt' };\n");
  write('api/package.json', JSON.stringify({ scripts: { check: 'x', test: 'x', 'env:example': 'x' } }));
  write('web/index.html', '<title>Nowy projekt</title>\n');
  write('web/package.json', JSON.stringify({ scripts: { test: 'x', build: 'x' } }));
  return root;
}

test('projekt: smtailor.json szuka się w górę katalogów, domyślne katalogi i porty', () => {
  const root = fixture();
  const { root: found, config } = findProject(path.join(root, 'api', 'src'));
  assert.equal(found, root);
  assert.equal(config.api.dir, 'api');
  assert.equal(config.api.port, 5001);
  assert.equal(config.web.dir, 'web');
  assert.throws(() => findProject(os.tmpdir()), /smtailor\.json/);
});

test('projekt: zły kontrakt i katalog poza projektem są odrzucane', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'smtailor-cli-'));
  const file = path.join(dir, 'smtailor.json');
  fs.writeFileSync(file, JSON.stringify({ contract: 'inny/1' }));
  assert.throws(() => readConfig(file), /smtailor\.project\/1/);
  fs.writeFileSync(file, JSON.stringify({ contract: 'smtailor.project/1', api: { dir: '../poza' } }));
  assert.throws(() => readConfig(file), /api\.dir/);
});

test('nazwa: zasady i zabezpieczenie w JS, HTML i JSON', () => {
  assert.equal(nameProblem(''), 'Podaj nazwę projektu.');
  assert.match(nameProblem('a'.repeat(61)), /60/);
  assert.match(nameProblem('Zła <nazwa>'), /znaków/);
  assert.match(nameProblem('Linia\ndruga'), /sterujących/);
  assert.equal(nameProblem('Sklep „Pod Lipą” & syn'), '');
  assert.equal(replaceName("x = 'Nowy projekt';", 'a.js', 'Nowy projekt', "Bar u Ani's"), "x = 'Bar u Ani\\'s';");
  assert.equal(replaceName('<title>Nowy projekt</title>', 'index.html', 'Nowy projekt', 'A & B "C"'), '<title>A &amp; B &quot;C&quot;</title>');
  assert.equal(replaceName('{"n":"Nowy projekt"}', 'x.json', 'Nowy projekt', 'Cytat "x"'), '{"n":"Cytat \\"x\\""}');
});

test('rename: nazwa w plikach z nameFiles, nowy znacznik w smtailor.json, drugi raz też działa', () => {
  const root = fixture();
  const { config } = findProject(root);
  assert.deepEqual(renameProject(root, config, 'Pracownia Ani'), ['api/src/config.js', 'web/index.html']);
  assert.match(fs.readFileSync(path.join(root, 'api/src/config.js'), 'utf8'), /APP_NAME: 'Pracownia Ani'/);
  assert.match(fs.readFileSync(path.join(root, 'web/index.html'), 'utf8'), /<title>Pracownia Ani<\/title>/);
  const again = findProject(root).config;
  assert.equal(again.placeholder, 'Pracownia Ani');
  assert.deepEqual(renameProject(root, again, 'Pracownia Ani i Spółka'), ['api/src/config.js', 'web/index.html']);
  assert.throws(() => renameProject(root, findProject(root).config, ''), /Podaj nazwę/);
});

test('check: kroki jak w CI, instalacja tylko bez node_modules', () => {
  const root = fixture();
  const { config } = findProject(root);
  assert.deepEqual(
    steps(root, config).map((s) => s.label),
    ['API: instalacja', 'API: składnia i opis panelu', 'API: testy', 'API: .env.example zgodny z src/env.js', 'Strona: instalacja', 'Strona: testy', 'Strona: budowa'],
  );
  fs.mkdirSync(path.join(root, 'api', 'node_modules'));
  assert.ok(!steps(root, config).some((s) => s.label === 'API: instalacja'));
  // Strona ze strażnikiem SEO (skrypt `seo`): sprawdzenie po budowie.
  fs.writeFileSync(path.join(root, 'web', 'package.json'), JSON.stringify({ scripts: { test: 'x', build: 'x', seo: 'x' } }));
  assert.deepEqual(steps(root, config).map((s) => s.label).slice(-2), ['Strona: budowa', 'Strona: strażnik SEO']);
});

test('create: z lokalnego szablonu, bez node_modules, z nazwą i nowym repozytorium git', async () => {
  const template = fixture();
  fs.mkdirSync(path.join(template, 'api', 'node_modules', 'x'), { recursive: true });
  const target = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'smtailor-new-')), 'projekt');
  const logs = [];
  await create({ dir: target, name: 'Gabinet Testowy', template, log: (l) => logs.push(l) });
  assert.ok(!fs.existsSync(path.join(target, 'api', 'node_modules')));
  assert.match(fs.readFileSync(path.join(target, 'api/src/config.js'), 'utf8'), /Gabinet Testowy/);
  assert.ok(fs.existsSync(path.join(target, '.git')));
  assert.match(logs.join('\n'), /Gabinet Testowy/);
  await assert.rejects(create({ dir: target, name: 'Drugi', template }), /nie jest pusty/);
  await assert.rejects(create({ dir: path.join(target, 'x'), name: '', template }), /Podaj nazwę/);
});

test('bin: pomoc, nieznane polecenie, rename w katalogu projektu', () => {
  assert.match(execFileSync(process.execPath, [BIN, '--help'], { encoding: 'utf8' }), /smtailor dev/);
  const unknown = spawnSync(process.execPath, [BIN, 'lataj'], { encoding: 'utf8' });
  assert.equal(unknown.status, 1);
  assert.match(unknown.stderr, /Nieznane polecenie/);
  const root = fixture();
  const out = execFileSync(process.execPath, [BIN, 'rename', 'Studio Testowe'], { cwd: path.join(root, 'web'), encoding: 'utf8' });
  assert.match(out, /api\/src\/config\.js/);
  const bad = spawnSync(process.execPath, [BIN, 'rename', 'a<b'], { cwd: root, encoding: 'utf8' });
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /znaków/);
});
