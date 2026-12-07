import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import {
  addCartItem,
  computeCartTotals,
  removeCartItem,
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
      if (maxQuantity < 1) return false;
      const existing = cart.items.find((entry) => entry.id === item.id);
      if (cart.shopId === item.shop_id && existing?.quantity >= maxQuantity) return false;
      if (cart.shopId && cart.shopId !== item.shop_id && cart.items.length > 0) {
        if (!confirmSwitchShop || !confirmSwitchShop()) {
          return false;
        }
        setCart(addCartItem(EMPTY_CART, item, maxQuantity));
        return true;
      }
      setCart((prev) => addCartItem(prev, item, maxQuantity));
      return true;
    },
    [cart.items, cart.shopId]
  );

  const updateQuantity = useCallback((itemId, nextQty, maxQuantity) => {
    setCart((prev) => updateCartItemQty(prev, itemId, nextQty, maxQuantity));
  }, []);

  const removeItem = useCallback((itemId) => {
    setCart((prev) => removeCartItem(prev, itemId));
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
    updateQuantity,
    removeItem,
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
