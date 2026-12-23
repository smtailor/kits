'use strict';
// `smtailor upgrade --from <katalog kits>`: nowe wersje bibliotek SMTailor w vendor/ projektu (pliki .tgz).
// Pakuje biblioteki z repozytorium kits (npm pack), podmienia pliki w api/vendor i web/vendor oraz wpisy w package.json.
const fs = require('node:fs');
const path = require('node:path');
const { findProject, ProjectError } = require('./project');
const { run, npm } = require('./run');

const PACKAGES = ['app-kit', 'admin-kit', 'site-kit', 'cli'];

function vendorTargets(root, config) {
  return [path.join(root, config.api.dir), path.join(root, config.web.dir), root].filter((dir) => fs.existsSync(path.join(dir, 'package.json')));
}

async function pack(kitsDir, name, out) {
  const dir = path.join(kitsDir, 'packages', name);
  if (!fs.existsSync(path.join(dir, 'package.json'))) return null;
  const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
  if (pkg.scripts?.build) {
    const built = await run(npm, ['run', 'build'], { cwd: dir, quiet: true });
    if (built.code) throw new ProjectError(`${pkg.name}: budowa się nie udała:\n${built.output}`);
  }
  const packed = await run(npm, ['pack', '--silent', '--pack-destination', out], { cwd: dir, quiet: true });
  if (packed.code) throw new ProjectError(`${pkg.name}: npm pack się nie udał:\n${packed.output}`);
  return { name: pkg.name, version: pkg.version, file: packed.output.trim().split('\n').pop() };
}

async function upgrade({ from, cwd = process.cwd(), log = console.log } = {}) {
  if (!from || !fs.existsSync(path.join(from, 'packages'))) throw new ProjectError('Podaj --from <katalog repozytorium kits> (z folderem packages).');
  const { root, config } = findProject(cwd);
  const tmp = fs.mkdtempSync(path.join(root, '.smtailor-pack-'));
  try {
    const packed = [];
    for (const name of PACKAGES) {
      const lib = await pack(from, name, tmp);
      if (lib) packed.push(lib);
    }
    for (const dir of vendorTargets(root, config)) {
      const file = path.join(dir, 'package.json');
      const pkg = JSON.parse(fs.readFileSync(file, 'utf8'));
      let touched = false;
      for (const kind of ['dependencies', 'devDependencies']) {
        for (const lib of packed) {
          if (!pkg[kind]?.[lib.name]) continue;
          fs.mkdirSync(path.join(dir, 'vendor'), { recursive: true });
          const prefix = `${lib.name.replace('@', '').replace('/', '-')}-`;
          for (const old of fs.readdirSync(path.join(dir, 'vendor'))) if (old.startsWith(prefix)) fs.rmSync(path.join(dir, 'vendor', old));
          fs.copyFileSync(path.join(tmp, lib.file), path.join(dir, 'vendor', lib.file));
          pkg[kind][lib.name] = `file:vendor/${lib.file}`;
          touched = true;
          log(`${path.relative(root, dir) || '.'}: ${lib.name} ${lib.version}`);
        }
      }
      if (touched) {
        fs.writeFileSync(file, `${JSON.stringify(pkg, null, 2)}\n`);
        const installed = await run(npm, ['install', '--no-audit', '--no-fund'], { cwd: dir, quiet: true });
        if (installed.code) throw new ProjectError(`${path.relative(root, dir) || '.'}: npm install się nie udał:\n${installed.output}`);
      }
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  log('Gotowe. Sprawdź: npx smtailor check');
}

module.exports = { upgrade, PACKAGES };
