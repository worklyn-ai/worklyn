#!/usr/bin/env node
// Bundle budget (D157): the JavaScript a first visit downloads, and any one lazy page, must
// stay under these sizes (gzip). Run after building the web app: `pnpm perf`.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';

// Today about 296 KB: a little headroom, so growth is a decision, not an accident.
const INITIAL_KB = 310;
const CHUNK_KB = 200;
// The desktop app's screens (D231), loaded once from your own server when the app opens.
const DESKTOP_KB = 400;

const dist = join(import.meta.dirname, '..', 'apps', 'web', 'dist');
const assets = join(dist, 'assets');
const firstFiles = (page) =>
  new Set(
    [
      ...readFileSync(join(dist, page), 'utf8').matchAll(/(?:src|href)="\/assets\/([^"]+\.js)"/g),
    ].map((m) => m[1]),
  );
const initial = firstFiles('index.html');
const desktop = firstFiles('desktop.html');

const kb = (n) => Math.round(n / 102.4) / 10;
let initialTotal = 0;
let desktopTotal = 0;
const rows = [];
for (const name of readdirSync(assets).filter((f) => f.endsWith('.js'))) {
  const gz = gzipSync(readFileSync(join(assets, name))).length;
  const first = initial.has(name);
  if (first) initialTotal += gz;
  if (desktop.has(name)) desktopTotal += gz;
  rows.push({ name, gzip: gz, first });
}
rows.sort((a, b) => b.gzip - a.gzip);

const problems = [];
for (const r of rows) {
  if (kb(r.gzip) > CHUNK_KB) problems.push(`${r.name} is ${kb(r.gzip)} KB (limit ${CHUNK_KB} KB)`);
}
if (kb(initialTotal) > INITIAL_KB) {
  problems.push(
    `first visit downloads ${kb(initialTotal)} KB of JavaScript (limit ${INITIAL_KB} KB)`,
  );
}
if (kb(desktopTotal) > DESKTOP_KB) {
  problems.push(`the desktop app downloads ${kb(desktopTotal)} KB (limit ${DESKTOP_KB} KB)`);
}

console.log(
  `First visit: ${kb(initialTotal)} KB gzip (limit ${INITIAL_KB} KB), ${initial.size} files`,
);
console.log(`Desktop app: ${kb(desktopTotal)} KB gzip (limit ${DESKTOP_KB} KB)`);
console.log('Largest files:');
for (const r of rows.slice(0, 6)) {
  console.log(`  ${String(kb(r.gzip)).padStart(6)} KB  ${r.first ? 'first' : 'lazy '}  ${r.name}`);
}
if (problems.length) {
  console.error(`\nOver budget:\n- ${problems.join('\n- ')}`);
  process.exit(1);
}
console.log('Within budget.');
