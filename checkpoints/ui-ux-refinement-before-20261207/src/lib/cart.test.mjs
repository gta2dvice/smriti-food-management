import test from 'node:test';
import assert from 'node:assert/strict';
import { addCartItem, computeCartTotals, removeCartItem, updateCartItemQty } from './cart.js';

test('cart state operations and integer paise totals calculate accurately', () => {
  let cart = { shopId: null, items: [] };
  cart = addCartItem(cart, {
    id: 'i1',
    shop_id: 's1',
    name_en: 'Samosa',
    name_hi: 'समोसा',
    price_paise: 2000
  });
  cart = addCartItem(cart, {
    id: 'i1',
    shop_id: 's1',
    name_en: 'Samosa',
    name_hi: 'समोसा',
    price_paise: 2000
  });
  cart = addCartItem(cart, {
    id: 'i2',
    shop_id: 's1',
    name_en: 'Tea',
    name_hi: 'चाय',
    price_paise: 1550
  });

  assert.deepEqual(computeCartTotals(cart.items, 200), {
    subtotalPaise: 5550,
    serviceChargePaise: 200,
    totalPaise: 5750,
    itemCount: 3
  });

  cart = updateCartItemQty(cart, 'i1', 1);
  assert.equal(computeCartTotals(cart.items).subtotalPaise, 3550);

  cart = removeCartItem(cart, 'i1');
  cart = removeCartItem(cart, 'i2');
  assert.equal(cart.shopId, null);
  assert.equal(cart.items.length, 0);
});

test('cart quantity updates respect an available stock limit and remove at zero', () => {
  const menuItem = { id: 'limited', shop_id: 's1', name_en: 'Thali', name_hi: 'थाली', price_paise: 5000 };
  let cart = { shopId: null, items: [] };
  cart = addCartItem(cart, menuItem, 2);
  cart = addCartItem(cart, menuItem, 2);
  cart = addCartItem(cart, menuItem, 2);
  assert.equal(cart.items[0].quantity, 2);

  cart = updateCartItemQty(cart, 'limited', 8, 2);
  assert.equal(cart.items[0].quantity, 2);
  cart = updateCartItemQty(cart, 'limited', 1, 2);
  assert.equal(cart.items[0].quantity, 1);
  cart = updateCartItemQty(cart, 'limited', 0, 2);
  assert.deepEqual(cart, { shopId: null, items: [] });
});

test('cart refuses to add inventory items when no stock is available', () => {
  const cart = addCartItem({ shopId: null, items: [] }, {
    id: 'sold-out', shop_id: 's1', name_en: 'Soup', price_paise: 2500
  }, 0);
  assert.deepEqual(cart, { shopId: null, items: [] });
});
