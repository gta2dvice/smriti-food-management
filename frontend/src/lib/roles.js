export const ROLES = Object.freeze({
  SUPER_ADMIN: 'SUPER_ADMIN',
  SHOPKEEPER: 'SHOPKEEPER',
  KITCHEN_STAFF: 'KITCHEN_STAFF',
  STUDENT: 'STUDENT'
});

export const STAFF_ROLES = new Set([ROLES.SHOPKEEPER, ROLES.KITCHEN_STAFF]);

const PORTAL_ACCESS_RULES = Object.freeze({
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

/**
 * Maps Supabase Auth / server error messages to safe EN/HI user messages.
 */
export function mapAuthError(error, lang = 'en') {
  const raw = (error?.message || error?.code || '').toLowerCase();

  const messages = {
    en: {
      invalid_credentials: 'Invalid email or password. Please check and try again.',
      email_not_confirmed: 'Please verify your email address before signing in.',
      already_registered: 'An account with this email already exists.',
      weak_password: 'Password must be at least 8 characters long.',
      reauth_required: 'For security, verify your identity before continuing.',
      reauth_invalid: 'The verification code is invalid or expired. Request a new code and try again.',
      rate_limited: 'Too many attempts. Please wait a moment and try again.',
      network: 'Network error while reaching authentication service.',
      inactive: 'Your account has been deactivated. Contact the administrator.',
      not_configured: 'The sign-in service is not configured yet. Please contact support.',
      default: 'Authentication failed. Please try again.'
    },
    hi: {
      invalid_credentials: 'ईमेल या पासवर्ड गलत है। कृपया जांच कर पुनः प्रयास करें।',
      email_not_confirmed: 'साइन इन करने से पहले कृपया अपना ईमेल सत्यापित करें।',
      already_registered: 'इस ईमेल से पहले से एक खाता मौजूद है।',
      weak_password: 'पासवर्ड कम से कम 8 अक्षरों का होना चाहिए।',
      reauth_required: 'सुरक्षा के लिए आगे बढ़ने से पहले अपनी पहचान सत्यापित करें।',
      reauth_invalid: 'सत्यापन कोड अमान्य है या इसकी अवधि समाप्त हो गई है। नया कोड मंगाकर फिर प्रयास करें।',
      rate_limited: 'बहुत अधिक प्रयास हुए। कृपया थोड़ी देर बाद पुनः प्रयास करें।',
      network: 'प्रमाणीकरण सेवा से जुड़ने में नेटवर्क त्रुटि हुई।',
      inactive: 'आपका खाता निष्क्रिय कर दिया गया है। व्यवस्थापक से संपर्क करें।',
      not_configured: 'साइन-इन सेवा अभी उपलब्ध नहीं है। कृपया सहायता से संपर्क करें।',
      default: 'प्रमाणीकरण विफल रहा। कृपया पुनः प्रयास करें।'
    }
  };

  const t = messages[lang === 'hi' ? 'hi' : 'en'];

  if (raw.includes('invalid login credentials') || raw.includes('invalid_credentials')) {
    return t.invalid_credentials;
  }
  if (raw.includes('email not confirmed')) {
    return t.email_not_confirmed;
  }
  if (raw.includes('already registered') || raw.includes('user already exists')) {
    return t.already_registered;
  }
  if (raw.includes('reauthentication_not_valid')) {
    return t.reauth_invalid;
  }
  if (raw.includes('reauthentication_needed')) {
    return t.reauth_required;
  }
  if (raw.includes('password') && (raw.includes('least') || raw.includes('weak'))) {
    return t.weak_password;
  }
  if (raw.includes('rate limit') || raw.includes('too many')) {
    return t.rate_limited;
  }
  if (raw.includes('fetch') || raw.includes('network')) {
    return t.network;
  }
  if (raw.includes('inactive')) {
    return t.inactive;
  }
  if (raw.includes('not configured')) {
    return t.not_configured;
  }

  return t.default;
}
