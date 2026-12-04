import { ConfigError, type Env } from './env';
import { handleInteraction } from './interactions';
import { runScheduled } from './scheduler';

export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(req.url);
    if (req.method === 'POST' && (url.pathname === '/' || url.pathname === '/interactions')) return handleInteraction(req, env, ctx);
    if (req.method === 'GET' && url.pathname === '/') return new Response('RNGdle league bot: OK');
    return new Response('not found', { status: 404 });
  },

  async scheduled(event: ScheduledController, env: Env, _ctx: ExecutionContext): Promise<void> {
    try {
      const r = await runScheduled(env, event.scheduledTime || Date.now());
      if (r.sent.length || r.wrote) console.log('cron', JSON.stringify(r));
    } catch (e) {
      console.error(e instanceof ConfigError ? `Konfiguracja: ${e.message}` : `cron: ${(e as Error).message}`);
    }
  },
} satisfies ExportedHandler<Env>;
