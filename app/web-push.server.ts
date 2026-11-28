// Web Push without dependencies: RFC 8291 message encryption (aes128gcm) and
// RFC 8292 VAPID authentication, using WebCrypto as available on Workers.

const encoder = new TextEncoder();

export function base64UrlEncode(bytes: Uint8Array) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function base64UrlDecode(value: string): Uint8Array<ArrayBuffer> {
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(value.length / 4) * 4, "=");
  return Uint8Array.from(atob(base64), (character) => character.charCodeAt(0));
}

function concat(...parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const result = new Uint8Array(parts.reduce((length, part) => length + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    result.set(part, offset);
    offset += part.length;
  }
  return result;
}

type Bytes = Uint8Array<ArrayBuffer>;

/** HKDF-SHA-256 extract-and-expand (RFC 5869). */
async function hkdf(salt: Bytes, ikm: Bytes, info: Bytes, length: number) {
  const key = await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, key, length * 8));
}

export type PushSubscriptionKeys = { endpoint: string; p256dh: string; auth: string };

/**
 * Encrypt a payload for one subscription as a single aes128gcm record.
 * `salt` and `localKeys` are for tests only; production uses fresh randoms.
 */
export async function encryptPushPayload(
  payload: Uint8Array,
  subscription: Pick<PushSubscriptionKeys, "p256dh" | "auth">,
  testing?: { salt: Uint8Array<ArrayBuffer>; localKeys: CryptoKeyPair },
) {
  const clientPublic = base64UrlDecode(subscription.p256dh);
  const authSecret = base64UrlDecode(subscription.auth);
  const local = testing?.localKeys
    ?? await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]) as CryptoKeyPair;
  const serverPublic = new Uint8Array(await crypto.subtle.exportKey("raw", local.publicKey) as ArrayBuffer);
  const clientKey = await crypto.subtle.importKey("raw", clientPublic, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const sharedSecret = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: clientKey }, local.privateKey, 256));

  // RFC 8291 §3.4: combine the ECDH secret with the subscription's auth secret.
  const ikm = await hkdf(authSecret, sharedSecret, concat(encoder.encode("WebPush: info\0"), clientPublic, serverPublic), 32);
  const salt = testing?.salt ?? crypto.getRandomValues(new Uint8Array(16));
  const contentKey = await hkdf(salt, ikm, encoder.encode("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(salt, ikm, encoder.encode("Content-Encoding: nonce\0"), 12);

  const key = await crypto.subtle.importKey("raw", contentKey, "AES-GCM", false, ["encrypt"]);
  // 0x02 marks the last (only) record.
  const ciphertext = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, key, concat(payload, new Uint8Array([2]))));

  // RFC 8188 header: salt | record size | key id length | key id (our public key).
  const header = new Uint8Array(21 + serverPublic.length);
  header.set(salt, 0);
  new DataView(header.buffer).setUint32(16, 4096);
  header[20] = serverPublic.length;
  header.set(serverPublic, 21);
  return concat(header, ciphertext);
}

export type VapidKeys = { publicKey: string; privateKey: string; subject: string };

const signingKeys = new Map<string, Promise<CryptoKey>>();
function vapidSigningKey({ publicKey, privateKey }: VapidKeys) {
  const cacheKey = `${publicKey}.${privateKey}`;
  let key = signingKeys.get(cacheKey);
  if (!key) {
    // Keys use the common web-push format: base64url raw public point and private scalar.
    const point = base64UrlDecode(publicKey);
    key = crypto.subtle.importKey("jwk", {
      kty: "EC", crv: "P-256", d: privateKey,
      x: base64UrlEncode(point.slice(1, 33)), y: base64UrlEncode(point.slice(33, 65)),
    }, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
    signingKeys.set(cacheKey, key);
  }
  return key;
}

/** RFC 8292 Authorization header for one push service origin. */
export async function vapidAuthorization(endpoint: string, keys: VapidKeys, now = Date.now()) {
  const header = base64UrlEncode(encoder.encode(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const claims = base64UrlEncode(encoder.encode(JSON.stringify({
    aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 12 * 60 * 60, sub: keys.subject,
  })));
  const signature = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, await vapidSigningKey(keys), encoder.encode(`${header}.${claims}`));
  return `vapid t=${header}.${claims}.${base64UrlEncode(new Uint8Array(signature))}, k=${keys.publicKey}`;
}

// Only browser push services; subscriptions are user input, so never fetch
// arbitrary URLs from the Worker.
const pushServiceHosts = [/^fcm\.googleapis\.com$/, /(^|\.)push\.apple\.com$/, /^updates\.push\.services\.mozilla\.com$/, /(^|\.)notify\.windows\.com$/];
export function isPushServiceEndpoint(endpoint: string) {
  try {
    const url = new URL(endpoint);
    return url.protocol === "https:" && pushServiceHosts.some((host) => host.test(url.hostname));
  } catch {
    return false;
  }
}

export type PushMessage = { title: string; body: string; url: string; tag?: string };

/** Send one message. `gone` means the subscription is dead and should be deleted. */
export async function sendPush(subscription: PushSubscriptionKeys, message: PushMessage, keys: VapidKeys) {
  if (!isPushServiceEndpoint(subscription.endpoint)) return { ok: false, gone: true, status: 0 };
  const body = await encryptPushPayload(encoder.encode(JSON.stringify(message)), subscription);
  const response = await fetch(subscription.endpoint, {
    method: "POST",
    headers: {
      Authorization: await vapidAuthorization(subscription.endpoint, keys),
      "Content-Encoding": "aes128gcm",
      "Content-Type": "application/octet-stream",
      TTL: String(6 * 60 * 60),
      Urgency: "high",
      ...(message.tag ? { Topic: message.tag.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 32) } : {}),
    },
    body,
    signal: AbortSignal.timeout(10_000),
  });
  return { ok: response.ok, gone: response.status === 404 || response.status === 410, status: response.status };
}
