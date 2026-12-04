import { runCommand, type Options } from './commands';
import { deleteOriginal, editOriginal, followUp, verifyDiscordRequest, type MessageBody } from './discord';
import { ConfigError, settings, type Env } from './env';
import { errorEmbed, isErrorMessage } from './format';
import { loadSnapshot } from './github';
import { gimpsonCommand } from './gimpson';
import { buildPreview } from './preview';
import { dayLabelFromState, loadState, playerMap } from './state';

const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'Content-Type': 'application/json' } });

interface Interaction {
  type: number;
  application_id: string;
  token: string;
  data?: { name: string; options?: Array<{ name: string; value: number | string | boolean }> };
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
  if (it.type !== 2 || !it.data) return json({ type: 4, data: { content: 'Nieobsługiwana interakcja.', flags: 64 } });

  // Answer "thinking…" right away (Discord wants a reply within 3 s), then fetch data and edit the reply.
  const name = it.data.name;
  const opts: Options = Object.fromEntries((it.data.options || []).map((o) => [o.name, o.value]));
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
  try {
    const s = settings(env);
    // reads only: GitHub files, KV state, player map. No KV write anywhere on this path.
    const [snap, st, players] = await Promise.all([loadSnapshot(env.GITHUB_TOKEN, s), loadState(env), playerMap(env)]);
    msg = buildPreview({ kind, snap, state: st.raw ? st.state : null, players, nowMs: Date.now(), resetUtcMin: s.resetUtcMin });
  } catch (e) {
    msg = { embeds: [errorEmbed(e instanceof ConfigError ? e.message : `Nie udało się pobrać danych ligi: ${(e as Error).message}`)] };
  }
  try {
    await editOriginal(it.application_id, it.token, { ...msg, allowed_mentions: { parse: [] } });
  } catch (e) {
    console.error('preview reply failed', (e as Error).message);
  }
}

async function respond(env: Env, it: Interaction, name: string, opts: Options): Promise<void> {
  let msg: MessageBody;
  try {
    const s = settings(env);
    if (name === 'gimpson') msg = await gimpsonCommand(env.GITHUB_TOKEN, s);
    else {
      const [snap, label] = await Promise.all([loadSnapshot(env.GITHUB_TOKEN, s), dayLabelFromState(env)]);
      msg = runCommand(name, opts, snap, label);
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
      await editOriginal(it.application_id, it.token, msg);
    }
  } catch (e) {
    console.error('interaction reply failed', (e as Error).message);
  }
}
