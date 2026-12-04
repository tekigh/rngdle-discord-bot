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
}

export interface MessageBody {
  content?: string;
  embeds?: Embed[];
  allowed_mentions?: { parse?: string[]; users?: string[] };
  /** with enforce_nonce, Discord drops a second message with the same nonce sent within a few minutes */
  nonce?: string;
  enforce_nonce?: boolean;
}

/** Never ping anybody unless the message says so explicitly. */
const quiet = (m: MessageBody): MessageBody => ({ allowed_mentions: { parse: [] }, ...m });

/** Replace the "thinking…" placeholder of a deferred interaction. */
export async function editOriginal(applicationId: string, token: string, msg: MessageBody): Promise<void> {
  const r = await fetch(`${API}/webhooks/${applicationId}/${token}/messages/@original`, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(quiet(msg)),
  });
  if (!r.ok) throw new Error(`Discord: edycja odpowiedzi HTTP ${r.status}`);
}

/** Post a message to a channel with the bot token (scheduled messages). */
export async function sendMessage(botToken: string, channelId: string, msg: MessageBody): Promise<void> {
  const r = await fetch(`${API}/channels/${channelId}/messages`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bot ${botToken}` },
    body: JSON.stringify(quiet(msg)),
  });
  if (!r.ok) throw new Error(`Discord: wysyłanie wiadomości HTTP ${r.status}`);
}
