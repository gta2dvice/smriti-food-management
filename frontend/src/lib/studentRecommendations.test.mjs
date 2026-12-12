import test from 'node:test';
import assert from 'node:assert/strict';
import { DEMO_WORKLOAD_SCENARIOS, getBudgetCombinations, getBudgetRecommendations, getDemoPreparationMinutes, getPreparationEstimate, getQuickBreakRecommendations, withDemoPreparationTime } from './studentRecommendations.js';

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

test('QuickBreak uses the configured dish estimate when live workload is unavailable', () => {
  const estimate = getPreparationEstimate(menu[0], null);
  assert.deepEqual(estimate, { min: 3, max: 3, queueUnavailable: true });
  assert.deepEqual(getQuickBreakRecommendations(menu, 15, null).map((item) => item.id), ['tea', 'snack', 'meal']);
  assert.deepEqual(getQuickBreakRecommendations(menu, 5, { estimate_available: false }).map((item) => item.id), ['tea', 'snack']);
  assert.deepEqual(getQuickBreakRecommendations([{ ...menu[0], estimated_prep_minutes: null }], 15, null), []);
});

test('QuickBreak supports each time option and leaves the menu unchanged for no limit', () => {
  assert.deepEqual(getQuickBreakRecommendations(menu, 5, null).map((item) => item.id), ['tea', 'snack']);
  assert.deepEqual(getQuickBreakRecommendations(menu, 10, null).map((item) => item.id), ['tea', 'snack']);
  assert.deepEqual(getQuickBreakRecommendations(menu, 15, null).map((item) => item.id), ['tea', 'snack', 'meal']);
  assert.deepEqual(getQuickBreakRecommendations(menu, 20, null).map((item) => item.id), ['tea', 'snack', 'meal']);
  assert.deepEqual(getQuickBreakRecommendations(menu, 30, null).map((item) => item.id), ['tea', 'snack', 'meal']);
  assert.deepEqual(getQuickBreakRecommendations(menu, 'any', null).map((item) => item.id), ['tea', 'snack', 'meal']);
});

test('budget combinations use actual current prices, availability, and remaining cart budget', () => {
  const combinations = getBudgetCombinations(menu, 3000, { cartTotalPaise: 500 });
  assert.deepEqual(combinations[0].items.map((item) => item.id), ['tea', 'snack']);
  assert.equal(combinations.some((group) => group.items.some((item) => item.id === 'sold')), false);
  assert.deepEqual(getBudgetCombinations(menu, 4000, { timeLimit: 5 }).flatMap((group) => group.items.map((item) => item.id)).includes('meal'), false);
});

test('budget recommendations retain every affordable item and include exact-budget prices', () => {
  const options = getBudgetRecommendations([
    ...menu,
    { id: 'exact', price_paise: 3000, is_available: true, estimated_prep_minutes: 8 },
    { id: 'expensive', price_paise: 3001, is_available: true }
  ], 3000);
  assert.deepEqual(options.items.map((item) => item.id), ['tea', 'snack', 'exact']);
  assert.equal(options.combinations.some((group) => group.items.some((item) => item.id === 'exact')), false);
});

test('budget combinations account for existing cart total without hiding affordable singles', () => {
  const options = getBudgetRecommendations(menu, 3000, { cartTotalPaise: 3000 });
  assert.deepEqual(options.items.map((item) => item.id), ['tea', 'snack']);
  assert.deepEqual(options.combinations, []);
});

test('budget and time limits combine while leaving unrelated available items out', () => {
  const workload = { estimate_available: false };
  const options = getBudgetRecommendations(menu, 3000, { workload, timeLimit: 5 });
  assert.deepEqual(options.items.map((item) => item.id), ['tea', 'snack']);
  assert.deepEqual(options.combinations[0].items.map((item) => item.id), ['tea', 'snack']);
});

test('a partial workload response cannot be interpreted as zero queue delay', () => {
  const incomplete = { estimate_available: true, wait_min_minutes: null, wait_max_minutes: null };
  assert.deepEqual(getPreparationEstimate(menu[0], incomplete), { min: 3, max: 3, queueUnavailable: true });
  const noQueue = { estimate_available: true, wait_min_minutes: 0, wait_max_minutes: 0 };
  assert.deepEqual(getPreparationEstimate(menu[0], noQueue), { min: 3, max: 3, queueUnavailable: false });
});

test('demo preparation values cover the requested foods and preserve configured times', () => {
  assert.equal(getDemoPreparationMinutes({ name_en: 'Bottled Water' }), 0);
  assert.equal(getDemoPreparationMinutes({ name_en: 'Chole Bhature' }), 18);
  assert.equal(withDemoPreparationTime({ name_en: 'Tea', estimated_prep_minutes: 11 }, true).estimated_prep_minutes, 11);
  assert.equal(withDemoPreparationTime({ name_en: 'Tea', estimated_prep_minutes: null }, true).estimated_prep_minutes, 3);
  assert.equal(withDemoPreparationTime({ name_en: 'Tea' }, false).estimated_prep_minutes, undefined);
});

test('demo workload changes QuickBreak results and a zero-minute dish stays eligible', () => {
  const sampleMenu = [
    { id: 'water', name_en: 'Bottled Water', is_available: true, estimated_prep_minutes: 0 },
    { id: 'samosa', name_en: 'Samosa', is_available: true, estimated_prep_minutes: 2 },
    { id: 'tea', name_en: 'Tea', is_available: true, estimated_prep_minutes: 3 },
    { id: 'coffee', name_en: 'Coffee', is_available: true, estimated_prep_minutes: 4 }
  ];
  const low = DEMO_WORKLOAD_SCENARIOS.low;
  const moderate = DEMO_WORKLOAD_SCENARIOS.moderate;
  const busy = DEMO_WORKLOAD_SCENARIOS.busy;
  assert.deepEqual([low.prep_order_count + low.pickup_order_count, low.prep_order_count, low.pickup_order_count, low.wait_min_minutes, low.wait_max_minutes], [2, 1, 1, 3, 5]);
  assert.deepEqual([moderate.prep_order_count + moderate.pickup_order_count, moderate.prep_order_count, moderate.pickup_order_count, moderate.wait_min_minutes, moderate.wait_max_minutes], [8, 5, 3, 8, 12]);
  assert.deepEqual([busy.prep_order_count + busy.pickup_order_count, busy.prep_order_count, busy.pickup_order_count, busy.wait_min_minutes, busy.wait_max_minutes], [18, 14, 4, 15, 25]);
  assert.deepEqual(getQuickBreakRecommendations(sampleMenu, 10, low).map((item) => item.id), ['water', 'samosa', 'tea', 'coffee']);
  assert.deepEqual(getQuickBreakRecommendations(sampleMenu, 10, moderate).map((item) => item.id), []);
  assert.deepEqual(getQuickBreakRecommendations(sampleMenu, 30, busy).map((item) => item.id), ['water', 'samosa', 'tea', 'coffee']);
  assert.equal(getPreparationEstimate(sampleMenu[0], low).max, 5);
  assert.equal(getPreparationEstimate(sampleMenu[0], busy).max, 25);
});

test('Budget Mode recommendations use price and availability without workload or time dependencies', () => {
  const options = getBudgetRecommendations(menu, 3000, { cartTotalPaise: 0 });
  assert.deepEqual(options.items.map((item) => item.id), ['tea', 'snack']);
});
