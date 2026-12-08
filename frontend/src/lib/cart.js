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
  const existing = cart.items.find((entry) => entry.id === item.id);
  const storedOfferMaximum = Number.isFinite(existing?.max_quantity) ? existing.max_quantity : Number.POSITIVE_INFINITY;
  const requestedMaximum = Number.isFinite(maxQuantity) ? Math.max(0, Math.trunc(maxQuantity)) : Number.POSITIVE_INFINITY;
  const maximum = existing?.surplus_offer_id && !item.surplus_offer_id ? storedOfferMaximum : requestedMaximum;
  if (existing) {
    if (existing.quantity >= maximum) return cart;
    return {
      ...cart,
      items: cart.items.map((entry) => {
        if (entry.id !== item.id) return entry;
        const offerDetails = item.surplus_offer_id ? {
          name_en: item.name_en,
          name_hi: item.name_hi,
          price_paise: item.price_paise,
          original_price_paise: item.original_price_paise,
          surplus_offer_id: item.surplus_offer_id
        } : {};
        const nextMax = Number.isFinite(maximum) ? { max_quantity: maximum } : {};
        const clearMax = !Number.isFinite(maximum) ? { max_quantity: undefined } : {};
        return {
          ...entry,
          ...offerDetails,
          quantity: entry.quantity + 1,
          ...clearMax,
          ...nextMax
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
        food_item_id: item.food_item_id || item.id,
        shop_id: item.shop_id,
        name_en: item.name_en,
        name_hi: item.name_hi,
        price_paise: item.price_paise,
        image_url: item.image_url || null,
        quantity: 1,
        ...(item.surplus_offer_id ? {
          surplus_offer_id: item.surplus_offer_id,
          original_price_paise: item.original_price_paise
        } : {}),
        ...(Number.isFinite(maximum) ? { max_quantity: maximum } : {})
      }
    ]
  };
}

export function addCartItems(cart, selections = [], { replaceExisting = false } = {}) {
  const rows = Array.isArray(selections) ? selections.filter((row) => row?.item && Number(row.quantity) > 0) : [];
  if (!rows.length) return { cart, added: false };
  const shopIds = new Set(rows.map((row) => row.item.shop_id));
  if (shopIds.size !== 1) return { cart, added: false };
  const targetShopId = rows[0].item.shop_id;
  if (!replaceExisting && cart.shopId && cart.shopId !== targetShopId && cart.items.length) {
    return { cart, added: false };
  }

  let next = replaceExisting || (cart.shopId && cart.shopId !== targetShopId) ? { shopId: null, items: [] } : cart;
  for (const { item, quantity, maxQuantity = Number.POSITIVE_INFINITY } of rows) {
    const requestedMax = Number.isFinite(maxQuantity) ? Math.max(0, Math.trunc(maxQuantity)) : Number.POSITIVE_INFINITY;
    const requested = Math.max(0, Math.trunc(Number(quantity) || 0));
    const existing = next.items.find((entry) => entry.id === item.id);
    const max = existing?.surplus_offer_id && !item.surplus_offer_id
      ? (Number.isFinite(existing.max_quantity) ? existing.max_quantity : Number.POSITIVE_INFINITY)
      : requestedMax;
    const nextQuantity = Math.min((existing?.quantity || 0) + requested, max);
    if (nextQuantity < 1) continue;
    if (existing) {
      next = {
        ...next,
        items: next.items.map((entry) => {
          if (entry.id !== item.id) return entry;
          const updates = item.surplus_offer_id ? {
            name_en: item.name_en,
            name_hi: item.name_hi,
            price_paise: item.price_paise,
            original_price_paise: item.original_price_paise,
            surplus_offer_id: item.surplus_offer_id
          } : {};
          return {
            ...entry,
            ...updates,
            quantity: nextQuantity,
            ...(Number.isFinite(max) ? { max_quantity: max } : { max_quantity: undefined })
          };
        })
      };
    }
    else {
      next = addCartItem(next, item, max);
      next = updateCartItemQty(next, item.id, nextQuantity, max);
    }
  }
  return { cart: next, added: next !== cart };
}

export function addSurplusCartItem(cart, item, maxQuantity) {
  const maximum = Math.max(0, Math.trunc(Number(maxQuantity) || 0));
  if (!item?.surplus_offer_id || maximum < 1) return { cart, added: false };
  const existing = cart.items.find((entry) => entry.id === item.id);
  if (existing && existing.quantity > maximum) return { cart, added: false };
  const quantity = existing ? Math.min(maximum, existing.quantity + 1) : 1;
  const surplusDetails = {
    id: item.id,
    food_item_id: item.food_item_id || item.id,
    shop_id: item.shop_id,
    name_en: item.name_en,
    name_hi: item.name_hi,
    price_paise: item.price_paise,
    original_price_paise: item.original_price_paise,
    surplus_offer_id: item.surplus_offer_id,
    image_url: item.image_url || null,
    quantity,
    max_quantity: maximum
  };
  if (!existing) return { cart: { shopId: item.shop_id, items: [...cart.items, surplusDetails] }, added: true };
  return {
    cart: { ...cart, items: cart.items.map((entry) => entry.id === item.id ? { ...entry, ...surplusDetails } : entry) },
    added: true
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
      return {
        ...entry,
        quantity: qty,
        ...(Number.isFinite(maximum) ? { max_quantity: maximum } : { max_quantity: undefined })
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

/** Subtract a verified purchase snapshot without removing quantities added later. */
export function removePurchasedCartItems(cart, purchasedItems = []) {
  const purchasedQuantity = new Map();
  for (const item of purchasedItems) {
    if (!item?.id || !Number.isInteger(item.quantity) || item.quantity <= 0) continue;
    const id = String(item.id);
    purchasedQuantity.set(id, (purchasedQuantity.get(id) || 0) + item.quantity);
  }
  if (!purchasedQuantity.size) return cart;

  const items = cart.items.flatMap((item) => {
    const remaining = item.quantity - (purchasedQuantity.get(String(item.id)) || 0);
    return remaining > 0 ? [{ ...item, quantity: remaining }] : [];
  });
  return items.length ? { ...cart, items } : { shopId: null, items: [] };
}
