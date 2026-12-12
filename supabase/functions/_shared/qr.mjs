const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const QR_PREFIX = 'smriti:v1';

function bytesToBase64Url(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return globalThis.btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function bytesToHex(bytes) {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function timingSafeEqualStr(a, b) {
  const enc = new TextEncoder();
  const ab = enc.encode(String(a));
  const bb = enc.encode(String(b));
  if (ab.length !== bb.length) return false;
  let diff = 0;
  for (let i = 0; i < ab.length; i += 1) {
    diff |= ab[i] ^ bb[i];
  }
  return diff === 0;
}

async function signHmac(message, secret) {
  const enc = new TextEncoder();
  const key = await globalThis.crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sigBuf = await globalThis.crypto.subtle.sign('HMAC', key, enc.encode(message));
  return bytesToBase64Url(new Uint8Array(sigBuf));
}

export async function computeTokenHash(tokenId, nonce) {
  const enc = new TextEncoder();
  const digest = await globalThis.crypto.subtle.digest(
    'SHA-256',
    enc.encode(`${tokenId}:${nonce}`)
  );
  return bytesToHex(new Uint8Array(digest));
}

export async function buildSignedQrPayload({ tokenId, orderId, nonce, expiresAtMs, secret }) {
  if (!UUID_RE.test(tokenId) || !UUID_RE.test(orderId) || !nonce || !secret) {
    throw new Error('Invalid parameters for QR signing');
  }
  const body = `${tokenId}.${orderId}.${expiresAtMs}`;
  const sig = await signHmac(`${body}.${nonce}`, secret);
  return `${QR_PREFIX}.${body}.${sig}`;
}

/**
 * @param {unknown} rawQr
 * @returns {{ ok: true, tokenId: string, orderId: string, expiresAtMs: number, sig: string } | { ok: false, code: string }}
 */
export function parseRawQrString(rawQr) {
  if (typeof rawQr !== 'string') return { ok: false, code: 'QR_INVALID' };
  const parts = rawQr.trim().split('.');
  if (parts.length !== 5 || parts[0] !== QR_PREFIX) {
    return { ok: false, code: 'QR_INVALID' };
  }
  const [, tokenId, orderId, expStr, sig] = parts;
  const expiresAtMs = Number(expStr);
  if (!UUID_RE.test(tokenId) || !UUID_RE.test(orderId) || !Number.isFinite(expiresAtMs) || !sig) {
    return { ok: false, code: 'QR_INVALID' };
  }
  return { ok: true, tokenId, orderId, expiresAtMs, sig };
}

/**
 * @param {{ rawQr: unknown, nonce?: string | null, expectedOrderId?: string | null, secret?: string | null, nowMs?: number }} opts
 * @returns {Promise<{ ok: true, tokenId: string, orderId: string } | { ok: false, code: string }>}
 */
export async function verifySignedQrPayload({
  rawQr,
  nonce,
  expectedOrderId,
  secret,
  nowMs = Date.now()
}) {
  const parsed = parseRawQrString(rawQr);
  if (!parsed.ok) return parsed;

  if (!nonce || !secret || parsed.orderId !== expectedOrderId) {
    return { ok: false, code: 'QR_INVALID' };
  }

  if (parsed.expiresAtMs <= nowMs) {
    return { ok: false, code: 'QR_EXPIRED' };
  }

  const expectedSig = await signHmac(
    `${parsed.tokenId}.${parsed.orderId}.${parsed.expiresAtMs}.${nonce}`,
    secret
  );

  if (!timingSafeEqualStr(expectedSig, parsed.sig)) {
    return { ok: false, code: 'QR_INVALID_SIGNATURE' };
  }

  return { ok: true, tokenId: parsed.tokenId, orderId: parsed.orderId };
}
