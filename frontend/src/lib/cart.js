/**
 * Computes display totals in integer paise.
 * NOTE: Server RPC create_order_with_items is always authoritative at checkout.
 */
export function computeCartTotals(items = [], serviceChargePaise = 0) {
  let subtotalPaise = 0;
  let itemCount = 0;

  for (const item of items) {
    const price = Number(item.price_paise) || 0;
    const qty = Math.max(0, Math.trunc(Number(item.quantity) || 0));
    subtotalPaise += price * qty;
    itemCount += qty;
  }

  const safeServiceCharge = Math.max(0, Math.trunc(Number(serviceChargePaise) || 0));
  return {
    subtotalPaise,
    serviceChargePaise: safeServiceCharge,
    totalPaise: subtotalPaise + safeServiceCharge,
    itemCount
  };
}

export function addCartItem(cart, item, maxQuantity = Number.POSITIVE_INFINITY) {
  const maximum = Number.isFinite(maxQuantity) ? Math.max(0, Math.trunc(maxQuantity)) : Number.POSITIVE_INFINITY;
  const existing = cart.items.find((entry) => entry.id === item.id);
  if (existing) {
    if (existing.quantity >= maximum) return cart;
    return {
      ...cart,
      items: cart.items.map((entry) => {
        if (entry.id !== item.id) return entry;
        const unlimitedEntry = { ...entry };
        delete unlimitedEntry.max_quantity;
        return {
          ...(Number.isFinite(maximum) ? entry : unlimitedEntry),
          quantity: entry.quantity + 1,
          ...(Number.isFinite(maximum) ? { max_quantity: maximum } : {})
        };
      })
    };
  }
  if (maximum < 1) return cart;
  return {
    shopId: item.shop_id,
    items: [
      ...cart.items,
      {
        id: item.id,
        shop_id: item.shop_id,
        name_en: item.name_en,
        name_hi: item.name_hi,
        price_paise: item.price_paise,
        image_url: item.image_url || null,
        quantity: 1,
        ...(Number.isFinite(maximum) ? { max_quantity: maximum } : {})
      }
    ]
  };
}

export function updateCartItemQty(cart, itemId, nextQty, maxQuantity) {
  const existing = cart.items.find((entry) => entry.id === itemId);
  const storedMaximum = Number.isFinite(existing?.max_quantity) ? existing.max_quantity : Number.POSITIVE_INFINITY;
  const maximum = maxQuantity === Number.POSITIVE_INFINITY
    ? Number.POSITIVE_INFINITY
    : Number.isFinite(maxQuantity)
      ? Math.max(0, Math.trunc(maxQuantity))
      : storedMaximum;
  const qty = Math.min(Math.max(0, Math.trunc(Number(nextQty) || 0)), maximum);
  if (qty <= 0) {
    return removeCartItem(cart, itemId);
  }
  return {
    ...cart,
    items: cart.items.map((entry) => {
      if (entry.id !== itemId) return entry;
      const unlimitedEntry = { ...entry };
      delete unlimitedEntry.max_quantity;
      return {
        ...(Number.isFinite(maximum) ? entry : unlimitedEntry),
        quantity: qty,
        ...(Number.isFinite(maximum) ? { max_quantity: maximum } : {})
      };
    })
  };
}

export function removeCartItem(cart, itemId) {
  const nextItems = cart.items.filter((entry) => entry.id !== itemId);
  return {
    shopId: nextItems.length > 0 ? cart.shopId : null,
    items: nextItems
  };
}
