// Downloads screenshots and score texts from a Discord channel's history to a LOCAL folder (outside this repo).
// Read-only: only GET requests to Discord (messages, attachments). Never sends, edits or deletes anything.
//
//   npm.cmd run pobierz-historie -- --kanal liga --od 2026-10-01 --do 2026-11-30 --cel "C:\...\rngdle-historia\sezon-6"
//
//   --kanal  channel id, or "liga" = DISCORD_CHANNEL_ID from .dev.vars / environment
//   --od     first day (YYYY-MM-DD, Polish time), --do last day (inclusive)
//   --cel    output folder (created if missing; existing files are kept, so re-running only adds what's new)
//   --okno   minutes: a text message without an image is kept when the same author posted an image within this time (default 30)
// Token: DISCORD_TOKEN from the environment / .dev.vars, otherwise asked for without echo. Nothing is printed except counts.
// The bot needs View Channel + Read Message History there, and the "Message Content Intent" switched on in the
// Developer Portal (without it Discord returns messages with empty text and no attachments).
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ask, discordToken, localVars } from './local-env.mjs';

const API = 'https://discord.com/api/v10';
const DISCORD_EPOCH = 1420070400000n;

/* ── arguments ── */
const args = {};
for (let i = 2; i < process.argv.length; i++) {
  const a = process.argv[i];
  if (a.startsWith('--')) { args[a.slice(2)] = process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? process.argv[++i] : 'tak'; }
}
const vars = localVars();
const fail = (msg) => { console.error(msg); process.exit(1); };
const day = (s, name) => { if (!/^\d{4}-\d{2}-\d{2}$/.test(s || '')) fail(`Podaj --${name} RRRR-MM-DD.`); return s; };
const od = day(args.od, 'od'), dok = day(args.do, 'do');
if (!args.cel) fail('Podaj --cel <folder>, np. --cel "C:\\Users\\<ty>\\Desktop\\rngdle-historia\\sezon-6".');
const windowMin = Number(args.okno ?? 30);
let channel = args.kanal;
if (!channel || channel === 'liga') channel = vars.DISCORD_CHANNEL_ID;
if (!channel) { try { channel = await ask('ID kanału: '); } catch (e) { fail(e.message); } }
if (!/^\d{15,22}$/.test(channel || '')) fail('ID kanału musi być liczbą (Discord: prawy przycisk na kanale → Kopiuj ID kanału).');
let token;
try { token = await discordToken(vars); } catch (e) { fail(e.message); }

/* ── time: Polish local dates → UTC ms (the offset is taken from Intl, so DST is right) ── */
const warsaw = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Warsaw', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
const plParts = (ms) => { const p = Object.fromEntries(warsaw.formatToParts(new Date(ms)).map((x) => [x.type, x.value])); return p; };
const plStamp = (ms) => { const p = plParts(ms); return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}:${p.second}`, file: `${p.year}-${p.month}-${p.day}_${p.hour}-${p.minute}-${p.second}` }; };
function plMidnightUtc(dateStr) {
  const guess = Date.parse(`${dateStr}T00:00:00Z`);
  const p = plParts(guess);
  const offset = Date.parse(`${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}Z`) - guess; // +1 h or +2 h
  return guess - offset;
}
const startMs = plMidnightUtc(od);
const endMs = plMidnightUtc(new Date(Date.parse(`${dok}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10)); // exclusive
if (endMs <= startMs) fail('--do musi być nie wcześniej niż --od.');
const snowflake = (ms) => String((BigInt(ms) - DISCORD_EPOCH) << 22n);
const msOf = (id) => Number((BigInt(id) >> 22n) + DISCORD_EPOCH);

/* ── Discord GET with the rate limit respected ── */
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function get(url, auth = true) {
  for (let attempt = 0; attempt < 8; attempt++) {
    const r = await fetch(url, { headers: auth ? { Authorization: `Bot ${token}`, 'User-Agent': 'rngdle-league-bot (history download)' } : {} });
    if (r.status === 429) {
      let wait = 1; try { wait = (await r.json()).retry_after ?? 1; } catch { /* default */ }
      await sleep(Math.ceil(wait * 1000) + 250); continue;
    }
    if (r.ok && r.headers.get('X-RateLimit-Remaining') === '0') await sleep(Math.ceil(Number(r.headers.get('X-RateLimit-Reset-After') || 1) * 1000) + 100);
    if (r.status >= 500) { await sleep(1000 * (attempt + 1)); continue; }
    return r;
  }
  throw new Error('Discord nie odpowiada (za dużo prób).');
}

