// Adds finished seasons (history import) to the "archive" of a league.json — LOCAL files only, nothing is sent anywhere.
//
//   npm.cmd run dopisz-archiwum -- --league "C:\...\league.json" --sezon "C:\...\sezon-6\dane.json" [--sezon ...] --wynik "C:\...\league-nowy.json"
//
//   --league  the CURRENT data/league.json, freshly downloaded from the data repository (Raw)
//   --sezon   an archive entry ({ season, result, days, mode, teams, teamWinPoints, rules, roster, note? }); may be repeated
//   --wynik   output file (never overwrites --league)
// Everything else in the file (current season, days, colors, prevDay, other archive entries) is kept as it is.
// The entries are checked (season number free and older than the current one, every player of every day in its roster,
// rules complete) and placed in season order. The file is written like the userscript writes it (JSON, indent 1).
// Prints only counts: no player names.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const args = { sezon: [] };
for (let i = 2; i < process.argv.length; i++) {
  const a = process.argv[i];
  if (!a.startsWith('--')) continue;
  const k = a.slice(2), v = process.argv[++i];
  if (k === 'sezon') args.sezon.push(v); else args[k] = v;
}
const fail = (msg) => { console.error(`Błąd: ${msg}`); process.exit(1); };
if (!args.league || !args.sezon.length || !args.wynik) fail('podaj --league <league.json> --sezon <dane.json> [--sezon ...] --wynik <plik>.');
if (resolve(args.wynik) === resolve(args.league)) fail('--wynik musi być innym plikiem niż --league.');
const readJson = (p, what) => {
  if (!existsSync(p)) fail(`nie ma pliku ${what}: ${p}`);
  const text = readFileSync(p, 'utf8').replace(/^\uFEFF/, '');
  try { return JSON.parse(text); } catch (e) { fail(`${what} to nie jest poprawny JSON (${e.message}).`); }
};
const normName = (s) => String(s).toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

const league = readJson(args.league, '--league');
if (!league || typeof league !== 'object' || !Array.isArray(league.days)) fail('--league nie wygląda na data/league.json (brak "days").');
const current = Number(league.season);
if (!Number.isInteger(current) || current < 1) fail('--league: brak numeru bieżącego sezonu ("season").');
const archive = Array.isArray(league.archive) ? league.archive.slice() : [];

for (const file of args.sezon) {
  const a = readJson(file, '--sezon');
  const where = `sezon ${a && a.season} (${file})`;
  const season = Number(a && a.season);
  if (!Number.isInteger(season) || season < 1) fail(`${file}: brak numeru sezonu.`);
  if (season >= current) fail(`${where}: numer musi być mniejszy niż bieżący sezon (${current}).`);
  if (archive.some((x) => Number(x.season) === season)) fail(`${where}: ten sezon już jest w archiwum: nic nie nadpisuję.`);
  if (!Array.isArray(a.roster) || !a.roster.length) fail(`${where}: brak "roster".`);
  const keys = a.roster.map(normName);
  if (new Set(keys).size !== keys.length) fail(`${where}: dwa nicki w rosterze dają ten sam klucz (wielkość liter i znaki się nie liczą).`);
  const r = a.rules;
  if (!r || !r.quality || !r.placement || !r.notRolled || !Number(r.winPoints)) fail(`${where}: niepełne "rules" (quality, placement, notRolled, winPoints).`);
  const st = a.standings;
  if (st) {
    // results-only season: no days, the final table instead
    if (!Array.isArray(a.days) || a.days.length) fail(`${where}: sezon ze "standings" ma mieć "days": [].`);
    const players = st.players || [], teams = st.teams || [];
    if (!players.length && !teams.length) fail(`${where}: puste "standings".`);
    for (const p of players) {
      if (!keys.includes(normName(p.name))) fail(`${where}: "standings.players": gracza nie ma w rosterze (sprawdź nicki).`);
      if (!Number.isFinite(Number(p.points))) fail(`${where}: "standings.players": niepoprawne punkty.`);
    }
    const teamNames = (a.teams || []).map((t) => normName(t.name || ''));
    for (const t of teams) {
      if (!teamNames.includes(normName(t.name))) fail(`${where}: "standings.teams": drużyny nie ma w "teams".`);
      if (!Number.isFinite(Number(t.points))) fail(`${where}: "standings.teams": niepoprawne punkty.`);
    }
    for (const t of a.teams || []) for (const m of t.members || []) if (!keys.includes(normName(m))) fail(`${where}: członek drużyny spoza rosteru.`);
  } else if (!Array.isArray(a.days) || !a.days.length) fail(`${where}: brak dni.`);
  a.days.forEach((d, i) => {
    for (const [name, ep] of Object.entries(d.rolls || {})) {
      if (!keys.includes(normName(name))) fail(`${where}: dzień ${i + 1}: gracza nie ma w rosterze (sprawdź nicki).`);
      if (!Number.isFinite(Number(ep)) || Number(ep) < 0) fail(`${where}: dzień ${i + 1}: niepoprawne EP.`);
    }
    for (const name of d.skipped || []) if (!keys.includes(normName(name))) fail(`${where}: dzień ${i + 1}: "skipped" spoza rosteru.`);
    if ('approx' in d && typeof d.approx !== 'boolean') fail(`${where}: dzień ${i + 1}: "approx" musi być true/false.`);
  });
  if (a.mode === 'teams' && !(Array.isArray(a.teams) && a.teams.length)) fail(`${where}: tryb drużyn bez "teams".`);
  archive.push(a);
  console.log(`+ sezon ${season}: ${st ? "tylko wynik (standings)" : `${a.days.length} dni`}, ${a.roster.length} graczy, przybliżonych dni: ${a.days.filter((d) => d.approx === true).length}`);
}

// season order (stable for entries that the userscript itself wrote)
archive.sort((x, y) => Number(x.season) - Number(y.season));
const out = { ...league, archive };
writeFileSync(args.wynik, JSON.stringify(out, null, 1) + '\n', 'utf8');
console.log(`Zapisano ${args.wynik}: bieżący sezon ${current} i jego ${league.days.length} dni bez zmian, w archiwum ${archive.length} sezonów (${archive.map((x) => x.season).join(', ')}).`);
