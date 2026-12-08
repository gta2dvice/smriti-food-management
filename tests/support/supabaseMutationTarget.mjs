export const STAGING_MUTATION_ACK = 'I_CONFIRM_THIS_IS_AN_ISOLATED_STAGING_PROJECT';

/** Explicitly gate integration suites that create and delete Supabase test data. */
export function isSafeSupabaseMutationTarget({
  url,
  environment,
  allowMutations
} = {}) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }

  const isLocal = ['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname);
  if (environment === 'local') {
    return isLocal && allowMutations === 'true';
  }

  const isSupabaseProjectUrl = parsed.protocol === 'https:' && parsed.hostname.endsWith('.supabase.co');
  return environment === 'staging'
    && isSupabaseProjectUrl
    && allowMutations === STAGING_MUTATION_ACK;
}
