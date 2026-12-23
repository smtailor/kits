'use strict';
// `smtailor create <katalog> --name "Nazwa"`: nowy projekt z szablonu (repozytorium smtailor/project-template).
// Zwykle projekt zakłada się w SMTailor przyciskiem „Nowy projekt” (repozytorium, staging, kopie bazy);
// to polecenie służy do pracy bez SMTailor albo do wypróbowania szablonu.
const fs = require('node:fs');
const path = require('node:path');
const { readConfig, renameProject, nameProblem, ProjectError } = require('./project');
const { run } = require('./run');

const TEMPLATE = 'https://github.com/smtailor/project-template.git';

async function create({ dir, name, template = TEMPLATE, log = console.log } = {}) {
  if (!dir) throw new ProjectError('Podaj katalog nowego projektu, np. smtailor create moj-projekt --name "Mój projekt".');
  const problem = nameProblem(name);
  if (problem) throw new ProjectError(problem);
  const target = path.resolve(dir);
  if (fs.existsSync(target) && fs.readdirSync(target).length) throw new ProjectError(`Katalog ${target} nie jest pusty.`);

  const local = fs.existsSync(template) && fs.statSync(template).isDirectory();
  if (local) {
    fs.cpSync(template, target, { recursive: true, filter: (src) => !/(^|[\\/])(node_modules|\.git|dist|\.smtailor)$/.test(src) });
  } else {
    const result = await run('git', ['clone', '--depth', '1', template, target], { quiet: true });
    if (result.code) throw new ProjectError(`Nie udało się pobrać szablonu ${template}:\n${result.output}`);
    fs.rmSync(path.join(target, '.git'), { recursive: true, force: true });
  }

  const config = readConfig(path.join(target, 'smtailor.json'));
  const changed = renameProject(target, config, name);
  await run('git', ['init', '-q', '-b', 'main'], { cwd: target, quiet: true });
  log(`Projekt „${name}” jest w ${target} (nazwa w: ${changed.join(', ') || '—'}).`);
  log(`Dalej: cd ${path.relative(process.cwd(), target) || '.'} && npx smtailor dev`);
  return { target, changed };
}

module.exports = { create, TEMPLATE };
