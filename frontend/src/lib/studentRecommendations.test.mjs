import test from 'node:test';
import assert from 'node:assert/strict';
import { getBudgetCombinations, getPreparationEstimate, getQuickBreakRecommendations } from './studentRecommendations.js';

const menu = [
  { id: 'tea', name_en: 'Tea', price_paise: 1000, is_available: true, estimated_prep_minutes: 3 },
  { id: 'snack', name_en: 'Samosa', price_paise: 1500, is_available: true, estimated_prep_minutes: 5 },
  { id: 'meal', name_en: 'Meal', price_paise: 6000, is_available: true, estimated_prep_minutes: 14 },
  { id: 'sold', name_en: 'Sold', price_paise: 500, is_available: false, estimated_prep_minutes: 2 }
];

test('QuickBreak filters on configured dish prep and queue range without guessing missing data', () => {
  const workload = { wait_min_minutes: 3, wait_max_minutes: 5, estimate_available: true };
  assert.equal(getPreparationEstimate(menu[0], workload).max, 8);
  assert.deepEqual(getQuickBreakRecommendations(menu, 10, workload).map((item) => item.id), ['tea', 'snack']);
  assert.deepEqual(getQuickBreakRecommendations([{ ...menu[0], estimated_prep_minutes: null }], 5, workload), []);
});

test('budget combinations use actual current prices, availability, and remaining cart budget', () => {
  const combinations = getBudgetCombinations(menu, 3000, { cartTotalPaise: 500 });
  assert.deepEqual(combinations[0].items.map((item) => item.id), ['tea', 'snack']);
  assert.equal(combinations.some((group) => group.items.some((item) => item.id === 'sold')), false);
  assert.deepEqual(getBudgetCombinations(menu, 4000, { timeLimit: 5 }).flatMap((group) => group.items.map((item) => item.id)).includes('meal'), false);
});
