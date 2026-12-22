import { runCommand, tableTarget, type Options } from './commands';
import { summaryImageReply, tableImageReply } from './images';
import { deleteOriginal, editOriginal, followUp, verifyDiscordRequest, type MessageBody } from './discord';
import { ConfigError, settings, type Env } from './env';
import { errorEmbed, isErrorMessage, pickSeason } from './format';
import { loadConfigCached, loadSnapshot } from './github';
import { gameDayOf } from './gameday';
import { gimpsonCommand } from './gimpson';
import { syncStatus } from './poll';
import { buildPreview } from './preview';
import { dayLabelFromState, loadState, playerMap } from './state';
import { allSeasons, allTimeStats } from './alltime';
import { allTimeReply, autocompleteChoices, globalChartReply, playerCardReply, parseKind, parseView, playerChartReply, resolvePlayer, type ChartReply } from './wykres';

interface InteractionOption { type?: number; name: string; value?: number | string | boolean; focused?: boolean; options?: InteractionOption[] }

/** Options as a flat object; a subcommand (type 1) becomes `sub`, its own options are merged in. */
export function flattenOptions(list: InteractionOption[] = []): { opts: Options; focused: string | null } {
  const opts: Options = {};
  let focused: string | null = null;
  for (const o of list) {
    if (o.type === 1 || o.type === 2) {
      opts.sub = o.name;
      const inner = flattenOptions(o.options);
      Object.assign(opts, inner.opts, { sub: inner.opts.sub ?? o.name });
      focused = focused ?? inner.focused;
    } else {
      opts[o.name] = o.value as Options[string];
      if (o.focused) focused = o.name;
    }
  }
  return { opts, focused };
}

const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'Content-Type': 'application/json' } });

interface Interaction {
  type: number;
  application_id: string;
  token: string;
  data?: { name: string; options?: InteractionOption[] };
  member?: { user?: { id: string } };
  user?: { id: string };
}

export async function handleInteraction(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const body = await req.text();
  const ok = await verifyDiscordRequest(env.DISCORD_PUBLIC_KEY, req.headers.get('X-Signature-Ed25519'), req.headers.get('X-Signature-Timestamp'), body);
  if (!ok) return new Response('invalid request signature', { status: 401 });

  let it: Interaction;
  try { it = JSON.parse(body); } catch { return new Response('bad json', { status: 400 }); }
  if (it.type === 1) return json({ type: 1 }); // PING → PONG
  if (it.type === 4 && it.data) return json({ type: 8, data: { choices: await autocomplete(env, it) } });
  if (it.type !== 2 || !it.data) return json({ type: 4, data: { content: 'Nieobsługiwana interakcja.', flags: 64 } });

  // Answer "thinking…" right away (Discord wants a reply within 3 s), then fetch data and edit the reply.
  const name = it.data.name;
  const { opts } = flattenOptions(it.data.options);
  if (name === 'podglad') {
    // owner-only, ephemeral (flags 64), read-only
    const owner = (env.OWNER_ID || '').trim();
    const caller = it.member?.user?.id ?? it.user?.id ?? '';
    if (!owner) return json({ type: 4, data: { content: 'Brak konfiguracji: nie ustawiono sekretu OWNER_ID (`npx wrangler secret put OWNER_ID`).', flags: 64, allowed_mentions: { parse: [] } } });
    if (caller !== owner) return json({ type: 4, data: { content: 'Ta komenda jest tylko dla właściciela bota.', flags: 64, allowed_mentions: { parse: [] } } });
    ctx.waitUntil(respondPreview(env, it, String(opts.typ || '')));
    return json({ type: 5, data: { flags: 64 } });
  }
  // Player commands answer PUBLICLY: the visibility is fixed here by the type-5 reply (no flags = everyone sees it);
  // a later edit cannot change it. Errors become an ephemeral follow-up instead (see respond).
  ctx.waitUntil(respond(env, it, name, opts));
  return json({ type: 5 });
}

async function respondPreview(env: Env, it: Interaction, kind: string): Promise<void> {
  let msg: MessageBody;
  let image: MessageBody | null = null; // the summary with its image (the text preview stays as the fallback)
  try {
    const s = settings(env);
    // reads only: GitHub files, KV state, player map. No KV write anywhere on this path.
    const [snap, st, players] = await Promise.all([loadSnapshot(env.GITHUB_TOKEN, s), loadState(env), playerMap(env)]);
    msg = buildPreview({ kind, snap, state: st.raw ? st.state : null, players, nowMs: Date.now(), resetUtcMin: s.resetUtcMin });
    if (!isErrorMessage(msg)) msg.content = `${msg.content || ''}\n_${await syncStatus(env, gameDayOf(Date.now(), s.resetUtcMin))}_`;
    if (kind === 'podsumowanie' && !isErrorMessage(msg)) {
      const v = pickSeason(snap.config, snap.league);
      const n = typeof v === 'string' ? 0 : v.X.days.length;
      if (typeof v !== 'string' && n) {
        const gd = (st.raw && st.state.gamedays[`${v.X.season}:${n - 1}`]) || v.X.days[n - 1].date;
        const r = await summaryImageReply(v, gd, msg, env.QUICKCHART_KEY);
        if (r.msg.files) { image = r.msg; } else msg = r.msg;
      }
    }
  } catch (e) {
    msg = { embeds: [errorEmbed(e instanceof ConfigError ? e.message : `Nie udało się pobrać danych ligi: ${(e as Error).message}`)] };
  }
  try {
    if (image) {
      try { await editOriginal(it.application_id, it.token, { ...image, allowed_mentions: { parse: [] } }); return; } catch (e) { console.warn('preview image upload failed', (e as Error).message); }
    }
    await editOriginal(it.application_id, it.token, { ...msg, allowed_mentions: { parse: [] } });
  } catch (e) {
    console.error('preview reply failed', (e as Error).message);
  }
}

