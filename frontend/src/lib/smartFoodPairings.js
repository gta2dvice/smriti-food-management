function foodType(item) {
  const name = String(item?.name_en || '').toLowerCase();
  if (/\b(tea|chai|coffee|soda|juice|lassi|water)\b/.test(name)) return 'drink';
  if (/\bsamosa\b/.test(name)) return 'samosa';
  if (/\b(sandwich|wrap|roll)\b/.test(name)) return 'sandwich';
  if (/\bburger\b/.test(name)) return 'burger';
  if (/\b(thali|dosa|idli|pulao|biryani|bhature|maggi|rice|meal)\b/.test(name)) return 'meal';
  if (/\b(chaat|puri|momos|fries|cutlet|snack)\b/.test(name)) return 'snack';
  return 'other';
}

function compatibleTypes(type) {
  if (type === 'sandwich' || type === 'burger') return new Set(['drink']);
  if (type === 'samosa') return new Set(['drink']);
  if (type === 'meal') return new Set(['snack', 'drink']);
  if (type === 'drink') return new Set(['sandwich', 'samosa', 'burger', 'snack']);
  if (type === 'snack') return new Set(['drink', 'meal']);
  return new Set();
}

export function getSmartFoodPairings(items = [], anchorItems = [], cartItems = [], limit = 3) {
  const anchors = (anchorItems || []).filter(Boolean);
  const inCart = new Set((cartItems || []).map((item) => item.id));
  const candidates = [];
  const seen = new Set();

  for (const anchor of anchors) {
    const allowed = compatibleTypes(foodType(anchor));
    for (const candidate of items || []) {
      if (!candidate || candidate.id === anchor.id || seen.has(candidate.id) || inCart.has(candidate.id)) continue;
      if (candidate.is_available !== true || !allowed.has(foodType(candidate))) continue;
      if (anchor.is_vegetarian === true && candidate.is_vegetarian === false) continue;
      const basePrice = Number(anchor.price_paise);
      const candidatePrice = Number(candidate.price_paise);
      if (!Number.isInteger(basePrice) || !Number.isInteger(candidatePrice) || basePrice < 0 || candidatePrice < 0) continue;
      seen.add(candidate.id);
      candidates.push({ item: candidate, anchor, combinedPricePaise: basePrice + candidatePrice });
      if (candidates.length >= limit) return candidates;
    }
  }
  return candidates;
}
