import { runCommand, type Options } from './commands';
import { editOriginal, verifyDiscordRequest, type MessageBody } from './discord';
import { ConfigError, settings, type Env } from './env';
import { errorEmbed } from './format';
import { loadSnapshot } from './github';
import { dayLabelFromState } from './state';

const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'Content-Type': 'application/json' } });

interface Interaction {
  type: number;
  application_id: string;
  token: string;
  data?: { name: string; options?: Array<{ name: string; value: number | string | boolean }> };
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
  ctx.waitUntil(respond(env, it, name, opts));
  return json({ type: 5 });
}

async function respond(env: Env, it: Interaction, name: string, opts: Options): Promise<void> {
  let msg: MessageBody;
  try {
    const s = settings(env);
    const [snap, label] = await Promise.all([loadSnapshot(env.GITHUB_TOKEN, s), dayLabelFromState(env)]);
    msg = runCommand(name, opts, snap, label);
  } catch (e) {
    msg = { embeds: [errorEmbed(e instanceof ConfigError ? e.message : `Nie udało się pobrać danych ligi: ${(e as Error).message}`)] };
  }
  try {
    await editOriginal(it.application_id, it.token, msg);
  } catch (e) {
    console.error('interaction reply failed', (e as Error).message);
  }
}
