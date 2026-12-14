import test from 'node:test';
import assert from 'node:assert/strict';
import { ALL_ITEMS_CATEGORY_IMAGE, getStudentCategoryImage, sortStudentMenuItems } from './studentMenuPresentation.js';

test('default menu order favors food, keeps utility water and unavailable items at the bottom', () => {
  const items = [
    { id: 'water', name_en: 'Bottled Water', is_available: true },
    { id: 'tea', name_en: 'Tea', is_available: true },
    { id: 'sandwich', name_en: 'Veg Sandwich', is_available: true },
    { id: 'meal', name_en: 'Veg Thali', is_available: true },
    { id: 'sold', name_en: 'Chole Bhature', is_available: false }
  ];
  assert.deepEqual(sortStudentMenuItems(items).map((item) => item.id), ['meal', 'sandwich', 'tea', 'water', 'sold']);
});

test('category imagery uses food and beverage images rather than bottled water', () => {
  assert.equal(ALL_ITEMS_CATEGORY_IMAGE, '/images/menu/canteen-assortment.jpg');
  assert.equal(getStudentCategoryImage({ id: 'drinks', name_en: 'Tea & Beverages' }, []), '/images/menu/tea.jpg');
  assert.equal(getStudentCategoryImage({ id: 'others', name_en: 'Others' }, []), '/images/menu/canteen-assortment.jpg');
});