/* ── 1. all messages of the period (newest → oldest, 100 per page) ── */
const all = [];
let before = snowflake(endMs);
for (;;) {
  const r = await get(`${API}/channels/${channel}/messages?limit=100&before=${before}`);
  if (r.status === 401) fail('Zły DISCORD_TOKEN (HTTP 401).');
  if (r.status === 403) fail('Bot nie ma dostępu do kanału: potrzebne View Channel i Read Message History (HTTP 403).');
  if (r.status === 404) fail('Nie ma takiego kanału albo bot nie jest na tym serwerze (HTTP 404).');
  if (!r.ok) fail(`Discord HTTP ${r.status}.`);
  const page = await r.json();
  if (!page.length) break;
  let reachedStart = false;
  for (const m of page) { if (msOf(m.id) < startMs) { reachedStart = true; continue; } all.push(m); }
  process.stdout.write(`\rWiadomości z okresu: ${all.length}`);
  if (reachedStart || page.length < 100) break;
  before = page[page.length - 1].id;
}
process.stdout.write('\n');
all.sort((a, b) => (BigInt(a.id) < BigInt(b.id) ? -1 : 1));

/* ── 2. what to keep ── */
const imageOf = (a) => (a.content_type || '').startsWith('image/') || /\.(png|jpe?g|webp|gif)$/i.test(a.filename || '');
const images = (m) => [...(m.attachments || []).filter(imageOf).map((a) => ({ url: a.url, name: a.filename })),
  ...(m.embeds || []).flatMap((e) => [e.image?.url, e.thumbnail?.url].filter(Boolean)).map((url) => ({ url, name: url.split('?')[0].split('/').pop() }))];
// "looks like scoring": several lines with numbers, +/- points, or words used for the league's scores
const looksLikeScores = (t) => !!t && (/(pkt|punkt|tabel|dniówk|dzień|dzien|sezon|miejsc|\bEP\b)/i.test(t) || (t.match(/[+-]\d+/g) || []).length >= 2 || (t.split('\n').filter((l) => /\d/.test(l)).length >= 3));
const author = (m) => m.member?.nick || m.author?.global_name || m.author?.username || '?';
const imageTimes = new Map(); // author id → times of their image messages
for (const m of all) if (images(m).length) { const k = m.author?.id; if (!imageTimes.has(k)) imageTimes.set(k, []); imageTimes.get(k).push(msOf(m.id)); }
const nearImage = (m) => (imageTimes.get(m.author?.id) || []).some((t) => Math.abs(t - msOf(m.id)) <= windowMin * 60_000);

const empty = all.filter((m) => !m.content && !(m.attachments || []).length && !(m.embeds || []).length).length;
if (all.length >= 5 && empty / all.length > 0.8) {
  console.warn('Uwaga: prawie wszystkie wiadomości są puste. Najpewniej bot nie ma "Message Content Intent" (Developer Portal → Bot → Privileged Gateway Intents). Włącz i uruchom ponownie.');
}

/* ── 3. save ── */
mkdirSync(args.cel, { recursive: true });
let savedImages = 0, savedTexts = 0, skipped = 0, failed = 0;
const index = [];
for (const m of all) {
  const ms = msOf(m.id);
  const st = plStamp(ms);
  const imgs = images(m);
  const keepText = !imgs.length && (looksLikeScores(m.content) || (m.content && nearImage(m)));
  if (!imgs.length && !keepText) continue;
  const base = `${st.file}_${m.id}`;
  for (const [i, img] of imgs.entries()) {
    const ext = ((img.name || '').match(/\.(png|jpe?g|webp|gif)$/i)?.[0] || '.png').toLowerCase();
    const file = join(args.cel, `${base}${imgs.length > 1 ? `_${i + 1}` : ''}${ext}`);
    if (existsSync(file)) { skipped++; continue; }
    try {
      const r = await get(img.url, false); // CDN links are signed: no token sent there
      if (!r.ok) { failed++; continue; }
      writeFileSync(file, Buffer.from(await r.arrayBuffer()));
      savedImages++;
    } catch { failed++; }
  }
  const txt = join(args.cel, `${base}.txt`);
  if (!existsSync(txt)) {
    const lines = [
      `autor: ${author(m)}${m.author?.bot ? ' (bot)' : ''}`,
      `data: ${st.date} ${st.time} (czas polski)`,
      `id wiadomości: ${m.id}`,
      imgs.length ? `obrazki: ${imgs.length}` : `bez obrazka${keepText && !looksLikeScores(m.content) ? ` (ten sam autor wrzucił obrazek w ciągu ${windowMin} min)` : ''}`,
      ...(m.referenced_message ? [`odpowiedź na wiadomość: ${m.referenced_message.id}`] : []),
      '',
      m.content || '(bez tekstu)',
    ];
    writeFileSync(txt, lines.join('\n') + '\n', 'utf8');
    savedTexts++;
  }
  index.push(`${st.date}\t${st.time}\t${m.id}\t${imgs.length}\t${author(m)}`);
}
writeFileSync(join(args.cel, '_indeks.tsv'), ['data\tgodzina\tid\tobrazki\tautor', ...index].join('\n') + '\n', 'utf8');
console.log(`Gotowe: obrazki ${savedImages}, pliki .txt ${savedTexts}, pominięte (już były) ${skipped}, błędy pobierania ${failed}. Spis: _indeks.tsv`);
