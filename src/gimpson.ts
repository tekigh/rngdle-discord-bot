/**
 * Gimpson's lines: /gimpson and replies to @Gimpson mentions.
 * The lines live in the data repo (GIMPSON_PATH, default gimpson.txt): one line per message, empty lines and
 * lines starting with "#" are ignored. This repo never contains the real lines (tests use fictional ones).
 */
import type { MessageBody } from './discord';
import type { Env, Settings } from './env';
import { getFile, GitHubHttpError } from './github';

const API = 'https://discord.com/api/v10';
export const KEY_CHAT = 'chat';
/** At most this many replies per cron run (= per minute). */
export const MAX_REPLIES = 3;
/** Without a reply, the last-seen message id is saved at most this often (KV write budget: ~1000/day). */
export const IDLE_SAVE_MS = 10 * 60_000;
export const NO_FILE = 'Gimpson dziś milczy (brak pliku z tekstami).';

export function parseLines(text: string): string[] {
  return text.replace(/^﻿/, '').split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#')).map((l) => l.slice(0, 1900));
}

/* ── lines cache (per isolate): with the ETag an unchanged file answers 304, which doesn't use the rate limit ── */
let cache: { path: string; etag: string | null; lines: string[] } | null = null;
/** Last line said by this isolate: avoids an immediate repeat without any KV write. */
let lastLine: string | null = null;
export function resetGimpsonMemory(): void { cache = null; lastLine = null; }

/** Lines from the data repo; null when the file doesn't exist. Other errors are thrown. */
export async function loadLines(token: string, s: Settings): Promise<string[] | null> {
  try {
    const etag = cache?.path === s.gimpsonPath ? cache.etag ?? undefined : undefined;
    const f = await getFile(token, s, s.gimpsonPath, etag);
    if (f.status === 304 && cache) return cache.lines;
    cache = { path: s.gimpsonPath, etag: f.etag, lines: parseLines(f.text || '') };
    return cache.lines;
  } catch (e) {
    if (e instanceof GitHubHttpError && e.status === 404) { cache = null; return null; }
    throw e;
  }
}

/** A random line, not the same as the previous one when there is a choice. */
export function pickLine(lines: string[], rand: () => number = Math.random): string {
  const pool = lines.length > 1 && lastLine != null ? lines.filter((l) => l !== lastLine) : lines;
  const line = pool[Math.floor(rand() * pool.length) % pool.length];
  lastLine = line;
  return line;
}

/** /gimpson: a public message with one line; a missing/empty file gives a short note instead of an error. */
export async function gimpsonCommand(token: string, s: Settings): Promise<MessageBody> {
  const lines = await loadLines(token, s);
  if (!lines || !lines.length) return { content: NO_FILE };
  return { content: pickLine(lines) };
}

/* ── mentions ── */

interface DiscordMessage { id: string; author?: { id: string; bot?: boolean }; mentions?: Array<{ id: string }>; type?: number }
interface ChatState { lastId: string; savedAt: number }

/** The bot's user id is the first part of its token (base64). */
export function botIdFromToken(token: string): string | null {
  try {
    const b64 = (token.split('.')[0] || '').replace(/-/g, '+').replace(/_/g, '/');
    const id = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
    return /^\d{15,22}$/.test(id) ? id : null;
  } catch { return null; }
}

const byId = (a: { id: string }, b: { id: string }) => (BigInt(a.id) < BigInt(b.id) ? -1 : BigInt(a.id) > BigInt(b.id) ? 1 : 0);
let memChat: ChatState | null = null;
export function resetChatMemory(): void { memChat = null; }

export interface MentionReport { checked: boolean; replies: number; wrote: boolean; problem?: string }

/**
 * One cron step: fetch new channel messages (1 request, after=<last id>), reply to those that mention the bot
 * (never to bots, at most MAX_REPLIES), save the last id to KV only when it changed (and, without replies,
 * at most every IDLE_SAVE_MS). First run: just remember the newest message, reply to nothing.
 */
export async function runMentions(env: Env, s: Settings, nowMs: number): Promise<MentionReport> {
  const botId = botIdFromToken(env.DISCORD_TOKEN || '');
  if (!botId || !env.DISCORD_CHANNEL_ID) return { checked: false, replies: 0, wrote: false, problem: 'brak DISCORD_TOKEN albo DISCORD_CHANNEL_ID' };
  const auth = { Authorization: `Bot ${env.DISCORD_TOKEN}` };
  // KV is the source of truth (another isolate may have replied since); memory only adds unsaved idle progress
  const kv = (await env.STATE.get(KEY_CHAT, 'json')) as ChatState | null;
  const stored = kv && memChat && BigInt(memChat.lastId) > BigInt(kv.lastId) ? { ...memChat, savedAt: kv.savedAt } : kv;
  const q = stored ? `after=${stored.lastId}&limit=50` : 'limit=1';
  const r = await fetch(`${API}/channels/${env.DISCORD_CHANNEL_ID}/messages?${q}`, { headers: auth });
  if (r.status === 403) return { checked: false, replies: 0, wrote: false, problem: 'brak uprawnień View Channel / Read Message History na kanale (HTTP 403)' };
  if (!r.ok) return { checked: false, replies: 0, wrote: false, problem: `odczyt kanału HTTP ${r.status}` };
  const msgs = ((await r.json()) as DiscordMessage[]).sort(byId);

  let lastId = stored?.lastId ?? null;
  let replies = 0;
  if (stored) {
    let lines: string[] | null | undefined;
    for (const m of msgs) {
      const mentionsBot = !m.author?.bot && m.author?.id !== botId && (m.mentions || []).some((u) => u.id === botId);
      if (mentionsBot) {
        if (replies >= MAX_REPLIES) break; // the rest waits for the next minute
        if (lines === undefined) lines = await loadLines(env.GITHUB_TOKEN, s);
        const body = {
          content: lines && lines.length ? pickLine(lines) : NO_FILE,
          message_reference: { message_id: m.id, fail_if_not_exists: false },
          allowed_mentions: { parse: [], replied_user: false }, // a reply never pings
          nonce: `g${m.id}`.slice(0, 25), enforce_nonce: true, // no double reply if a run repeats
        };
        const p = await fetch(`${API}/channels/${env.DISCORD_CHANNEL_ID}/messages`, {
          method: 'POST', headers: { ...auth, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
        });
        if (!p.ok) return finish(env, kv, lastId, nowMs, replies, `odpowiedź HTTP ${p.status}`); // retried next minute
        replies++;
      }
      lastId = m.id;
    }
  } else if (msgs.length) {
    lastId = msgs[msgs.length - 1].id;
  }
  return finish(env, kv, lastId, nowMs, replies);
}

async function finish(env: Env, stored: ChatState | null, lastId: string | null, nowMs: number, replies: number, problem?: string): Promise<MentionReport> {
  let wrote = false;
  if (lastId && lastId !== stored?.lastId) {
    const next: ChatState = { lastId, savedAt: stored?.savedAt ?? 0 };
    // a reply must be saved at once (no second reply after a restart); otherwise save rarely
    if (replies > 0 || !stored || nowMs - stored.savedAt >= IDLE_SAVE_MS) {
      next.savedAt = nowMs;
      await env.STATE.put(KEY_CHAT, JSON.stringify(next));
      wrote = true;
    }
    memChat = next;
  } else if (stored) {
    memChat = stored;
  }
  return { checked: true, replies, wrote, problem };
}
