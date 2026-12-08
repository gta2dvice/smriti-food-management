import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import {
  addCartItem,
  addCartItems,
  addSurplusCartItem,
  computeCartTotals,
  removeCartItem,
  removePurchasedCartItems,
  updateCartItemQty
} from '../lib/cart.js';

const CART_STORAGE_KEY = 'smriti_cart_v1';
const EMPTY_CART = { shopId: null, items: [] };

function loadStoredCart() {
  try {
    const raw = window.localStorage.getItem(CART_STORAGE_KEY);
    if (!raw) return EMPTY_CART;
    const parsed = JSON.parse(raw);
    if (parsed && Array.isArray(parsed.items)) {
      return { shopId: parsed.shopId || null, items: parsed.items };
    }
    return EMPTY_CART;
  } catch {
    return EMPTY_CART;
  }
}

const CartContext = createContext(null);

export function CartProvider({ children }) {
  const [cart, setCart] = useState(loadStoredCart);

  useEffect(() => {
    try {
      window.localStorage.setItem(CART_STORAGE_KEY, JSON.stringify(cart));
    } catch {
      // Ignore storage quota errors
    }
  }, [cart]);

  const addItem = useCallback(
    (item, confirmSwitchShop, maxQuantity = Number.POSITIVE_INFINITY) => {
      const existing = cart.items.find((entry) => entry.id === item.id);
      const existingOfferMaximum = Number.isFinite(existing?.max_quantity) ? existing.max_quantity : Number.POSITIVE_INFINITY;
      const effectiveMaximum = existing?.surplus_offer_id && !item.surplus_offer_id ? existingOfferMaximum : maxQuantity;
      if (effectiveMaximum < 1) return false;
      if (cart.shopId === item.shop_id && existing?.quantity >= effectiveMaximum) return false;
      if (cart.shopId && cart.shopId !== item.shop_id && cart.items.length > 0) {
        if (!confirmSwitchShop || !confirmSwitchShop()) {
          return false;
        }
        setCart(addCartItem(EMPTY_CART, item, effectiveMaximum));
        return true;
      }
      setCart((prev) => addCartItem(prev, item, effectiveMaximum));
      return true;
    },
    [cart.items, cart.shopId]
  );

  const addItems = useCallback((selections = [], confirmSwitchShop) => {
    const targetShopId = selections?.[0]?.item?.shop_id;
    const shouldReplace = Boolean(cart.shopId && cart.shopId !== targetShopId && cart.items.length > 0);
    if (shouldReplace && (!confirmSwitchShop || !confirmSwitchShop())) return false;
    const result = addCartItems(cart, selections, { replaceExisting: shouldReplace });
    if (!result.added) return false;
    setCart(result.cart);
    return true;
  }, [cart]);

  const addSurplusItem = useCallback((item, maxQuantity, confirmSwitchShop) => {
    const shouldReplace = Boolean(cart.shopId && cart.shopId !== item.shop_id && cart.items.length > 0);
    if (shouldReplace && (!confirmSwitchShop || !confirmSwitchShop())) return false;
    const source = shouldReplace ? EMPTY_CART : cart;
    const result = addSurplusCartItem(source, item, maxQuantity);
    if (!result.added) return false;
    setCart(result.cart);
    return true;
  }, [cart]);

  const updateQuantity = useCallback((itemId, nextQty, maxQuantity) => {
    setCart((prev) => updateCartItemQty(prev, itemId, nextQty, maxQuantity));
  }, []);

  const removeItem = useCallback((itemId) => {
    setCart((prev) => removeCartItem(prev, itemId));
  }, []);

  const removePurchasedItems = useCallback((purchasedItems = []) => {
    setCart((prev) => removePurchasedCartItems(prev, purchasedItems));
  }, []);

  const clearCart = useCallback(() => {
    setCart(EMPTY_CART);
  }, []);

  const totals = useMemo(() => computeCartTotals(cart.items, 0), [cart.items]);

  const value = {
    shopId: cart.shopId,
    items: cart.items,
    totals,
    addItem,
    addItems,
    addSurplusItem,
    updateQuantity,
    removeItem,
    removePurchasedItems,
    clearCart
  };

  return <CartContext.Provider value={value}>{children}</CartContext.Provider>;
}

export function useCart() {
  const ctx = useContext(CartContext);
  if (!ctx) {
    throw new Error('useCart must be used within CartProvider');
  }
  return ctx;
}
