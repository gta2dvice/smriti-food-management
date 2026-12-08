function validPrice(item) {
  const price = Number(item?.price_paise);
  return Number.isInteger(price) && price >= 0;
}

export function getPreparationEstimate(item, workload = null) {
  const base = Number(item?.estimated_prep_minutes);
  if (!Number.isFinite(base) || base <= 0) return null;
  if (!workload || workload.estimate_available !== true) return null;
  const queueMin = Number(workload?.wait_min_minutes);
  const queueMax = Number(workload?.wait_max_minutes);
  if (!Number.isFinite(queueMin) || !Number.isFinite(queueMax)) return null;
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

export function getBudgetCombinations(items, budgetPaise, { cartTotalPaise = 0, workload = null, timeLimit = 'any' } = {}) {
  const budget = Number(budgetPaise);
  const cartTotal = Math.max(0, Number(cartTotalPaise) || 0);
  const availableBudget = budget - cartTotal;
  if (!Number.isFinite(availableBudget) || availableBudget < 0) return [];
  const candidates = (items || [])
    .filter((item) => item.is_available && validPrice(item) && Number(item.price_paise) > 0)
    .filter((item) => item.price_paise <= availableBudget)
    .filter((item) => timeLimit === 'any' || (getPreparationEstimate(item, workload)?.max ?? Infinity) <= Number(timeLimit))
    .slice(0, 80);
  const results = candidates.map((item) => ({ items: [item], totalPaise: item.price_paise }));

  // Pair suggestions come from current menu prices and availability. Keeping the
  // list bounded avoids expensive all-combinations work on large menus.
  for (let left = 0; left < candidates.length; left += 1) {
    for (let right = left + 1; right < candidates.length; right += 1) {
      const pair = [candidates[left], candidates[right]];
      const totalPaise = pair[0].price_paise + pair[1].price_paise;
      if (totalPaise <= availableBudget) results.push({ items: pair, totalPaise });
    }
  }
  return results
    .sort((a, b) => b.totalPaise - a.totalPaise || b.items.length - a.items.length)
    .slice(0, 8);
}
