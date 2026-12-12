export const ROLES = Object.freeze({
  SUPER_ADMIN: 'SUPER_ADMIN',
  SHOPKEEPER: 'SHOPKEEPER',
  KITCHEN_STAFF: 'KITCHEN_STAFF',
  STUDENT: 'STUDENT'
});

export const STAFF_ROLES = new Set([ROLES.SHOPKEEPER, ROLES.KITCHEN_STAFF]);

const PORTAL_ACCESS_RULES = Object.freeze({
  student: { allowedRoles: [ROLES.STUDENT] },
  admin: { allowedRoles: [ROLES.SUPER_ADMIN] },
  shopkeeper: {
    allowedRoles: [ROLES.SHOPKEEPER, ROLES.KITCHEN_STAFF],
    requireAuthorizedStaff: true
  }
});

export const ROLE_LABELS = {
  en: {
    SUPER_ADMIN: 'Super Admin',
    SHOPKEEPER: 'Shopkeeper',
    KITCHEN_STAFF: 'Kitchen Staff',
    STUDENT: 'Student'
  },
  hi: {
    SUPER_ADMIN: 'सुपर एडमिन',
    SHOPKEEPER: 'दुकानदार',
    KITCHEN_STAFF: 'रसोई कर्मचारी',
    STUDENT: 'छात्र'
  }
};

/**
 * Pure access evaluation helper (used by UI route guards; real authority lives in Postgres RLS).
 * @param {{ profile?: { role?: string, is_active?: boolean } | null, staffAssignments?: Array<{ shop_id: string, staff_role: string, is_authorized: boolean }> }} authState
 * @param {{ allowedRoles?: string[], requireAuthorizedStaff?: boolean }} options
 */
export function evaluateRouteAccess(authState, options = {}) {
  const { allowedRoles = null, requireAuthorizedStaff = false } = options;
  const profile = authState?.profile ?? null;
  const staffAssignments = authState?.staffAssignments ?? [];

  if (!profile) {
    return { allowed: false, reason: 'UNAUTHENTICATED' };
  }

  if (profile.is_active === false) {
    return { allowed: false, reason: 'ACCOUNT_INACTIVE' };
  }

  if (Array.isArray(allowedRoles) && allowedRoles.length > 0) {
    if (!allowedRoles.includes(profile.role)) {
      return { allowed: false, reason: 'ROLE_FORBIDDEN' };
    }
  }

  if (requireAuthorizedStaff && STAFF_ROLES.has(profile.role)) {
    const hasAuthorizedShop = staffAssignments.some(
      (row) => row.is_authorized === true && row.staff_role === profile.role
    );
    if (!hasAuthorizedShop) {
      return { allowed: false, reason: 'STAFF_NOT_AUTHORIZED' };
    }
  }

  return { allowed: true, reason: null };
}

/** Applies the existing authoritative route rules when a user signs into a portal. */
export function evaluatePortalAccess(authState, portal) {
  const rules = PORTAL_ACCESS_RULES[portal];
  if (!rules) return { allowed: false, reason: 'PORTAL_FORBIDDEN' };
  return evaluateRouteAccess(authState, rules);
}

/**
 * Resolves the post-login destination from the database-backed profile and staff assignments.
 * Choosing a portal only selects its sign-in screen; it never grants a role or access.
 */
export function resolvePostAuthDestination({ profile, staffAssignments = [], intendedRole = null }) {
  if (!profile || profile.is_active === false) {
    return '/student/sign-in';
  }

  const hasAuthorizedShop = staffAssignments.some(
    (row) => row.is_authorized === true && row.staff_role === profile.role
  );

  if (intendedRole === 'admin') {
    return profile.role === ROLES.SUPER_ADMIN ? '/admin' : '/';
  }

  if (intendedRole === 'shopkeeper') {
    if (profile.role === ROLES.SUPER_ADMIN) {
      return '/admin';
    }
    if (STAFF_ROLES.has(profile.role) && hasAuthorizedShop) {
      return '/shopkeeper';
    }
    return '/shopkeeper';
  }

  if (profile.role === ROLES.SUPER_ADMIN) {
    return '/admin';
  }
  if (STAFF_ROLES.has(profile.role)) {
    return hasAuthorizedShop ? '/shopkeeper' : '/shopkeeper';
  }
  return '/';
}

