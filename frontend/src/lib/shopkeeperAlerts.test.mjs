import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildOrderAnnouncement,
  createAnnouncementQueue,
  readShopkeeperAlertPreferences,
  saveShopkeeperAlertPreferences
} from './shopkeeperAlerts.js';

const sampleOrder = {
  id: 'internal-1',
  customer_token_number: 7,
  customer_name_snapshot: 'Private Student',
  order_items: [
    { quantity: 2, name_snapshot_en: 'Chole Bhature', name_snapshot_hi: 'छोले भटूरे' },
    { quantity: 1, name_snapshot_en: 'Cold Coffee', name_snapshot_hi: null }
  ]
};

test('announcements use token and item snapshots only, with Hindi fallback to English', () => {
  assert.equal(buildOrderAnnouncement(sampleOrder), 'New order received. Order number 7. 2 Chole Bhature, 1 Cold Coffee.');
  assert.equal(buildOrderAnnouncement(sampleOrder, 'hi'), 'नया ऑर्डर आया है। ऑर्डर नंबर 7। 2 छोले भटूरे और 1 Cold Coffee।');
  assert.equal(buildOrderAnnouncement({ ...sampleOrder, customer_token_number: null }), null);
  assert.equal(buildOrderAnnouncement({ ...sampleOrder, order_items: [] }), null);
  assert.equal(buildOrderAnnouncement(sampleOrder).includes('Private Student'), false);
});

test('shopkeeper alert preferences persist per account on this device', () => {
  const previousWindow = globalThis.window;
  const values = new Map();
  globalThis.window = {
    localStorage: {
      getItem: (key) => values.get(key) ?? null,
      setItem: (key, value) => values.set(key, value)
    }
  };

  try {
    assert.equal(readShopkeeperAlertPreferences('profile-a'), null);
    assert.equal(saveShopkeeperAlertPreferences('profile-a', { soundEnabled: false, voiceEnabled: true }), true);
    assert.deepEqual(readShopkeeperAlertPreferences('profile-a'), { sound_enabled: false, voice_enabled: true });
    assert.equal(readShopkeeperAlertPreferences('profile-b'), null);
  } finally {
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
  }
});

test('voice queue serializes arrivals and deduplicates stable internal ids', () => {
  const calls = [];
  const finishers = [];
  const queue = createAnnouncementQueue({ speak: (task, finish) => { calls.push(task.id); finishers.push(finish); } });
  assert.equal(queue.enqueue('internal-1', 'first', 'en-IN'), true);
  assert.equal(queue.enqueue('internal-2', 'second', 'en-IN'), true);
  assert.equal(queue.enqueue('internal-1', 'duplicate', 'en-IN'), false);
  assert.deepEqual(calls, ['internal-1']);
  finishers[0]();
  assert.deepEqual(calls, ['internal-1', 'internal-2']);
  finishers[1]();
  assert.equal(queue.pendingCount, 0);
});

test('mute clears queued announcements and explicit replay remains available once', () => {
  const calls = [];
  const finishers = [];
  const queue = createAnnouncementQueue({ speak: (task, finish) => { calls.push(task.id); finishers.push(finish); } });
  queue.enqueue('one', 'first', 'en-IN');
  queue.enqueue('two', 'second', 'en-IN');
  queue.clear();
  finishers[0]();
  assert.deepEqual(calls, ['one']);
  assert.equal(queue.replay('one', 'replay', 'en-IN'), true);
  assert.deepEqual(calls, ['one', 'one']);
  assert.equal(queue.replay('one', 'duplicate replay', 'en-IN'), false);
  finishers[1]();
  assert.equal(queue.pendingCount, 0);
});
