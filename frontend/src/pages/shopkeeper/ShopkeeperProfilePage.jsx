import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate, useOutletContext } from 'react-router-dom';
import { useAuth } from '../../contexts/AuthContext.jsx';
import { getLocalizedText } from '../../i18n/localizedContent.js';
import { supabase } from '../../lib/supabase.js';
import { readUnacceptedReminderPreference, saveUnacceptedReminderPreference } from '../../lib/shopkeeperAlerts.js';

export default function ShopkeeperProfilePage() {
  const { t, i18n } = useTranslation(['shopkeeper', 'auth', 'common']);
  const { profile, staffAssignments, refreshProfile, signOut, preferences, setAlertPreferences } = useAuth();
  const { activeAssignment, testAlertSound, stopOrderAlerts } = useOutletContext();
  const navigate = useNavigate();
  const [fullName, setFullName] = useState(profile?.full_name || '');
  const [phone, setPhone] = useState(profile?.phone || '');
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [message, setMessage] = useState(null);
  const [reminderEnabled, setReminderEnabled] = useState(false);
  const soundEnabled = Boolean(preferences?.sound_enabled);
  const voiceEnabled = Boolean(preferences?.voice_enabled);
  const alertMode = voiceEnabled ? (soundEnabled ? 'BOTH' : 'VOICE') : (soundEnabled ? 'BELL' : 'SILENT');

  useEffect(() => {
    setFullName(profile?.full_name || '');
    setPhone(profile?.phone || '');
  }, [profile]);

  useEffect(() => {
    setReminderEnabled(readUnacceptedReminderPreference(profile?.id));
  }, [profile?.id]);

  async function handleSave(event) {
    event.preventDefault();
    if (!supabase || !profile?.id) return;
    setSaving(true);
    setMessage(null);
    try {
      const { error } = await supabase
        .from('users')
        .update({ full_name: fullName.trim(), phone: phone.trim() || null })
        .eq('id', profile.id);
      if (error) throw error;
      await refreshProfile();
      setEditing(false);
      setMessage({ ok: true, key: 'shopkeeper:profile.saveSuccess' });
    } catch {
      setMessage({ ok: false, key: 'shopkeeper:profile.saveError' });
    } finally {
      setSaving(false);
    }
  }

  async function handleSignOut() {
    if (signingOut) return;
    setSigningOut(true);
    setMessage(null);
    try {
      stopOrderAlerts?.();
      const { error } = await signOut();
      if (error) {
        setMessage({ ok: false, key: 'shopkeeper:profile.signOutError' });
        setSigningOut(false);
        return;
      }
      navigate('/shopkeeper', { replace: true });
    } catch {
      setMessage({ ok: false, key: 'shopkeeper:profile.signOutError' });
      setSigningOut(false);
    }
  }

  async function handleAlertModeChange(event) {
    const mode = event.target.value;
    const sound = mode === 'BELL' || mode === 'BOTH';
    const voice = mode === 'VOICE' || mode === 'BOTH';
    setMessage(null);
    const { error } = await setAlertPreferences({ soundEnabled: sound, voiceEnabled: voice });
    if (error) setMessage({ ok: false, key: 'shopkeeper:actions.preferenceSaveError' });
    else setMessage({ ok: true, key: 'shopkeeper:profile.alertsSaved' });
  }

  const assignedShops = staffAssignments.filter((assignment) => assignment.is_authorized);
  const assignedShopName = getLocalizedText(activeAssignment?.shops, 'name_en', 'name_hi', i18n.language);

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <header>
        <p className="text-sm font-semibold text-emerald-800">{t('shopkeeper:title')}</p>
        <h1 className="mt-1 text-2xl font-bold text-stone-950">{t('shopkeeper:profile.title')}</h1>
      </header>

      {message && (
        <div role={message.ok ? 'status' : 'alert'} className={`rounded-lg border px-4 py-3 text-sm font-medium ${
          message.ok ? 'border-emerald-200 bg-emerald-50 text-emerald-900' : 'border-red-200 bg-red-50 text-red-900'
        }`}>
          {t(message.key)}
        </div>
      )}

      <section className="rounded-xl border border-stone-200 bg-white p-5 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold text-stone-950">{t('shopkeeper:profile.accountDetails')}</h2>
            <p className="mt-1 text-sm leading-6 text-stone-600">{t('shopkeeper:profile.editableDetails')}</p>
          </div>
          {!editing && (
            <button type="button" onClick={() => setEditing(true)} className="min-h-11 rounded-lg border border-stone-300 px-4 py-2 text-sm font-semibold text-stone-800 hover:bg-stone-50">
              {t('shopkeeper:profile.edit')}
            </button>
          )}
        </div>

        {editing ? (
          <form onSubmit={handleSave} className="mt-5 space-y-4">
            <div>
              <label htmlFor="shopkeeper-profile-name" className="block text-sm font-semibold text-stone-700">{t('auth:fullNameLabel')}</label>
              <input id="shopkeeper-profile-name" required minLength={2} maxLength={120} value={fullName} onChange={(event) => setFullName(event.target.value)} className="mt-1 min-h-11 w-full rounded-lg border border-stone-300 px-3.5 py-2.5 text-base" />
            </div>
            <div>
              <label htmlFor="shopkeeper-profile-phone" className="block text-sm font-semibold text-stone-700">{t('shopkeeper:profile.phone')}</label>
              <input id="shopkeeper-profile-phone" type="tel" maxLength={32} value={phone} onChange={(event) => setPhone(event.target.value)} className="mt-1 min-h-11 w-full rounded-lg border border-stone-300 px-3.5 py-2.5 text-base" />
            </div>
            <p className="text-sm leading-6 text-stone-600">{t('shopkeeper:profile.accessManagedByAdmin')}</p>
            <div className="flex flex-wrap gap-3">
              <button type="submit" disabled={saving || fullName.trim().length < 2} className="min-h-11 rounded-lg bg-emerald-800 px-5 py-2.5 text-sm font-bold text-white hover:bg-emerald-900 disabled:opacity-50">
                {saving ? t('common:saving') : t('common:save')}
              </button>
              <button type="button" disabled={saving} onClick={() => { setFullName(profile?.full_name || ''); setPhone(profile?.phone || ''); setEditing(false); }} className="min-h-11 rounded-lg border border-stone-300 px-5 py-2.5 text-sm font-semibold text-stone-800 hover:bg-stone-50">
                {t('common:cancel')}
              </button>
            </div>
          </form>
        ) : (
          <dl className="mt-5 grid gap-3 sm:grid-cols-2">
            <ProfileValue label={t('auth:fullNameLabel')} value={profile?.full_name} />
            <ProfileValue label={t('auth:emailLabel')} value={profile?.email} />
            <ProfileValue label={t('shopkeeper:profile.phone')} value={profile?.phone || t('shopkeeper:profile.notProvided')} />
            <ProfileValue label={t('shopkeeper:profile.assignedShop')} value={assignedShopName || t('shopkeeper:profile.noAssignedShop')} />
          </dl>
        )}
        {assignedShops.length > 1 && (
          <p className="mt-3 text-sm leading-6 text-stone-600">{t('shopkeeper:profile.multipleAssignedShops', { count: assignedShops.length })}</p>
        )}
      </section>

      <section className="rounded-xl border border-stone-200 bg-white p-5 sm:p-6">
        <h2 className="text-lg font-bold text-stone-950">{t('shopkeeper:profile.alertPreferences')}</h2>
        <p className="mt-1 text-sm leading-6 text-stone-600">{t('shopkeeper:profile.alertDescription')}</p>
        <fieldset className="mt-4">
          <legend className="text-sm font-bold text-stone-800">{t('shopkeeper:profile.alertMode')}</legend>
          <div className="mt-2 grid gap-2 sm:grid-cols-2">
            {['VOICE', 'BELL', 'BOTH', 'SILENT'].map((mode) => (
              <label key={mode} className={`flex min-h-12 cursor-pointer items-center gap-3 rounded-lg border px-3 py-2 text-sm font-semibold ${alertMode === mode ? 'border-emerald-800 bg-emerald-50 text-emerald-950' : 'border-stone-300 text-stone-800 hover:bg-stone-50'}`}>
                <input type="radio" name="shopkeeper-alert-mode" value={mode} checked={alertMode === mode} onChange={handleAlertModeChange} className="h-4 w-4 accent-emerald-800" />
                {t(`shopkeeper:profile.alertModes.${mode.toLowerCase()}`)}
              </label>
            ))}
          </div>
        </fieldset>
        <div className="mt-4 flex flex-wrap gap-3">
          <button type="button" onClick={testAlertSound} className="min-h-12 rounded-lg bg-emerald-800 px-5 py-2.5 text-base font-bold text-white hover:bg-emerald-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-700 focus-visible:ring-offset-2">
            {t('shopkeeper:actions.testAlert')}
          </button>
          <span className="self-center text-sm font-medium text-stone-700">{t(`shopkeeper:profile.alertModes.${alertMode.toLowerCase()}`)}</span>
        </div>
        {alertMode === 'SILENT' && <p className="mt-3 text-sm leading-6 text-stone-600">{t('shopkeeper:profile.alertsSilent')}</p>}
      </section>

      <section className="rounded-xl border border-stone-200 bg-white p-5 sm:p-6">
        <h2 className="text-lg font-bold text-stone-950">{t('shopkeeper:profile.reminderTitle')}</h2>
        <p className="mt-1 text-sm leading-6 text-stone-600">{t('shopkeeper:profile.reminderDescription')}</p>
        <label className="mt-4 flex min-h-12 cursor-pointer items-center gap-3 text-base font-semibold text-stone-900">
          <input type="checkbox" checked={reminderEnabled} onChange={(event) => {
            const enabled = event.target.checked;
            saveUnacceptedReminderPreference(profile?.id, enabled);
            setReminderEnabled(enabled);
            window.dispatchEvent(new window.CustomEvent('smriti:shopkeeper-reminder-change', { detail: { profileId: profile?.id, enabled } }));
          }} className="h-5 w-5 accent-emerald-800" />
          {t('shopkeeper:profile.reminderToggle')}
        </label>
      </section>

      <section className="rounded-xl border border-stone-200 bg-white p-5 sm:p-6">
        <h2 className="text-lg font-bold text-stone-950">{t('shopkeeper:training.title')}</h2>
        <p className="mt-1 text-sm leading-6 text-stone-600">{t('shopkeeper:training.description')}</p>
        <button type="button" onClick={() => navigate('/shopkeeper?training=1')} className="mt-4 min-h-12 rounded-lg border border-stone-300 px-5 py-2.5 text-base font-bold text-stone-800 hover:bg-stone-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-700">{t('shopkeeper:training.reopen')}</button>
      </section>

      <section className="rounded-xl border border-red-200 bg-white p-5 sm:p-6">
        <h2 className="text-lg font-bold text-stone-950">{t('shopkeeper:profile.signOutTitle')}</h2>
        <p className="mt-1 text-sm leading-6 text-stone-600">{t('shopkeeper:profile.signOutDescription')}</p>
        <button type="button" disabled={signingOut} onClick={handleSignOut} className="mt-4 min-h-12 rounded-lg border border-red-300 bg-white px-5 py-2.5 text-sm font-bold text-red-800 hover:bg-red-50 disabled:opacity-60">
          {signingOut ? t('shopkeeper:profile.signingOut') : t('common:signOut')}
        </button>
      </section>
    </div>
  );
}

function ProfileValue({ label, value }) {
  return (
    <div className="min-w-0 rounded-lg bg-stone-50 p-3">
      <dt className="text-sm font-medium text-stone-600">{label}</dt>
      <dd className="mt-1 break-words text-base font-semibold text-stone-950">{value || '—'}</dd>
    </div>
  );
}
