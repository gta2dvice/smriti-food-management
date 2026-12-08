import test from 'node:test';
import assert from 'node:assert/strict';
import { getDemoMenuImage } from './demoMenuImages.js';

test('bundled photo fallbacks cover the seeded demo menu items', () => {
  const sampleMenuNames = [
    'Samosa', 'Veg Sandwich', 'Cheese Sandwich', 'Veg Burger', 'French Fries',
    'Masala Dosa', 'Idli Sambhar', 'Veg Momos', 'Maggi', 'Chole Bhature',
    'Paneer Roll', 'Tea', 'Coffee', 'Cold Coffee', 'Fresh Lime Soda',
    'Bottled Water', 'Veg Pulao', 'Dahi Puri'
  ];

  for (const name of sampleMenuNames) {
    assert.match(getDemoMenuImage(name), /^\/images\/menu\/.+\.jpg$/u, name);
  }
});

test('photo fallback lookup normalizes case and whitespace without guessing unknown dishes', () => {
  assert.equal(getDemoMenuImage('  fresh LIME soda '), '/images/menu/fresh-lime-soda.jpg');
  assert.equal(getDemoMenuImage('Unlisted dish'), null);
  assert.equal(getDemoMenuImage(null), null);
});
