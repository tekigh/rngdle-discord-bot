import { ConfigError, settings, type Env } from './env';
import { runMentions } from './gimpson';
import { handleInteraction } from './interactions';
import { pollRolls, syncEnabled } from './poll';
import { logSafe, runScheduled } from './scheduler';
import { selfTestIfRequested } from './selftest';

let lastMentionProblem: string | null = null;
let lastPollProblem: string | null = null;

export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(req.url);
    if (req.method === 'POST' && (url.pathname === '/' || url.pathname === '/interactions')) return handleInteraction(req, env, ctx);
    if (req.method === 'GET' && url.pathname === '/') return new Response('RNGdle league bot: OK');
    return new Response('not found', { status: 404 });
  },

  async scheduled(event: ScheduledController, env: Env, _ctx: ExecutionContext): Promise<void> {
    try {
      await selfTestIfRequested(env, settings(env)).catch((e) => console.error(`[selftest] ${(e as Error).message}`));
      // rolls from rngdle.com first, so a new roll is announced by runScheduled in the same minute.
      // Separate: a problem with rngdle.com or a GitHub write never blocks the league messages.
      if (syncEnabled(env)) {
        try {
          const p = await pollRolls(env, settings(env), event.scheduledTime || Date.now());
          if (p.found || p.wrote) console.log('poll', JSON.stringify({ checked: p.checked, found: p.found, wrote: p.wrote }));
          if (p.saveFailed) console.error(`poll: ${p.problem}`); // every minute: rolls are waiting to be saved
          else if (p.problem && p.problem !== lastPollProblem) console.warn(`poll: ${p.problem}`); // once per isolate, no names
          lastPollProblem = p.problem ?? null;
        } catch (e) {
          if (!(e instanceof ConfigError)) console.error(`poll: ${(e as Error).message}`);
        }
      }
      const r = await runScheduled(env, event.scheduledTime || Date.now());
      if (r.sent.length || r.wrote) console.log('cron', JSON.stringify(logSafe(r)));
    } catch (e) {
      console.error(e instanceof ConfigError ? `Konfiguracja: ${e.message}` : `cron: ${(e as Error).message}`);
    }
    // replies to @mentions: separate, so a problem here never blocks the league messages (and vice versa)
    try {
      const m = await runMentions(env, settings(env), event.scheduledTime || Date.now());
      if (m.replies || m.wrote) console.log('gimpson', JSON.stringify({ replies: m.replies, wrote: m.wrote }));
      if (m.problem && m.problem !== lastMentionProblem) console.warn(`gimpson: ${m.problem}`); // once per isolate, no content
      lastMentionProblem = m.problem ?? null;
    } catch (e) {
      if (!(e instanceof ConfigError)) console.error(`gimpson: ${(e as Error).message}`);
    }
  },
} satisfies ExportedHandler<Env>;
