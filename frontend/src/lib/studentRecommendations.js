function validPrice(item) {
  const price = Number(item?.price_paise);
  return Number.isInteger(price) && price >= 0;
}

export function getPreparationEstimate(item, workload = null) {
  const base = Number(item?.estimated_prep_minutes);
  if (!Number.isFinite(base) || base <= 0) return null;
  if (!workload || workload.estimate_available !== true) {
    return { min: Math.ceil(base), max: Math.ceil(base), queueUnavailable: true };
  }
  const queueMin = Number(workload?.wait_min_minutes);
  const queueMax = Number(workload?.wait_max_minutes);
  if (!Number.isFinite(queueMin) || !Number.isFinite(queueMax) || queueMin < 0 || queueMax < queueMin) {
    return { min: Math.ceil(base), max: Math.ceil(base), queueUnavailable: true };
  }
  return {
    min: Math.max(1, Math.ceil(base + queueMin)),
    max: Math.max(1, Math.ceil(base + queueMax)),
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
