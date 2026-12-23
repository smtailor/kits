'use strict';
// Uruchamianie poleceń z podpisanym wyjściem ([api], [web]) i czekanie na odpowiedź serwera.
const { spawn } = require('node:child_process');

const COLORS = { api: 36, web: 35, db: 33, smtailor: 32 };
const paint = (tag, text) => (process.stdout.isTTY ? `\u001b[${COLORS[tag] || 37}m${text}\u001b[0m` : text);

function prefixed(stream, tag, out) {
  let rest = '';
  stream.on('data', (chunk) => {
    const lines = (rest + chunk.toString()).split('\n');
    rest = lines.pop();
    for (const line of lines) out.write(`${paint(tag, `[${tag}]`)} ${line}\n`);
  });
  stream.on('end', () => rest && out.write(`${paint(tag, `[${tag}]`)} ${rest}\n`));
}

/**
 * Proces działający w tle (serwer), z wyjściem podpisanym `tag`. Ma własną grupę procesów, żeby `stop`
 * zamknął też procesy, które sam uruchomi (np. przeładowanie API).
 */
function start(tag, command, args, options = {}) {
  const windows = process.platform === 'win32';
  const child = spawn(command, args, { ...options, stdio: ['ignore', 'pipe', 'pipe'], shell: windows, detached: !windows });
  prefixed(child.stdout, tag, process.stdout);
  prefixed(child.stderr, tag, process.stderr);
  return child;
}

/** Zamyka proces z `start` razem z jego procesami potomnymi. */
function stop(child, signal = 'SIGTERM') {
  if (child.exitCode !== null || child.signalCode !== null) return;
  try {
    if (process.platform === 'win32') child.kill(signal);
    else process.kill(-child.pid, signal);
  } catch {
    child.kill(signal);
  }
}

/** Polecenie do końca; zwraca kod wyjścia. `quiet` — wyjście pokazuje się tylko przy błędzie. */
function run(command, args, { cwd, env, quiet = false } = {}) {
  return new Promise((resolve) => {
    const child = spawn(command, args, { cwd, env, stdio: quiet ? ['ignore', 'pipe', 'pipe'] : 'inherit', shell: process.platform === 'win32' });
    let output = '';
    if (quiet) {
      child.stdout.on('data', (d) => (output += d));
      child.stderr.on('data', (d) => (output += d));
    }
    child.on('error', (error) => resolve({ code: 1, output: `${output}${error.message}\n` }));
    child.on('close', (code) => resolve({ code: code ?? 1, output }));
  });
}

/** Czeka, aż adres odpowie 2xx (najwyżej `timeoutMs`). */
async function waitFor(url, timeoutMs = 60000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(2000) });
      if (res.ok) return true;
    } catch {
      /* jeszcze nie */
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  return false;
}

const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const npx = process.platform === 'win32' ? 'npx.cmd' : 'npx';

module.exports = { start, stop, run, waitFor, paint, npm, npx };
