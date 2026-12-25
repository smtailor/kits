'use strict';
// `smtailor check`: to samo, co CI projektu (bez obrazów Docker) — przed wysłaniem zmian.
const fs = require('node:fs');
const path = require('node:path');
const { findProject } = require('./project');
const { run, paint, npm } = require('./run');

function steps(root, config) {
  const api = path.join(root, config.api.dir);
  const web = path.join(root, config.web.dir);
  const scripts = (dir) => {
    try {
      return JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')).scripts || {};
    } catch {
      return null;
    }
  };
  const list = [];
  const apiScripts = scripts(api);
  if (apiScripts) {
    if (!fs.existsSync(path.join(api, 'node_modules'))) list.push({ label: 'API: instalacja', cwd: api, args: ['ci', '--no-audit', '--no-fund'] });
    if (apiScripts.check) list.push({ label: 'API: składnia i opis panelu', cwd: api, args: ['run', 'check'] });
    if (apiScripts.test) list.push({ label: 'API: testy', cwd: api, args: ['test'] });
    if (apiScripts['env:example']) list.push({ label: 'API: .env.example zgodny z src/env.js', cwd: api, envExample: true });
  }
  const webScripts = scripts(web);
  if (webScripts) {
    if (!fs.existsSync(path.join(web, 'node_modules'))) list.push({ label: 'Strona: instalacja', cwd: web, args: ['ci', '--no-audit', '--no-fund'] });
    if (webScripts.test) list.push({ label: 'Strona: testy', cwd: web, args: ['test'] });
    if (webScripts.build) list.push({ label: 'Strona: budowa', cwd: web, args: ['run', 'build'] });
    // Strażnik SEO (site-kit 0.10): uruchamia zbudowaną stronę i sprawdza każdą podstronę tak, jak widzi ją wyszukiwarka.
    if (webScripts.build && webScripts.seo) list.push({ label: 'Strona: strażnik SEO', cwd: web, args: ['run', 'seo'] });
  }
  return list;
}

async function envExampleStep(cwd) {
  const file = path.join(cwd, '.env.example');
  const before = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  const result = await run(npm, ['run', '--silent', 'env:example'], { cwd, quiet: true });
  if (result.code) return result;
  const after = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  if (after !== before) return { code: 1, output: '.env.example różnił się od opisu w src/env.js — plik jest już poprawiony, dodaj go do zmian.\n' };
  return { code: 0, output: '' };
}

async function check({ cwd = process.cwd(), log = console.log } = {}) {
  const { root, config } = findProject(cwd);
  const list = steps(root, config);
  const failed = [];
  for (const step of list) {
    const started = Date.now();
    const result = step.envExample ? await envExampleStep(step.cwd) : await run(npm, step.args, { cwd: step.cwd, quiet: true });
    const time = `${((Date.now() - started) / 1000).toFixed(1)} s`;
    if (result.code === 0) log(`${paint('smtailor', '✓')} ${step.label} (${time})`);
    else {
      failed.push(step.label);
      log(`✖ ${step.label} (${time})\n${result.output.trim().split('\n').slice(-40).join('\n')}\n`);
    }
  }
  log(failed.length ? `\nNie przeszło: ${failed.join(', ')}.` : '\nWszystko w porządku — CI powinno być zielone.');
  return failed.length ? 1 : 0;
}

module.exports = { check, steps };
