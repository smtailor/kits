'use strict';
// Projekt SMTailor na dysku: plik smtailor.json (kontrakt smtailor.project/1) w katalogu głównym repozytorium.
const fs = require('node:fs');
const path = require('node:path');

const CONTRACT = 'smtailor.project/1';
const NAME_MAX = 60;

class ProjectError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ProjectError';
  }
}

/** Szuka smtailor.json od `start` w górę. */
function findProject(start = process.cwd()) {
  let dir = path.resolve(start);
  for (;;) {
    const file = path.join(dir, 'smtailor.json');
    if (fs.existsSync(file)) return { root: dir, config: readConfig(file) };
    const parent = path.dirname(dir);
    if (parent === dir) throw new ProjectError('Nie ma tu projektu SMTailor (brak pliku smtailor.json w tym katalogu ani wyżej).');
    dir = parent;
  }
}

function readConfig(file) {
  let raw;
  try {
    raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    throw new ProjectError(`${file}: to nie jest poprawny JSON (${error.message}).`);
  }
  if (raw.contract !== CONTRACT) throw new ProjectError(`${file}: oczekiwano "contract": "${CONTRACT}".`);
  const part = (key, fallback) => {
    const value = { ...fallback, ...(raw[key] || {}) };
    if (typeof value.dir !== 'string' || !value.dir || value.dir.includes('..')) throw new ProjectError(`${file}: ${key}.dir musi być katalogiem w projekcie.`);
    return value;
  };
  return {
    contract: CONTRACT,
    placeholder: typeof raw.placeholder === 'string' ? raw.placeholder : '',
    nameFiles: Array.isArray(raw.nameFiles) ? raw.nameFiles.filter((f) => typeof f === 'string' && !f.includes('..')) : [],
    api: part('api', { dir: 'api', port: 5001, health: '/api/health' }),
    web: part('web', { dir: 'web', port: 80 }),
  };
}

/** Nazwa projektu: krótki tekst w jednej linii. Zwraca komunikat błędu albo ''. */
function nameProblem(name) {
  const value = String(name ?? '').trim();
  if (!value) return 'Podaj nazwę projektu.';
  if (value.length > NAME_MAX) return `Nazwa może mieć najwyżej ${NAME_MAX} znaków.`;
  if (/[\u0000-\u001f\u007f<>`$\\]/.test(value)) return 'Nazwa nie może zawierać znaków < > ` $ \\ ani znaków sterujących.';
  return '';
}

const escapeJs = (value) => value.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/"/g, '\\"');
const escapeHtml = (value) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/**
 * Wstawia nazwę w miejsce znacznika w treści pliku. W plikach .js/.jsx/.ts nazwa jest w cudzysłowie, więc jest
 * zabezpieczana jak napis JS; w .html — jak tekst HTML; w .json — jak napis JSON. Zwraca nową treść.
 */
function replaceName(content, file, placeholder, name) {
  if (!placeholder) return content;
  const ext = path.extname(file).toLowerCase();
  const value = String(name).trim();
  const safe = ['.js', '.jsx', '.ts', '.tsx', '.mjs', '.cjs'].includes(ext)
    ? escapeJs(value)
    : ext === '.html'
      ? escapeHtml(value)
      : ext === '.json'
        ? JSON.stringify(value).slice(1, -1)
        : value;
  return content.split(placeholder).join(safe);
}

/** Zmienia nazwę projektu w plikach z `nameFiles` i w smtailor.json (nowy znacznik = nowa nazwa). */
function renameProject(root, config, name) {
  const problem = nameProblem(name);
  if (problem) throw new ProjectError(problem);
  if (!config.placeholder) throw new ProjectError('smtailor.json nie ma pola "placeholder" (obecnej nazwy w plikach).');
  const changed = [];
  for (const rel of config.nameFiles) {
    const file = path.join(root, rel);
    if (!fs.existsSync(file)) continue;
    const before = fs.readFileSync(file, 'utf8');
    const after = replaceName(before, rel, config.placeholder, name);
    if (after !== before) {
      fs.writeFileSync(file, after);
      changed.push(rel);
    }
  }
  const configFile = path.join(root, 'smtailor.json');
  const raw = JSON.parse(fs.readFileSync(configFile, 'utf8'));
  raw.placeholder = String(name).trim();
  fs.writeFileSync(configFile, `${JSON.stringify(raw, null, 2)}\n`);
  return changed;
}

module.exports = { CONTRACT, ProjectError, findProject, readConfig, nameProblem, replaceName, renameProject };