const AUTH_ERROR_MESSAGES = Object.freeze({
  en: {
    invalid_credentials: 'Incorrect email or password. Please try again.',
    invalid_email: 'Please enter a valid email address.',
    missing_password: 'Please enter your password.',
    password_mismatch: 'Passwords do not match.',
    email_not_confirmed: 'Please verify your email address.',
    rate_limited: 'Too many attempts. Please try again later.',
    network: 'Check your internet connection and try again.',
    signup_failed: 'We could not create your account. Please check your details and try again.',
    weak_password: 'Password must be at least 8 characters long.',
    reauth_required: 'For security, verify your identity before continuing.',
    reauth_invalid: 'The verification code is invalid or expired. Request a new code and try again.',
    inactive: 'Your account has been deactivated. Contact the administrator.',
    profile_failed: 'We could not load your account profile. Please try again or contact support.',
    profile_access_failed: 'The sign-in service could not read your account profile. Please contact support.',
    session_unavailable: 'Your sign-in session is unavailable or has changed. Please sign in again.',
    not_configured: 'The sign-in service is not configured yet. Please contact support.',
    default: 'Authentication failed. Please try again.'
  },
  hi: {
    invalid_credentials: 'ईमेल या पासवर्ड गलत है। कृपया फिर से प्रयास करें।',
    invalid_email: 'कृपया मान्य ईमेल पता दर्ज करें।',
    missing_password: 'कृपया अपना पासवर्ड दर्ज करें।',
    password_mismatch: 'दोनों पासवर्ड मेल नहीं खाते।',
    email_not_confirmed: 'कृपया अपना ईमेल सत्यापित करें।',
    rate_limited: 'बहुत अधिक प्रयास हुए हैं। कृपया बाद में फिर प्रयास करें।',
    network: 'अपना इंटरनेट कनेक्शन जांचें और फिर प्रयास करें।',
    signup_failed: 'खाता नहीं बन सका। कृपया अपनी जानकारी जांचें और फिर प्रयास करें।',
    weak_password: 'पासवर्ड कम से कम 8 अक्षरों का होना चाहिए।',
    reauth_required: 'सुरक्षा के लिए आगे बढ़ने से पहले अपनी पहचान सत्यापित करें।',
    reauth_invalid: 'सत्यापन कोड अमान्य है या इसकी अवधि समाप्त हो गई है। नया कोड मंगाकर फिर प्रयास करें।',
    inactive: 'आपका खाता निष्क्रिय कर दिया गया है। व्यवस्थापक से संपर्क करें।',
    profile_failed: 'आपकी प्रोफ़ाइल लोड नहीं हो सकी। फिर से प्रयास करें या सहायता से संपर्क करें।',
    profile_access_failed: 'साइन-इन सेवा आपकी प्रोफ़ाइल नहीं पढ़ सकी। कृपया सहायता से संपर्क करें।',
    session_unavailable: 'आपका सत्र उपलब्ध नहीं है या बदल गया है। कृपया फिर से साइन इन करें।',
    not_configured: 'साइन-इन सेवा अभी उपलब्ध नहीं है। कृपया सहायता से संपर्क करें।',
    default: 'प्रमाणीकरण विफल रहा। कृपया फिर से प्रयास करें।'
  }
});

/** Classifies known Supabase Auth errors without exposing their raw message. */
export function getAuthErrorKind(error) {
  const code = String(error?.code || error?.error_code || '').trim().toLowerCase();
  const message = String(error?.message || '').trim().toLowerCase();
  const name = String(error?.name || '').trim().toLowerCase();
  const status = Number(error?.status ?? error?.statusCode ?? error?.response?.status);
  const raw = `${code} ${message}`;

  if (code === 'profile_load_failed') return 'profile_failed';
  if (code === 'profile_access_failed') return 'profile_access_failed';
  if (['session_unavailable', 'session_changed', 'session_not_found', 'session_expired', 'refresh_token_not_found', 'refresh_token_already_used'].includes(code)) {
    return 'session_unavailable';
  }
  // Supabase's HTTP status is authoritative: ordinary invalid-password responses are not 429s.
  if (status === 429 || [
    'over_request_rate_limit',
    'over_email_send_rate_limit',
    'over_sms_send_rate_limit',
    'too_many_requests'
  ].includes(code)) {
    return 'rate_limited';
  }
  if (code === 'email_not_confirmed' || raw.includes('email not confirmed')) return 'email_not_confirmed';
  if (code === 'invalid_credentials' || raw.includes('invalid login credentials') || raw.includes('invalid email or password')) {
    return 'invalid_credentials';
  }
  if (['email_address_invalid', 'invalid_email', 'email_invalid'].includes(code) ||
      /invalid email|email address is invalid|email address is not valid/.test(message)) {
    return 'invalid_email';
  }
  if (code === 'missing_password' || /password (is )?required|missing password/.test(message)) {
    return 'missing_password';
  }
  if (code === 'password_mismatch' || /passwords? do not match|password mismatch/.test(message)) {
    return 'password_mismatch';
  }
  if (['user_already_exists', 'email_exists', 'user_already_registered'].includes(code) ||
      /already registered|user already exists/.test(message)) {
    // Keep signup responses from disclosing whether an email is registered.
    return 'signup_failed';
  }
  if (code === 'reauthentication_not_valid' || raw.includes('reauthentication_not_valid')) return 'reauth_invalid';
  if (code === 'reauthentication_needed' || raw.includes('reauthentication_needed')) return 'reauth_required';
  if (raw.includes('weak_password') || (message.includes('password') && (message.includes('least') || message.includes('weak')))) {
    return 'weak_password';
  }
  if (name === 'authretryablefetcherror' || error instanceof TypeError ||
      /failed to fetch|network|fetch error|connection|timed? out|timeout/.test(message)) {
    return 'network';
  }
  if (raw.includes('inactive')) return 'inactive';
  if (raw.includes('not configured')) return 'not_configured';
  return 'default';
}

/** Maps Supabase Auth errors to safe EN/HI messages; never returns raw server details. */
export function mapAuthError(error, lang = 'en') {
  const language = lang === 'hi' ? 'hi' : 'en';
  return AUTH_ERROR_MESSAGES[language][getAuthErrorKind(error)] || AUTH_ERROR_MESSAGES[language].default;
}
