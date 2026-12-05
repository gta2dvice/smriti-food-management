import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import i18n, { getSavedLanguage, saveLanguageLocally } from '../i18n/index.js';
import { supabase, supabaseConfigStatus } from '../lib/supabase.js';
import { STAFF_ROLES } from '../lib/roles.js';

const AuthContext = createContext(null);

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

  /**
   * Persists language choice locally and syncs to user_preferences when signed in.
   */
  const changeAppLanguage = useCallback(
    async (nextLang) => {
      const normalized = saveLanguageLocally(nextLang);
      await i18n.changeLanguage(normalized);
      setPreferences((prev) => (prev ? { ...prev, language: normalized } : prev));

      if (supabase && session?.user?.id) {
        await supabase
          .from('user_preferences')
          .upsert({ user_id: session.user.id, language: normalized }, { onConflict: 'user_id' });
      }
      return normalized;
    },
    [session?.user?.id]
  );

  const toggleSoundPreference = useCallback(async () => {
    const nextSound = !(preferences?.sound_enabled ?? true);
    setPreferences((prev) => ({
      language: prev?.language || i18n.language || 'en',
      voice_enabled: prev?.voice_enabled ?? false,
      sound_enabled: nextSound
    }));

    if (supabase && session?.user?.id) {
      await supabase
        .from('user_preferences')
        .upsert(
          { user_id: session.user.id, sound_enabled: nextSound },
          { onConflict: 'user_id' }
        );
    }
  }, [preferences?.sound_enabled, session?.user?.id]);

  /**
   * Loads authoritative user profile, preferences, and staff assignments from PostgreSQL.
   * Never trusts JWT user_metadata for role or shop permissions.
   */
  const loadAuthoritativeAccount = useCallback(
    async (activeSession) => {
      if (!supabase || !activeSession?.user) {
        clearAuthState();
        return;
      }

      const uid = activeSession.user.id;

      let { data: userRow, error: userErr } = await supabase
        .from('users')
        .select('id, full_name, phone, email, role, is_active, created_at')
        .eq('id', uid)
        .maybeSingle();

      if (!userErr && !userRow) {
        const ensured = await supabase.rpc('ensure_my_profile');
        if (!ensured.error && ensured.data) {
          userRow = ensured.data;
        } else {
          userErr = ensured.error;
        }
      }

      if (userErr || !userRow) {
        clearAuthState();
        setAuthNotice('PROFILE_LOAD_FAILED');
        return;
      }

      if (!userRow.is_active) {
        await supabase.auth.signOut();
        clearAuthState();
        setAuthNotice('ACCOUNT_INACTIVE');
        return;
      }

      const { data: prefsRow } = await supabase
        .from('user_preferences')
        .select('language, sound_enabled, voice_enabled')
        .eq('user_id', uid)
        .maybeSingle();

      // Sync language: if device has explicit onboarding selection, persist to DB;
      // otherwise adopt DB preference on a fresh device.
      const deviceLang = getSavedLanguage();
      const effectivePrefs = prefsRow || { language: 'en', sound_enabled: true, voice_enabled: false };

      if (deviceLang && effectivePrefs.language !== deviceLang) {
        await supabase
          .from('user_preferences')
          .upsert({ user_id: uid, language: deviceLang }, { onConflict: 'user_id' });
        effectivePrefs.language = deviceLang;
      } else if (!deviceLang && effectivePrefs.language) {
        saveLanguageLocally(effectivePrefs.language);
        await i18n.changeLanguage(effectivePrefs.language);
      }

      let staffRows = [];
      if (STAFF_ROLES.has(userRow.role)) {
        const { data: assigned } = await supabase
          .from('shop_staff')
          .select('id, shop_id, counter_id, staff_role, is_authorized, shops(id, code, name_en, name_hi)')
          .eq('user_id', uid);
        staffRows = assigned || [];
      }

      setSession(activeSession);
      setProfile(userRow);
      setPreferences(effectivePrefs);
      setStaffAssignments(staffRows);
      setAuthNotice(null);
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
        setLoading(false);
        return;
      }
      await loadAuthoritativeAccount(data.session);
      if (mounted) setLoading(false);
    }

    bootstrap();

    const { data: subscription } = supabase.auth.onAuthStateChange(async (event, nextSession) => {
      if (!mounted) return;
      if (event === 'SIGNED_OUT' || !nextSession) {
        clearAuthState();
        setLoading(false);
        return;
      }
      if (event === 'SIGNED_IN' || event === 'TOKEN_REFRESHED' || event === 'USER_UPDATED') {
        await loadAuthoritativeAccount(nextSession);
        if (mounted) setLoading(false);
      }
    });

    return () => {
      mounted = false;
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
    if (data.session) {
      await loadAuthoritativeAccount(data.session);
    }
    return { data };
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

  async function signOut() {
    if (!supabase) return;
    await supabase.auth.signOut();
    clearAuthState();
    setAuthNotice(null);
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
    signUpStudent,
    signOut,
    refreshSession,
    refreshProfile,
    changeAppLanguage,
    toggleSoundPreference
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
