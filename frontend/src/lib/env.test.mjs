import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateSupabaseConfig } from './env.js';

function makeFakeJwt(payloadObj) {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(JSON.stringify(payloadObj)).toString('base64url');
  return `${header}.${payload}.signature_part`;
}

test('returns isConfigured=false when env vars are missing', () => {
  const result = evaluateSupabaseConfig({});
  assert.equal(result.isConfigured, false);
  assert.equal(result.hasValidUrl, false);
  assert.equal(result.hasValidAnonKey, false);
  assert.equal(result.isSecretKeyExposed, false);
});

test('rejects .env.example placeholder values', () => {
  const result = evaluateSupabaseConfig({
    VITE_SUPABASE_URL: 'https://your-dev-project-ref.supabase.co',
    VITE_SUPABASE_ANON_KEY: 'your-supabase-anon-public-key'
  });
  assert.equal(result.isConfigured, false);
  assert.equal(result.hasValidUrl, false);
  assert.equal(result.hasValidAnonKey, false);
});

test('rejects remote non-https URLs while allowing local Supabase http://127.0.0.1', () => {
  const remoteHttp = evaluateSupabaseConfig({
    VITE_SUPABASE_URL: 'http://my-app.supabase.co',
    VITE_SUPABASE_ANON_KEY: makeFakeJwt({ role: 'anon' })
  });
  assert.equal(remoteHttp.isConfigured, false);
  assert.equal(remoteHttp.hasValidUrl, false);

  const localHttp = evaluateSupabaseConfig({
    VITE_SUPABASE_URL: 'http://127.0.0.1:54321',
    VITE_SUPABASE_ANON_KEY: makeFakeJwt({ role: 'anon' })
  });
  assert.equal(localHttp.isConfigured, true);
  assert.equal(localHttp.hasValidUrl, true);
});

test('blocks service_role JWT or sb_secret_ keys in frontend env', () => {
  const serviceJwt = evaluateSupabaseConfig({
    VITE_SUPABASE_URL: 'https://abcdefghijklmno.supabase.co',
    VITE_SUPABASE_ANON_KEY: makeFakeJwt({ role: 'service_role' })
  });
  assert.equal(serviceJwt.isConfigured, false);
  assert.equal(serviceJwt.isSecretKeyExposed, true);

  const secretPrefix = evaluateSupabaseConfig({
    VITE_SUPABASE_URL: 'https://abcdefghijklmno.supabase.co',
    VITE_SUPABASE_ANON_KEY: 'sb_secret_1234567890abcdef1234567890'
  });
  assert.equal(secretPrefix.isConfigured, false);
  assert.equal(secretPrefix.isSecretKeyExposed, true);
});

test('accepts valid Supabase URL with anon JWT or sb_publishable key', () => {
  const result = evaluateSupabaseConfig({
    VITE_SUPABASE_URL: 'https://abcdefghijklmno.supabase.co',
    VITE_SUPABASE_ANON_KEY: makeFakeJwt({ role: 'anon' }),
    VITE_APP_ENV: 'development',
    VITE_CASHFREE_ENV: 'sandbox'
  });
  assert.equal(result.isConfigured, true);
  assert.equal(result.isSecretKeyExposed, false);
  assert.equal(result.appEnv, 'development');
  assert.equal(result.cashfreeEnv, 'sandbox');

  const publishable = evaluateSupabaseConfig({
    VITE_SUPABASE_URL: 'https://api.canteen.example.in',
    VITE_SUPABASE_ANON_KEY: 'sb_publishable_1234567890abcdef1234567890'
  });
  assert.equal(publishable.isConfigured, true);
});
