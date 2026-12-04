// Regenerates test/fixtures/golden.json by running the ORIGINAL userscript's scoring on the fictional cases.
// Needs the private userscript locally (see scripts/reference.mjs); the output contains only fictional data.
import { readFileSync, writeFileSync } from 'node:fs';
import { loadReference, goldenFor, USERSCRIPT_PATH } from './reference.mjs';

const cases = JSON.parse(readFileSync(new URL('../test/fixtures/cases.json', import.meta.url), 'utf8'));
const ref = loadReference();
const out = Object.fromEntries(Object.entries(cases).map(([name, c]) => [name, goldenFor(ref, c)]));
writeFileSync(new URL('../test/fixtures/golden.json', import.meta.url), JSON.stringify(out, null, 1) + '\n');
console.log(`golden.json: ${Object.keys(out).length} przypadków z ${USERSCRIPT_PATH}`);
