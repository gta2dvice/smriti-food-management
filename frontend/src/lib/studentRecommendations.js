function validPrice(item) {
  const price = Number(item?.price_paise);
  return Number.isInteger(price) && price >= 0;
}

const DEMO_PREPARATION_MINUTES = new Map([
  ['bottled water', 0],
  ['samosa', 2],
  ['tea', 3],
  ['coffee', 4],
  ['cold coffee', 5],
  ['veg sandwich', 6],
  ['cheese sandwich', 7],
  ['maggi', 8],
  ['french fries', 8],
  ['veg momos', 10],
  ['veg burger', 10],
  ['masala dosa', 12],
  ['thali', 15],
  ['chole bhature', 18]
]);

export const DEMO_WORKLOAD_SCENARIOS = {
  low: {
    workload_level: 'LESS_BUSY', prep_order_count: 1, pickup_order_count: 1,
    wait_min_minutes: 3, wait_max_minutes: 5, estimate_available: true
  },
  moderate: {
    workload_level: 'MODERATE', prep_order_count: 5, pickup_order_count: 3,
    wait_min_minutes: 8, wait_max_minutes: 12, estimate_available: true
  },
  busy: {
    workload_level: 'VERY_BUSY', prep_order_count: 14, pickup_order_count: 4,
    wait_min_minutes: 15, wait_max_minutes: 25, estimate_available: true
  }
};

export function getDemoPreparationMinutes(item) {
  const name = String(item?.name_en || '').trim().toLowerCase().replace(/\s+/g, ' ');
  return DEMO_PREPARATION_MINUTES.get(name) ?? null;
}

export function withDemoPreparationTime(item, enabled) {
  const configured = item?.estimated_prep_minutes;
  if (!enabled || (configured !== null && configured !== undefined && configured !== ''
    && Number.isFinite(Number(configured)) && Number(configured) >= 0)) return item;
  const estimate = getDemoPreparationMinutes(item);
  return estimate == null ? item : { ...item, estimated_prep_minutes: estimate, demo_prep_estimate: true };
}

export function getPreparationEstimate(item, workload = null) {
  const configured = item?.estimated_prep_minutes;
  if (configured === null || configured === undefined || configured === '') return null;
  const base = Number(item?.estimated_prep_minutes);
  if (!Number.isFinite(base) || base < 0) return null;
  if (workload?.estimate_available !== true || workload.wait_min_minutes == null || workload.wait_max_minutes == null) {
    return { min: Math.ceil(base), max: Math.ceil(base), queueUnavailable: true };
  }
  const queueMin = Number(workload?.wait_min_minutes);
  const queueMax = Number(workload?.wait_max_minutes);
  if (!Number.isFinite(queueMin) || !Number.isFinite(queueMax) || queueMin < 0 || queueMax < queueMin) {
    return { min: Math.ceil(base), max: Math.ceil(base), queueUnavailable: true };
  }
  return {
    min: Math.max(0, Math.ceil(base + queueMin)),
    max: Math.max(0, Math.ceil(base + queueMax)),
    queueUnavailable: false
  };
}

export function getQuickBreakRecommendations(items, minutes, workload = null) {
  if (minutes === 'any') return (items || []).filter((item) => item.is_available);
  const limit = Number(minutes);
  if (!Number.isFinite(limit) || limit <= 0) return [];
  return (items || []).filter((item) => {
    if (!item.is_available) return false;
    const estimate = getPreparationEstimate(item, workload);
    return estimate && estimate.max <= limit;
  });
}

export function getBudgetRecommendations(items, budgetPaise, { cartTotalPaise = 0, workload = null, timeLimit = 'any' } = {}) {
  const budget = Number(budgetPaise);
  const cartTotal = Math.max(0, Number(cartTotalPaise) || 0);
  if (!Number.isFinite(budget) || budget < 0) return { items: [], combinations: [] };
  const candidates = (items || [])
    .filter((item) => item.is_available && validPrice(item) && Number(item.price_paise) > 0)
    .filter((item) => Number(item.price_paise) <= budget)
    .filter((item) => timeLimit === 'any' || (getPreparationEstimate(item, workload)?.max ?? Infinity) <= Number(timeLimit))
    .sort((a, b) => Number(a.price_paise) - Number(b.price_paise));

  // Keep every eligible single item visible. Only pair generation is bounded.
  const remainingCartBudget = Math.max(0, budget - cartTotal);
  const pairCandidates = candidates.slice(0, 80);
  const combinations = [];
  for (let left = 0; left < pairCandidates.length; left += 1) {
    for (let right = left + 1; right < pairCandidates.length; right += 1) {
      const pair = [pairCandidates[left], pairCandidates[right]];
      const totalPaise = Number(pair[0].price_paise) + Number(pair[1].price_paise);
      if (totalPaise <= remainingCartBudget) combinations.push({ items: pair, totalPaise });
    }
  }
  const rankedCombinations = combinations
    .sort((a, b) => b.totalPaise - a.totalPaise || b.items.length - a.items.length)
    .slice(0, 8);

  return { items: candidates, combinations: rankedCombinations };
}

export function getBudgetCombinations(items, budgetPaise, options = {}) {
  return getBudgetRecommendations(items, budgetPaise, options).combinations;
}
