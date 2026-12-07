const PLACEHOLDER_HOSTS = new Set([
  'your-dev-project-ref.supabase.co',
  'your-project-ref.supabase.co',
  'example.com'
]);

const PLACEHOLDER_KEYS = new Set([
  'your-supabase-anon-public-key',
  'your-anon-key'
]);

function decodeJwtPayload(token) {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  try {
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), '=');
    return JSON.parse(globalThis.atob(padded));
  } catch {
    return null;
  }
}

function validateUrl(rawUrl) {
  if (!rawUrl) return false;
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.toLowerCase();
    if (PLACEHOLDER_HOSTS.has(host)) return false;

    const isLocalHttp =
      parsed.protocol === 'http:' && (host === 'localhost' || host === '127.0.0.1');
    return parsed.protocol === 'https:' || isLocalHttp;
  } catch {
    return false;
  }
}

/**
 * Validates frontend Supabase environment variables safely.
 * Rejects placeholders, malformed URLs, and accidentally pasted service_role/secret keys.
 * @param {Record<string, string | undefined>} env
 */
export function evaluateSupabaseConfig(env = {}) {
  const url = (env.VITE_SUPABASE_URL || '').trim();
  const anonKey = (env.VITE_SUPABASE_ANON_KEY || '').trim();
  const appEnv = (env.VITE_APP_ENV || 'development').trim();
  const cashfreeEnv = (env.VITE_CASHFREE_ENV || 'sandbox').trim();

  const hasValidUrl = validateUrl(url);

  let isSecretKeyExposed = false;
  let hasValidAnonKey = false;

  if (anonKey && !PLACEHOLDER_KEYS.has(anonKey)) {
    if (anonKey.startsWith('sb_secret_')) {
      isSecretKeyExposed = true;
    } else if (anonKey.startsWith('sb_publishable_') && anonKey.length > 24) {
      hasValidAnonKey = true;
    } else {
      const jwtPayload = decodeJwtPayload(anonKey);
      if (jwtPayload?.role === 'service_role') {
        isSecretKeyExposed = true;
      } else if (jwtPayload?.role === 'anon' || anonKey.length > 20) {
        hasValidAnonKey = true;
      }
    }
  }

  return {
    isConfigured: hasValidUrl && hasValidAnonKey && !isSecretKeyExposed,
    hasValidUrl,
    hasValidAnonKey,
    isSecretKeyExposed,
    urlPresent: Boolean(url),
    anonKeyPresent: Boolean(anonKey),
    appEnv,
    cashfreeEnv,
    maskedUrl: hasValidUrl ? url : null
  };
}
