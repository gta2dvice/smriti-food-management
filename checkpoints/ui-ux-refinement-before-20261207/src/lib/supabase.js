import { createClient } from '@supabase/supabase-js';
import { evaluateSupabaseConfig } from './env.js';

// Keep Vite's full environment object out of runtime helpers and client config.
const publicSupabaseEnv = {
  VITE_SUPABASE_URL: import.meta.env.VITE_SUPABASE_URL,
  VITE_SUPABASE_ANON_KEY: import.meta.env.VITE_SUPABASE_ANON_KEY,
  VITE_APP_ENV: import.meta.env.VITE_APP_ENV,
  VITE_CASHFREE_ENV: import.meta.env.VITE_CASHFREE_ENV
};

export const supabaseConfigStatus = evaluateSupabaseConfig(publicSupabaseEnv);

/**
 * Singleton Supabase client (null until valid public VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY are set).
 */
export const supabase = supabaseConfigStatus.isConfigured
  ? createClient(
      publicSupabaseEnv.VITE_SUPABASE_URL.trim(),
      publicSupabaseEnv.VITE_SUPABASE_ANON_KEY.trim(),
      {
        auth: {
          persistSession: true,
          autoRefreshToken: true,
          detectSessionInUrl: true
        }
      }
    )
  : null;

/**
 * Verifies live reachability of the configured Supabase project.
 * Uses public.health_ping() once Module 2 migration 0004 is applied (zero table exposure),
 * falling back to shops head-count if only Module 1 migrations are applied.
 */
export async function checkSupabaseConnection() {
  if (supabaseConfigStatus.isSecretKeyExposed) {
    return {
      ok: false,
      status: 'service_role_blocked',
      message: 'Secret/service_role key detected in frontend env. Use the public anon key only.'
    };
  }

  if (!supabase) {
    return {
      ok: false,
      status: 'not_configured',
      message: 'Supabase environment variables are not configured yet.'
    };
  }

  try {
    const { data: pingData, error: pingError } = await supabase.rpc('health_ping');

    if (!pingError && pingData?.ok === true) {
      return {
        ok: true,
        status: 'connected',
        message: 'Connected to Supabase PostgreSQL (health_ping OK, RLS enforced).'
      };
    }

    // Fallback when only Module 1 migrations (0001-0003) are applied
    if (pingError && (pingError.code === 'PGRST202' || pingError.message?.includes('health_ping'))) {
      const { error, count } = await supabase
        .from('shops')
        .select('id', { count: 'exact', head: true });

      if (error) {
        return { ok: false, status: 'query_error', message: 'Unable to check Supabase connection.' };
      }
      if (typeof count !== 'number') {
        return {
          ok: false,
          status: 'invalid_response',
          message: 'Supabase responded without a valid PostgreSQL row count header.'
        };
      }
      return {
        ok: true,
        status: 'connected',
        shopCount: count,
        message: `Connected to Supabase PostgreSQL (${count} shops visible).`
      };
    }

    return {
      ok: false,
      status: 'query_error',
      message: 'Unable to check Supabase connection.'
    };
  } catch {
    return {
      ok: false,
      status: 'network_error',
      message: 'Unable to reach Supabase.'
    };
  }
}