/** Autocomplete (nick): roster display names, never an error (an empty list instead). */
async function autocomplete(env: Env, it: Interaction): Promise<Array<{ name: string; value: string }>> {
  try {
    const { opts, focused } = flattenOptions(it.data!.options);
    if (focused !== 'nick') return [];
    const config = await loadConfigCached(env.GITHUB_TOKEN, settings(env));
    return autocompleteChoices(config, String(opts.nick ?? ''));
  } catch (e) {
    console.warn('autocomplete', (e as Error).message);
    return [];
  }
}

/** /wykres: image reply (or its text fallback); errors as an "Ups…" message. */
async function chartCommand(env: Env, it: Interaction, opts: Options): Promise<ChartReply | MessageBody> {
  const s = settings(env);
  const snap = await loadSnapshot(env.GITHUB_TOKEN, s);
  const allTime = opts.cmd === 'gracz' && opts.zakres === 'all-time';
  // all-time ignores `sezon`: it is about every season
  const v = pickSeason(snap.config, snap.league, !allTime && typeof opts.sezon === 'number' ? opts.sezon : null);
  if (typeof v === 'string') return { embeds: [errorEmbed(v)] };
  if (!allTime && v.X.standings) {
    const s = v.X.season;
    return { embeds: [errorEmbed(`Z sezonu ${s} jest zapisany tylko wynik końcowy, bez dni: nie ma z czego zrobić wykresu. Zobacz \`/tabela sezon:${s}\`${opts.cmd === 'gracz' ? ' albo `/gracz zakres:all-time`' : ''}.`)] };
  }
  if (opts.sub === 'gracz' || opts.cmd === 'gracz') {
    const typed = typeof opts.nick === 'string' ? opts.nick : undefined;
    const players = typed ? new Map<string, string>() : await playerMap(env); // reads only
    const views = opts.cmd === 'gracz' ? allSeasons(snap.config, snap.league) : undefined;
    const who = resolvePlayer(v, snap.config, typed, it.member?.user?.id ?? it.user?.id ?? '', players, allTime ? views : undefined);
    if (typeof who === 'string') return { embeds: [errorEmbed(who)] };
    if (allTime) return allTimeReply(views!, who.key, env.QUICKCHART_KEY);
    return opts.cmd === 'gracz'
      ? playerCardReply(v, who.key, env.QUICKCHART_KEY, allTimeStats(views!, who.key))
      : playerChartReply(v, who.key, parseKind(opts.typ), env.QUICKCHART_KEY);
  }
  if (opts.sub === 'global') return globalChartReply(v, parseView(opts.widok), env.QUICKCHART_KEY);
  return { embeds: [errorEmbed('Nieznany rodzaj wykresu.')] };
}

const isChartReply = (x: ChartReply | MessageBody): x is ChartReply => 'msg' in x && 'text' in x;

async function respond(env: Env, it: Interaction, name: string, opts: Options): Promise<void> {
  let msg: MessageBody;
  let text: MessageBody | null = null; // fallback when the image upload itself fails
  try {
    const s = settings(env);
    if (name === 'gimpson') msg = await gimpsonCommand(env.GITHUB_TOKEN, s);
    else if (name === 'wykres' || name === 'gracz') {
      const r = await chartCommand(env, it, name === 'gracz' ? { ...opts, cmd: 'gracz' } : opts);
      if (isChartReply(r)) { msg = r.msg; text = r.msg.files ? r.text : null; } else msg = r;
    } else {
      const [snap, label] = await Promise.all([loadSnapshot(env.GITHUB_TOKEN, s), dayLabelFromState(env)]);
      msg = runCommand(name, opts, snap, label);
      // /tabela and /dzien: the league view as an image, the ANSI message as its fallback
      const target = isErrorMessage(msg) ? null : tableTarget(name, opts, snap, label);
      if (target && target.di >= 0) {
        const r = await tableImageReply(target.v, target.di, name as 'tabela' | 'dzien', target.date, msg, env.QUICKCHART_KEY);
        msg = r.msg; text = r.msg.files ? r.text : null;
      }
    }
  } catch (e) {
    msg = { embeds: [errorEmbed(e instanceof ConfigError ? e.message : `Nie udało się pobrać danych ligi: ${(e as Error).message}`)] };
  }
  try {
    if (isErrorMessage(msg)) {
      // "Ups…" only for the caller: drop the public placeholder, send the error as an ephemeral follow-up
      await deleteOriginal(it.application_id, it.token);
      await followUp(it.application_id, it.token, msg, true);
    } else {
      try {
        await editOriginal(it.application_id, it.token, msg);
      } catch (e) {
        if (!text) throw e;
        console.warn('image upload failed, sending text', (e as Error).message);
        await editOriginal(it.application_id, it.token, text);
      }
    }
  } catch (e) {
    console.error('interaction reply failed', (e as Error).message);
  }
}
