const API = 'https://discord.com/api/v10';

function hexToBytes(hex: string): Uint8Array {
  const clean = hex.trim();
  if (!/^(?:[0-9a-f]{2})+$/i.test(clean)) return new Uint8Array();
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(clean.substr(i * 2, 2), 16);
  return out;
}

const keyCache = new Map<string, Promise<CryptoKey>>();

/** Discord interaction signature check: Ed25519 over (timestamp + raw body), Web Crypto only. */
export async function verifyDiscordRequest(publicKeyHex: string, signatureHex: string | null, timestamp: string | null, body: string): Promise<boolean> {
  if (!signatureHex || !timestamp || !publicKeyHex) return false;
  const sig = hexToBytes(signatureHex);
  const pk = hexToBytes(publicKeyHex);
  if (sig.length !== 64 || pk.length !== 32) return false;
  let key = keyCache.get(publicKeyHex);
  if (!key) {
    key = crypto.subtle.importKey('raw', pk, { name: 'Ed25519' }, false, ['verify']);
    keyCache.set(publicKeyHex, key);
  }
  try {
    return await crypto.subtle.verify({ name: 'Ed25519' }, await key, sig, new TextEncoder().encode(timestamp + body));
  } catch {
    return false;
  }
}

export interface Embed {
  title?: string;
  description?: string;
  color?: number;
  footer?: { text: string };
  fields?: Array<{ name: string; value: string; inline?: boolean }>;
  /** "attachment://<file name>" shows an uploaded file */
  image?: { url: string };
}

export interface MessageFile { name: string; type: string; data: Uint8Array }

export interface MessageBody {
  content?: string;
  embeds?: Embed[];
  allowed_mentions?: { parse?: string[]; users?: string[] };
  /** with enforce_nonce, Discord drops a second message with the same nonce sent within a few minutes */
  nonce?: string;
  enforce_nonce?: boolean;
  /** uploaded with the message (multipart); never part of the JSON payload */
  files?: MessageFile[];
}

/** Never ping anybody unless the message says so explicitly. */
const quiet = (m: MessageBody): MessageBody => ({ ...m, allowed_mentions: m.allowed_mentions ?? { parse: [] } }); // also when set to undefined

/** Delays between attempts when Discord answers 404: the deferred reply may not exist on Discord's side yet. */
export const EDIT_RETRY_MS = [400, 800, 1600, 3200];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Discord's numeric error code from a response body (e.g. 10008 Unknown Message), never the content. */
async function discordCode(r: Response): Promise<string> {
  try { const j = (await r.json()) as { code?: unknown }; return typeof j.code === 'number' ? `, kod ${j.code}` : ''; } catch { return ''; }
}

/** Interaction webhook call; a 404 is retried (waiting costs no CPU, ~6 s total stays inside waitUntil's limit). */
async function webhook(what: string, url: string, init: RequestInit, retryMs: number[]): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    const r = await fetch(url, init);
    if (r.ok) return;
    if (r.status === 404 && attempt < retryMs.length) { await sleep(retryMs[attempt]); continue; }
    throw new Error(`Discord: ${what} HTTP ${r.status}${await discordCode(r)} (próba ${attempt + 1})`);
  }
}
const JSON_HDR = { 'Content-Type': 'application/json' };

/**
 * Request body for a message: JSON, or multipart (payload_json + files[i]) when it carries files.
 * FormData is rebuilt by fetch on every attempt, so retries resend the same files.
 */
export function messageInit(method: string, msg: MessageBody, extra: Record<string, unknown> = {}, headers: Record<string, string> = {}): RequestInit {
  const { files, ...rest } = quiet(msg);
  const payload = { ...rest, ...extra };
  if (!files || !files.length) return { method, headers: { ...JSON_HDR, ...headers }, body: JSON.stringify(payload) };
  const form = new FormData();
  form.append('payload_json', JSON.stringify({ ...payload, attachments: files.map((f, i) => ({ id: i, filename: f.name })) }));
  files.forEach((f, i) => form.append(`files[${i}]`, new Blob([f.data], { type: f.type }), f.name));
  return { method, headers, body: form };
}

/** Replace the "thinking…" placeholder of a deferred interaction (its visibility was fixed by the type-5 reply). */
export function editOriginal(applicationId: string, token: string, msg: MessageBody, retryMs: number[] = EDIT_RETRY_MS): Promise<void> {
  return webhook('edycja odpowiedzi', `${API}/webhooks/${applicationId}/${token}/messages/@original`,
    messageInit('PATCH', msg), retryMs);
}

/** Remove the public "thinking…" placeholder (used before an ephemeral error follow-up). */
export function deleteOriginal(applicationId: string, token: string, retryMs: number[] = EDIT_RETRY_MS): Promise<void> {
  return webhook('usunięcie odpowiedzi', `${API}/webhooks/${applicationId}/${token}/messages/@original`, { method: 'DELETE' }, retryMs);
}

/** Follow-up message; ephemeral = only the caller sees it (flags 64), allowed on follow-ups even after a public deferral. */
export function followUp(applicationId: string, token: string, msg: MessageBody, ephemeral: boolean, retryMs: number[] = EDIT_RETRY_MS): Promise<void> {
  return webhook('wiadomość uzupełniająca', `${API}/webhooks/${applicationId}/${token}`,
    messageInit('POST', msg, ephemeral ? { flags: 64 } : {}), retryMs);
}

/** Post a message to a channel with the bot token (scheduled messages). */
export async function sendMessage(botToken: string, channelId: string, msg: MessageBody): Promise<void> {
  const r = await fetch(`${API}/channels/${channelId}/messages`, messageInit('POST', msg, {}, { Authorization: `Bot ${botToken}` }));
  if (!r.ok) throw new Error(`Discord: wysyłanie wiadomości HTTP ${r.status}`);
}
