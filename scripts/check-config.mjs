#!/usr/bin/env node
/**
 * Validates a config.json without printing its content.
 *   node scripts/check-config.mjs path/to/config.json
 *   Get-Clipboard -Raw | node scripts/check-config.mjs      (PowerShell, file copied from GitHub "Raw")
 * On a syntax error it shows the line and column plus the surrounding lines with every letter and digit
 * replaced by "x" (only the structure: quotes, commas, braces), so no nick or team name is printed.
 */
import { readFileSync } from 'node:fs';

const src = process.argv[2] ? readFileSync(process.argv[2], 'utf8') : readFileSync(0, 'utf8');
const text = src.replace(/^﻿/, '');
const mask = (s) => s.replace(/[\p{L}\p{N}]/gu, 'x');

function locate(err) {
  const m = /position (\d+)/.exec(err.message);
  if (m) return Number(m[1]);
  const lc = /line (\d+) column (\d+)/.exec(err.message);
  if (lc) return text.split('\n').slice(0, lc[1] - 1).join('\n').length + Number(lc[2]);
  return text.length;
}

let cfg;
try {
  cfg = JSON.parse(text);
} catch (e) {
  const pos = locate(e);
  const before = text.slice(0, pos);
  const line = before.split('\n').length;
  const col = pos - before.lastIndexOf('\n');
  console.log(`❌ Niepoprawny JSON: linia ${line}, kolumna ${col}.`);
  const lines = text.split('\n');
  for (let i = Math.max(0, line - 4); i < Math.min(lines.length, line + 2); i++) {
    console.log(`${String(i + 1).padStart(5)}${i + 1 === line ? ' >' : '  '} ${mask(lines[i])}`);
    if (i + 1 === line) console.log(`${' '.repeat(8 + col - 1)}^`);
  }
  if (/[“”„‘’]/.test(text)) console.log('Wskazówka: w pliku są „ozdobne” cudzysłowy (“ ” „ ‘ ’); JSON przyjmuje tylko zwykłe " .');
  console.log('Najczęstsze przyczyny: brak przecinka przed nowym polem, przecinek po ostatnim elemencie, brak zamykającego } albo ].');
  process.exit(1);
}

console.log('✅ JSON poprawny.');
const bd = cfg.botDisplay;
if (bd === undefined) { console.log('botDisplay: brak pola (bez zamian nazw).'); process.exit(0); }
const problems = [];
if (!bd || typeof bd !== 'object' || Array.isArray(bd)) problems.push('botDisplay musi być obiektem { "names": {...}, "blockedWords": [...] }');
else {
  for (const k of Object.keys(bd)) if (k !== 'names' && k !== 'blockedWords') console.log(`⚠️ bot pominie nieznane pole botDisplay.${mask(k)} (literówka? poprawne: names, blockedWords)`);
  if (bd.names !== undefined && (!bd.names || typeof bd.names !== 'object' || Array.isArray(bd.names) || Object.values(bd.names).some((v) => typeof v !== 'string')))
    problems.push('botDisplay.names musi być obiektem "nazwa": "nazwa do pokazania" (same teksty)');
  if (bd.blockedWords !== undefined && (!Array.isArray(bd.blockedWords) || bd.blockedWords.some((v) => typeof v !== 'string')))
    problems.push('botDisplay.blockedWords musi być listą tekstów ["…", "…"]');
}
if (problems.length) { for (const p of problems) console.log(`❌ ${p}`); process.exit(1); }
console.log(`✅ botDisplay: names ${Object.keys(bd.names || {}).length}, blockedWords ${(bd.blockedWords || []).length}.`);
