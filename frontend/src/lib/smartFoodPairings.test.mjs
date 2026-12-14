import test from 'node:test';
import assert from 'node:assert/strict';
import { getSmartFoodPairings } from './smartFoodPairings.js';

const menu = [
  { id: 'sandwich', name_en: 'Veg Sandwich', price_paise: 7000, is_available: true, is_vegetarian: true },
  { id: 'tea', name_en: 'Tea', price_paise: 1500, is_available: true, is_vegetarian: true },
  { id: 'water', name_en: 'Bottled Water', price_paise: 2000, is_available: true },
  { id: 'sold-tea', name_en: 'Coffee', price_paise: 2500, is_available: false }
];

test('pairing suggestions use available real items and current combined prices', () => {
  assert.deepEqual(getSmartFoodPairings(menu, [menu[0]], []).map(({ item, combinedPricePaise }) => [item.id, combinedPricePaise]), [['tea', 8500], ['water', 9000]]);
});

test('pairings omit suggestions already in the cart and respect known dietary preferences', () => {
  const thali = { id: 'thali', name_en: 'Veg Thali', price_paise: 15000, is_available: true, is_vegetarian: true };
  const nonVeg = { id: 'nonveg', name_en: 'Chicken Cutlet', price_paise: 4000, is_available: true, is_vegetarian: false };
  assert.deepEqual(getSmartFoodPairings([...menu, nonVeg], [thali], [menu[1], menu[2]]), []);
});

test('pairing suggestions never invent an unclassified combination', () => {
  const unknown = { id: 'other', name_en: 'Special Plate', price_paise: 3000, is_available: true };
  assert.deepEqual(getSmartFoodPairings([unknown, ...menu], [unknown], []), []);
});
