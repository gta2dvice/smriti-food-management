import { createClient, type SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';

// deno-lint-ignore no-explicit-any
export type ServiceSupabaseClient = SupabaseClient<any, 'public', any>;

export interface VerifiedAdminContext {
  adminClient: ServiceSupabaseClient;
  callerId: string;
}

export interface VerifiedUserContext {
  adminClient: ServiceSupabaseClient;
  userClient: ServiceSupabaseClient;
  callerId: string;
  role: string;
}

export class HttpAuthError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export function createServiceClient() {
  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!supabaseUrl || !serviceRoleKey) {
    throw new HttpAuthError(500, 'SERVER_MISCONFIGURED', 'Missing Supabase server credentials.');
  }
  return createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false }
  });
}

export async function requireAuthenticatedUser(req: Request): Promise<VerifiedUserContext> {
  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY');
  if (!supabaseUrl || !anonKey) {
    throw new HttpAuthError(500, 'SERVER_MISCONFIGURED', 'Missing Supabase public API configuration.');
  }
  const adminClient = createServiceClient();

  const authHeader = req.headers.get('Authorization') || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  if (!token) {
    throw new HttpAuthError(401, 'UNAUTHORIZED', 'Missing bearer token.');
  }

  const { data: userData, error: userErr } = await adminClient.auth.getUser(token);
  if (userErr || !userData?.user) {
    throw new HttpAuthError(401, 'INVALID_TOKEN', 'Session is invalid or expired.');
  }

  const callerId = userData.user.id;
  const { data: profile, error: profileErr } = await adminClient
    .from('users')
    .select('id, role, is_active')
    .eq('id', callerId)
    .single();

  if (profileErr) {
    console.error('Authenticated profile lookup failed', {
      code: profileErr.code || 'UNKNOWN'
    });
    throw new HttpAuthError(500, 'PROFILE_LOOKUP_FAILED', 'Unable to verify caller account status.');
  }

  if (!profile || !profile.is_active) {
    throw new HttpAuthError(403, 'ACCOUNT_INACTIVE', 'Caller account is inactive or missing.');
  }

  const userClient = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false, autoRefreshToken: false }
  });

  return { adminClient, userClient, callerId, role: profile.role };
}

/**
 * Verifies the Authorization Bearer JWT via Supabase Auth and confirms the caller
 * is an active SUPER_ADMIN in public.users (never trusting JWT user_metadata).
 */
export async function requireSuperAdmin(req: Request): Promise<VerifiedAdminContext> {
  const { adminClient, callerId, role } = await requireAuthenticatedUser(req);
  if (role !== 'SUPER_ADMIN') {
    throw new HttpAuthError(403, 'FORBIDDEN', 'Only an active super_admin may perform this action.');
  }
  return { adminClient, callerId };
}
