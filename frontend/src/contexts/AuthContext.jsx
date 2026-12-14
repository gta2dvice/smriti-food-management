import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import i18n, { getSavedLanguage, saveLanguageLocally } from '../i18n/index.js';
import { supabase, supabaseConfigStatus } from '../lib/supabase.js';
import { ROLES, STAFF_ROLES } from '../lib/roles.js';
import { clearAuthReturnPath } from '../lib/authNavigation.js';
import { readShopkeeperAlertPreferences, saveShopkeeperAlertPreferences } from '../lib/shopkeeperAlerts.js';

const AuthContext = createContext(null);

async function isCurrentSession(expectedSession) {
  if (!supabase || !expectedSession?.access_token) return false;
  const { data, error } = await supabase.auth.getSession();
  return !error && data.session?.access_token === expectedSession.access_token;
}

export function AuthProvider({ children }) {
  const [session, setSession] = useState(null);
  const [profile, setProfile] = useState(null);
  const [preferences, setPreferences] = useState(null);
  const [staffAssignments, setStaffAssignments] = useState([]);
  const [loading, setLoading] = useState(Boolean(supabase));
  const [authNotice, setAuthNotice] = useState(null);

  const clearAuthState = useCallback(() => {
    setSession(null);
    setProfile(null);
    setPreferences(null);
    setStaffAssignments([]);
  }, []);

  /** Language is a device preference; keep it local so language switching never depends on profile-write access. */
  const changeAppLanguage = useCallback(
    async (nextLang) => {
      const normalized = saveLanguageLocally(nextLang);
      await i18n.changeLanguage(normalized);
      setPreferences((prev) => (prev ? { ...prev, language: normalized } : prev));

      return normalized;
    },
    []
  );

  const setSoundPreference = useCallback(async (nextSound) => {
    setPreferences((prev) => ({
      language: prev?.language || i18n.language || 'en',
      voice_enabled: prev?.voice_enabled ?? false,
      sound_enabled: Boolean(nextSound)
    }));

    if (supabase && session?.user?.id) {
      const { error } = await supabase
        .from('user_preferences')
        .upsert(
          { user_id: session.user.id, sound_enabled: Boolean(nextSound) },
          { onConflict: 'user_id' }
        );
      return { error };
    }
    return { error: null };
  }, [session?.user?.id]);

  const setAlertPreferences = useCallback(async ({ soundEnabled, voiceEnabled }) => {
    const next = {
      sound_enabled: Boolean(soundEnabled),
      voice_enabled: Boolean(voiceEnabled)
    };
    const userId = session?.user?.id;
    if (!saveShopkeeperAlertPreferences(userId, {
      soundEnabled: next.sound_enabled,
      voiceEnabled: next.voice_enabled
    })) {
      return { error: new Error('Shopkeeper alert preferences could not be saved on this device.') };
    }
    setPreferences((prev) => ({
      language: prev?.language || i18n.language || 'en',
      ...prev,
      ...next
    }));
    return { error: null };
  }, [session?.user?.id]);

  /**
   * Loads authoritative user profile, preferences, and staff assignments from PostgreSQL.
   * Never trusts JWT user_metadata for role or shop permissions.
   */
  const loadAuthoritativeAccount = useCallback(
    async (activeSession) => {
      if (!supabase || !activeSession?.user) {
        clearAuthState();
        return { profile: null, staffAssignments: [], error: { code: 'SESSION_UNAVAILABLE' } };
      }

      const uid = activeSession.user.id;
      const sessionIsCurrent = () => isCurrentSession(activeSession);
      const staleSessionResult = () => ({
        profile: null,
        staffAssignments: [],
        error: { code: 'SESSION_CHANGED' },
        stale: true
      });

      let { data: userRow, error: userErr } = await supabase
        .from('users')
        .select('id, full_name, phone, email, role, is_active, created_at')
        .eq('id', uid)
        .maybeSingle();

      if (!userErr && !userRow) {
        if (!(await sessionIsCurrent())) return staleSessionResult();
        const ensured = await supabase.rpc('ensure_my_profile');
        if (!ensured.error && ensured.data) {
          userRow = ensured.data;
        } else {
          userErr = ensured.error;
        }
      }

      if (userErr || userRow?.id !== uid || !Object.values(ROLES).includes(userRow.role)) {
        if (!(await sessionIsCurrent())) return staleSessionResult();
        const code = userErr?.code === '42501' || userErr?.status === 403
          ? 'PROFILE_ACCESS_FAILED' : 'PROFILE_LOAD_FAILED';
        clearAuthState();
        setAuthNotice(code);
        return {
          profile: null,
          staffAssignments: [],
          error: { code }
        };
      }

      if (!userRow.is_active) {
        if (!(await sessionIsCurrent())) return staleSessionResult();
        await supabase.auth.signOut();
        clearAuthState();
        setAuthNotice('ACCOUNT_INACTIVE');
        return { profile: null, staffAssignments: [], error: new Error('Account inactive.') };
      }

      const { data: prefsRow } = await supabase
        .from('user_preferences')
        .select('language, sound_enabled, voice_enabled')
        .eq('user_id', uid)
        .maybeSingle();

      // Keep the device language choice in sync with the account preference.
      const deviceLang = getSavedLanguage();
      const effectivePrefs = {
        ...(prefsRow || { language: 'en', sound_enabled: true, voice_enabled: false }),
        ...(readShopkeeperAlertPreferences(uid) || {})
      };

      if (deviceLang && effectivePrefs.language !== deviceLang) {
        effectivePrefs.language = deviceLang;
      } else if (!deviceLang && effectivePrefs.language) {
        saveLanguageLocally(effectivePrefs.language);
        await i18n.changeLanguage(effectivePrefs.language);
      }

      let staffRows = [];
      if (STAFF_ROLES.has(userRow.role)) {
        const { data: assigned, error: assignmentError } = await supabase
          .from('shop_staff')
          .select('id, shop_id, counter_id, staff_role, is_authorized, shops(id, code, name_en, name_hi)')
          .eq('user_id', uid);
        if (assignmentError) {
          if (!(await sessionIsCurrent())) return staleSessionResult();
          clearAuthState();
          setAuthNotice('PROFILE_LOAD_FAILED');
          return { profile: null, staffAssignments: [], error: { code: 'PROFILE_LOAD_FAILED' } };
        }
        staffRows = assigned || [];
      }

      if (!(await sessionIsCurrent())) return staleSessionResult();

      setSession(activeSession);
      setProfile(userRow);
      setPreferences(effectivePrefs);
      setStaffAssignments(staffRows);
      setAuthNotice(null);
      return { profile: userRow, staffAssignments: staffRows, error: null };
    },
    [clearAuthState]
  );

  useEffect(() => {
    if (!supabase) {
      setLoading(false);
      return undefined;
    }

    let mounted = true;

    async function bootstrap() {
      const { data, error } = await supabase.auth.getSession();
      if (!mounted) return;
      if (error || !data.session) {
        clearAuthState();
        if (error) setAuthNotice('SESSION_UNAVAILABLE');
        setLoading(false);
        return;
      }
      await loadAuthoritativeAccount(data.session);
      if (mounted) setLoading(false);
    }

    bootstrap();

    let accountRefreshTimer;
    const { data: subscription } = supabase.auth.onAuthStateChange((event, nextSession) => {
      if (!mounted) return;
      window.clearTimeout(accountRefreshTimer);
      if (event === 'SIGNED_OUT' || !nextSession) {
        clearAuthState();
        setLoading(false);
        return;
      }
      if (event === 'SIGNED_IN' || event === 'TOKEN_REFRESHED' || event === 'USER_UPDATED' || event === 'PASSWORD_RECOVERY') {
        // Supabase holds its auth lock during this callback. Account loading
        // calls getSession, so start it after the callback releases the lock.
        accountRefreshTimer = window.setTimeout(async () => {
          const current = await isCurrentSession(nextSession);
          if (!mounted || !current) return;
          await loadAuthoritativeAccount(nextSession);
          if (mounted) setLoading(false);
        }, 0);
      }
    });

    return () => {
      mounted = false;
      window.clearTimeout(accountRefreshTimer);
      subscription?.subscription?.unsubscribe();
    };
  }, [clearAuthState, loadAuthoritativeAccount]);

  async function signIn(email, password) {
    if (!supabase) {
      return { error: new Error('Supabase is not configured.') };
    }
    setAuthNotice(null);
    const { data, error } = await supabase.auth.signInWithPassword({
      email: email.trim(),
      password
    });
    if (error) return { error };
    if (!data.session) {
      return {
        data,
        profile: null,
        staffAssignments: [],
        error: { code: 'SESSION_UNAVAILABLE' }
      };
    }
    const account = await loadAuthoritativeAccount(data.session);
    return { data, ...account };
  }

  async function requestPasswordReset(email) {
    if (!supabase) return { error: new Error('Supabase is not configured.') };
    const redirectTo = new URL('/auth/update-password', window.location.origin).toString();
    return supabase.auth.resetPasswordForEmail(email.trim(), { redirectTo });
  }

  async function updatePassword(password, nonce = null) {
    if (!supabase) return { error: new Error('Supabase is not configured.') };
    return supabase.auth.updateUser({ password, ...(nonce ? { nonce } : {}) });
  }

  async function updateEmail(email, nonce = null) {
    if (!supabase) return { error: new Error('Supabase is not configured.') };
    if (!session || !(await isCurrentSession(session))) {
      return { error: new Error('Authentication session unavailable.') };
    }
    const redirectTo = new URL('/student/profile', window.location.origin).toString();
    return supabase.auth.updateUser(
      { email: email.trim().toLowerCase(), ...(nonce ? { nonce } : {}) },
      { emailRedirectTo: redirectTo }
    );
  }

  async function sendReauthenticationCode() {
    if (!supabase) return { error: new Error('Supabase is not configured.') };
    if (!session || !(await isCurrentSession(session))) {
      return { error: new Error('Authentication session unavailable.') };
    }
    return supabase.auth.reauthenticate();
  }

  /**
   * Student self-registration. Never sends or sets a role; backend trigger forces STUDENT.
   */
  async function signUpStudent({ fullName, email, phone, password, language }) {
    if (!supabase) {
      return { error: new Error('Supabase is not configured.') };
    }
    setAuthNotice(null);
    const chosenLang = (language || i18n.language) === 'hi' ? 'hi' : 'en';
    const { data, error } = await supabase.auth.signUp({
      email: email.trim(),
      password,
      options: {
        data: {
          full_name: fullName.trim(),
          phone: phone?.trim() || null,
          language: chosenLang
        }
      }
    });
    return { data, error };
  }

  async function signOut(expectedSession = null) {
    if (!supabase) return { error: new Error('Supabase is not configured.') };
    if (expectedSession && !(await isCurrentSession(expectedSession))) {
      return { error: null, stale: true };
    }
    const { error } = await supabase.auth.signOut();
    if (error) return { error };
    clearAuthReturnPath();
    clearAuthState();
    setAuthNotice(null);
    return { error: null };
  }

  async function refreshSession() {
    if (!supabase) return { error: new Error('Supabase is not configured.') };
    const { data, error } = await supabase.auth.refreshSession();
    if (error || !data.session) {
      clearAuthState();
      setAuthNotice('SESSION_EXPIRED');
      return { error: error || new Error('Session expired.') };
    }
    await loadAuthoritativeAccount(data.session);
    return { data };
  }

  async function refreshProfile() {
    if (!session) return;
    await loadAuthoritativeAccount(session);
  }

  const value = {
    isConfigured: supabaseConfigStatus.isConfigured,
    loading,
    session,
    user: session?.user ?? null,
    profile,
    preferences,
    staffAssignments,
    authNotice,
    signIn,
    requestPasswordReset,
    updatePassword,
    updateEmail,
    sendReauthenticationCode,
    isCurrentSession,
    signUpStudent,
    signOut,
    refreshSession,
    refreshProfile,
    changeAppLanguage,
    setSoundPreference,
    setAlertPreferences
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used within AuthProvider');
  }
  return ctx;
}
