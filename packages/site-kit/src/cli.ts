#!/usr/bin/env node
// Polecenie `smtailor-site` (0.10): serwer zbudowanej strony i strażnik SEO.
//
//   smtailor-site                 uruchamia stronę (zmienne: PORT, API_URL, SITE_URL)
//   smtailor-site check           uruchamia stronę na chwilę i sprawdza ją jak robot wyszukiwarki (do CI)
//   smtailor-site check --base https://adres    sprawdza stronę, która już działa
//
// Opcje: --dist <katalog> (domyślnie dist), --entry <plik> (domyślnie dist-server/entry-server.js), --port <numer>.
// Plik wejściowy to zbudowany `src/entry-server` aplikacji: eksportuje `site` albo `sites` (opis strony)
// i — żeby treść była w HTML — funkcję `render`.
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { AddressInfo } from 'node:net';
import type { Site } from './define.js';
import { checkSite, formatReport } from './check.js';
import { createSiteServer, type RenderFn, type SiteServerOptions } from './server.js';

interface Args {
  command: 'start' | 'check';
  dist: string;
  entry: string;
  port?: number;
  base?: string;
}

function parse(argv: string[]): Args {
  const args: Args = { command: 'start', dist: 'dist', entry: 'dist-server/entry-server.js' };
  const rest = [...argv];
  if (rest[0] && !rest[0].startsWith('-')) {
    const command = rest.shift()!;
    if (command !== 'start' && command !== 'check') throw new Error(`Nieznane polecenie „${command}”. Dostępne: start, check.`);
    args.command = command;
  }
  while (rest.length) {
    const flag = rest.shift()!;
    const value = rest.shift();
    if (value === undefined) throw new Error(`Opcja ${flag} potrzebuje wartości.`);
    if (flag === '--dist') args.dist = value;
    else if (flag === '--entry') args.entry = value;
    else if (flag === '--port') args.port = Number(value);
    else if (flag === '--base') args.base = value;
    else throw new Error(`Nieznana opcja ${flag}.`);
  }
  return args;
}

async function loadEntry(args: Args): Promise<SiteServerOptions> {
  const dist = resolve(args.dist);
  const entry = resolve(args.entry);
  if (!existsSync(resolve(dist, 'index.html'))) throw new Error(`Nie ma ${args.dist}/index.html — najpierw zbuduj stronę (npm run build).`);
  if (!existsSync(entry)) {
    throw new Error(`Nie ma ${args.entry} — zbuduj część serwerową strony (vite build --ssr src/entry-server.jsx --outDir dist-server).`);
  }
  const module = (await import(pathToFileURL(entry).href)) as { site?: Site; sites?: Site[]; render?: RenderFn; runtime?: Record<string, unknown> | (() => Record<string, unknown>) };
  const sites = module.sites || (module.site ? [module.site] : []);
  if (!sites.length) throw new Error(`${args.entry} ma eksportować opis strony: site albo sites.`);
  const runtime = typeof module.runtime === 'function' ? module.runtime() : module.runtime;
  return { dist, sites, render: module.render, ...(runtime ? { runtime } : {}) };
}

async function main() {
  const args = parse(process.argv.slice(2));
  if (args.command === 'check' && args.base) {
    const report = await checkSite({ base: args.base });
    console.log(formatReport(report));
    process.exit(report.errors ? 1 : 0);
  }
  const options = await loadEntry(args);
  const server = createSiteServer(options);
  if (args.command === 'check') {
    const http = await server.listen(0, '127.0.0.1');
    const report = await checkSite({ base: `http://127.0.0.1:${(http.address() as AddressInfo).port}` });
    await server.close();
    console.log(formatReport(report));
    process.exit(report.errors ? 1 : 0);
  }
  const http = await server.listen(args.port);
  const { port } = http.address() as AddressInfo;
  console.log(`[smtailor-site] Strona działa na porcie ${port}${options.render ? '' : ' (bez rysowania treści na serwerze — brak render w entry-server)'}.`);
  const stop = () => server.close().then(() => process.exit(0));
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
}

main().catch((error) => {
  console.error(`[smtailor-site] ${error instanceof Error ? error.message : error}`);
  process.exit(1);
});
