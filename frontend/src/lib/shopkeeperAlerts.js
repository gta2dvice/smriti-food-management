function readFoodName(item, language) {
  const preferred = language === 'hi' ? item?.name_snapshot_hi : item?.name_snapshot_en;
  const fallback = language === 'hi' ? item?.name_snapshot_en : item?.name_snapshot_hi;
  return String(preferred || fallback || '').trim();
}

const ALERT_PREFERENCES_PREFIX = 'smriti_shopkeeper_alert_preferences_v1:';

export function readShopkeeperAlertPreferences(profileId) {
  if (!profileId) return null;
  try {
    const raw = window.localStorage.getItem(`${ALERT_PREFERENCES_PREFIX}${profileId}`);
    if (!raw) return null;
    const saved = JSON.parse(raw);
    if (typeof saved?.sound_enabled !== 'boolean' || typeof saved?.voice_enabled !== 'boolean') return null;
    return { sound_enabled: saved.sound_enabled, voice_enabled: saved.voice_enabled };
  } catch {
    return null;
  }
}

export function saveShopkeeperAlertPreferences(profileId, preferences) {
  if (!profileId) return false;
  try {
    window.localStorage.setItem(`${ALERT_PREFERENCES_PREFIX}${profileId}`, JSON.stringify({
      sound_enabled: Boolean(preferences?.soundEnabled),
      voice_enabled: Boolean(preferences?.voiceEnabled)
    }));
    return true;
  } catch {
    return false;
  }
}

export function readUnacceptedReminderPreference(profileId) {
  if (!profileId) return false;
  try {
    return window.localStorage.getItem(`smriti_shopkeeper_reminder_v1:${profileId}`) === 'on';
  } catch {
    return false;
  }
}

export function saveUnacceptedReminderPreference(profileId, enabled) {
  if (!profileId) return false;
  try {
    window.localStorage.setItem(`smriti_shopkeeper_reminder_v1:${profileId}`, enabled ? 'on' : 'off');
    return true;
  } catch {
    return false;
  }
}

export function buildOrderAnnouncement(order, language = 'en') {
  const tokenValue = String(order?.customer_token_number ?? '').replace(/^0+(?=\d)/, '');
  const token = /^\d+$/.test(tokenValue) && !/^0+$/.test(tokenValue) ? tokenValue : '';
  const items = (order?.order_items || [])
    .map((item) => {
      const name = readFoodName(item, language);
      const quantity = Number(item?.quantity);
      return name && Number.isFinite(quantity) && quantity > 0 ? `${quantity} ${name}` : null;
    })
    .filter(Boolean);

  if (!token || items.length === 0) return null;
  const itemText = items.join(language === 'hi' ? ' और ' : ', ');
  return language === 'hi'
    ? `नया ऑर्डर आया है। ऑर्डर नंबर ${token}। ${itemText}।`
    : `New order received. Order number ${token}. ${itemText}.`;
}

export function createAnnouncementQueue({ speak, onError } = {}) {
  const seenIds = new Set();
  const queuedIds = new Set();
  const pending = [];
  let speakingId = null;
  let stopped = false;
  let generation = 0;

  function runNext() {
    if (stopped || speakingId || pending.length === 0) return;
    const task = pending.shift();
    queuedIds.delete(task.id);
    speakingId = task.id;
    const taskGeneration = generation;
    let completed = false;
    const finish = (error = null) => {
      if (completed || taskGeneration !== generation) return;
      completed = true;
      if (error) onError?.(task, error);
      speakingId = null;
      runNext();
    };
    try {
      speak(task, finish);
    } catch (error) {
      finish(error);
    }
  }

  function add(id, text, locale, { replay = false } = {}) {
    if (stopped || !id || !text || (!replay && seenIds.has(id)) || queuedIds.has(id) || speakingId === id) return false;
    if (!replay) seenIds.add(id);
    const task = { id, text, locale };
    if (replay) pending.unshift(task);
    else pending.push(task);
    queuedIds.add(id);
    runNext();
    return true;
  }

  return {
    enqueue: (id, text, locale) => add(id, text, locale),
    replay: (id, text, locale) => add(id, text, locale, { replay: true }),
    clear() {
      generation += 1;
      pending.length = 0;
      queuedIds.clear();
      speakingId = null;
      stopped = false;
    },
    stop() {
      generation += 1;
      stopped = true;
      pending.length = 0;
      queuedIds.clear();
      speakingId = null;
    },
    get pendingCount() { return pending.length + Number(Boolean(speakingId)); }
  };
}
