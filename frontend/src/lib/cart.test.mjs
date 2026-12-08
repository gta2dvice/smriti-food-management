import test from 'node:test';
import assert from 'node:assert/strict';
import { addCartItem, addCartItems, addSurplusCartItem, computeCartTotals, removeCartItem, removePurchasedCartItems, updateCartItemQty } from './cart.js';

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

test('verified purchase removes only the purchased quantities from the current cart', () => {
  const cart = {
    shopId: 's1',
    items: [
      { id: 'i1', quantity: 3, price_paise: 2000 },
      { id: 'i2', quantity: 1, price_paise: 1500 }
    ]
  };
  const remaining = removePurchasedCartItems(cart, [
    { id: 'i1', quantity: 2 },
    { id: 'i2', quantity: 1 }
  ]);
  assert.deepEqual(remaining, {
    shopId: 's1',
    items: [{ id: 'i1', quantity: 1, price_paise: 2000 }]
  });
  assert.equal(removePurchasedCartItems(cart, [{ id: 'i1', quantity: 3 }]).items.some((item) => item.id === 'i2'), true);
  assert.deepEqual(removePurchasedCartItems(cart, [
    { id: 'i1', quantity: 3 },
    { id: 'i2', quantity: 1 }
  ]), { shopId: null, items: [] });
});

test('bulk cart additions keep current prices, clamp stock, and require explicit shop replacement', () => {
  const tea = { id: 'tea', shop_id: 's1', name_en: 'Tea', name_hi: 'चाय', price_paise: 1000 };
  const samosa = { id: 'samosa', shop_id: 's1', name_en: 'Samosa', name_hi: 'समोसा', price_paise: 2000 };
  const initial = { shopId: 's1', items: [{ id: 'tea', shop_id: 's1', price_paise: 1000, quantity: 1 }] };
  const result = addCartItems(initial, [
    { item: tea, quantity: 2, maxQuantity: 2 },
    { item: samosa, quantity: 1, maxQuantity: 4 }
  ]);
  assert.equal(result.cart.items.find((item) => item.id === 'tea').quantity, 2);
  assert.equal(result.cart.items.find((item) => item.id === 'samosa').price_paise, 2000);
  assert.equal(addCartItems(initial, [{ item: { ...tea, shop_id: 's2' }, quantity: 1 }]).added, false);
  const replaced = addCartItems(initial, [{ item: { ...tea, shop_id: 's2' }, quantity: 1 }], { replaceExisting: true });
  assert.equal(replaced.cart.shopId, 's2');
  assert.equal(replaced.cart.items.length, 1);
});

test('surplus cart additions apply the server offer identity and cap at the reserved offer quantity', () => {
  const existing = { shopId: 's1', items: [{ id: 'meal', shop_id: 's1', name_en: 'Meal', price_paise: 5000, quantity: 2 }] };
  const offerItem = { id: 'meal', shop_id: 's1', name_en: 'Meal', name_hi: 'खाना', price_paise: 3500, original_price_paise: 5000, surplus_offer_id: 'offer-1', image_url: null };
  const applied = addSurplusCartItem(existing, offerItem, 3);
  assert.equal(applied.cart.items[0].quantity, 3);
  assert.equal(applied.cart.items[0].price_paise, 3500);
  assert.equal(applied.cart.items[0].surplus_offer_id, 'offer-1');
  assert.equal(applied.cart.items[0].max_quantity, 3);
  assert.equal(addSurplusCartItem(existing, offerItem, 1).added, false);
});
