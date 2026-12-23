'use strict';
// `smtailor dev`: baza (w pamięci, dane w .smtailor/db), API z przeładowaniem i strona (Vite) jednym poleceniem.
const fs = require('node:fs');
const path = require('node:path');
const { findProject } = require('./project');
const { start, stop, run, waitFor, paint, npm, npx } = require('./run');

/** Plik startowy Vite ze strony projektu (bez npx: jeden proces, który da się zamknąć). */
function viteBin(webDir) {
  const pkgFile = require.resolve('vite/package.json', { paths: [webDir] });
  const { bin } = JSON.parse(fs.readFileSync(pkgFile, 'utf8'));
  return path.join(path.dirname(pkgFile), typeof bin === 'string' ? bin : bin.vite);
}

async function ensureInstalled(dir, label, log) {
  if (fs.existsSync(path.join(dir, 'node_modules'))) return;
  log(`${paint('smtailor', '›')} ${label}: instaluję zależności…`);
  const result = await run(npm, ['install', '--no-audit', '--no-fund'], { cwd: dir });
  if (result.code) throw new Error(`${label}: npm install się nie udał.`);
}

/** Baza: MONGODB_URI z otoczenia albo MongoDB w pamięci z danymi zapisywanymi w .smtailor/db. */
async function database(root, apiDir, log) {
  if (process.env.MONGODB_URI) return { uri: process.env.MONGODB_URI, fresh: false, stop: async () => {} };
  let MongoMemoryServer;
  try {
    ({ MongoMemoryServer } = require(require.resolve('mongodb-memory-server', { paths: [apiDir] })));
  } catch {
    throw new Error('Brak mongodb-memory-server w API (devDependencies). Zainstaluj go albo ustaw MONGODB_URI.');
  }
  const dbPath = path.join(root, '.smtailor', 'db');
  const fresh = !fs.existsSync(dbPath);
  fs.mkdirSync(dbPath, { recursive: true });
  log(`${paint('db', '[db]')} uruchamiam MongoDB (pierwszy raz pobiera się kilka minut)…`);
  const server = await MongoMemoryServer.create({ instance: { dbPath, storageEngine: 'wiredTiger' } });
  return { uri: server.getUri('projekt'), fresh, stop: () => server.stop({ doCleanup: false }) };
}

async function dev({ cwd = process.cwd(), apiPort = 5001, webPort = 3000, log = console.log } = {}) {
  const { root, config } = findProject(cwd);
  const apiDir = path.join(root, config.api.dir);
  const webDir = path.join(root, config.web.dir);
  await ensureInstalled(apiDir, 'API', log);
  await ensureInstalled(webDir, 'Strona', log);

  const db = await database(root, apiDir, log);
  const apiUrl = `http://localhost:${apiPort}`;
  const webUrl = `http://localhost:${webPort}`;
  const children = [];
  let closing = false;
  const stopAll = async (code = 0) => {
    if (closing) return;
    closing = true;
    for (const child of children) stop(child);
    await db.stop().catch(() => {});
    process.exit(code);
  };
  process.on('SIGINT', () => stopAll(0));
  process.on('SIGTERM', () => stopAll(0));

  const apiEnv = { ...process.env, NODE_ENV: 'development', MONGODB_URI: db.uri, PORT: String(apiPort), FRONTEND_URL: webUrl };
  const api = start('api', process.execPath, ['--watch', 'server.js'], { cwd: apiDir, env: apiEnv });
  children.push(api);
  api.on('exit', (code) => !closing && log(`${paint('api', '[api]')} zatrzymane (kod ${code}). Popraw błąd — po zapisie pliku wystartuje znowu.`));

  const web = start('web', process.execPath, [viteBin(webDir), '--port', String(webPort), '--strictPort'], { cwd: webDir, env: { ...process.env, VITE_API_URL: apiUrl } });
  children.push(web);
  web.on('exit', (code) => !closing && stopAll(code || 1));

  const health = `${apiUrl}${config.api.health || '/api/health'}`;
  if (await waitFor(health, 90000)) {
    if (db.fresh) {
      // Pierwsze uruchomienie: konto właściciela panelu (hasło tymczasowe pokazuje się tylko raz).
      const result = await run(npx, ['--no-install', 'smtailor-admin', 'create', '--email', 'dev@example.com', '--name', 'Programista', '--level', 'owner'], {
        cwd: apiDir,
        env: apiEnv,
        quiet: true,
      });
      if (!result.code) log(`${paint('smtailor', '›')} Konto panelu: ${result.output.trim().split('\n').join(' ')}`);
    }
    log(`\n${paint('smtailor', 'Gotowe:')}\n  strona  ${webUrl}\n  panel   ${apiUrl}/admin\n  API     ${apiUrl}\nCtrl+C kończy. Dane bazy zostają w .smtailor/db.\n`);
  } else {
    log(`${paint('api', '[api]')} nie odpowiada pod ${health} — sprawdź komunikaty powyżej.`);
  }
  return new Promise(() => {});
}

module.exports = { dev };
