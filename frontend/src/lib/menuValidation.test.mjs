import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildFoodImageObjectPath,
  MAX_FOOD_IMAGE_BYTES,
  paiseToRupeesInput,
  rupeesToPaise,
  validateCategoryInput,
  validateFoodImageFile,
  validateFoodItemInput
} from './menuValidation.js';

test('rupeesToPaise converts valid INR strings safely and rejects invalid/zero prices', () => {
  assert.deepEqual(rupeesToPaise('45'), { ok: true, paise: 4500 });
  assert.deepEqual(rupeesToPaise('45.5'), { ok: true, paise: 4550 });
  assert.deepEqual(rupeesToPaise('19.99'), { ok: true, paise: 1999 });

  assert.equal(rupeesToPaise('0').ok, false);
  assert.equal(rupeesToPaise('-10').ok, false);
  assert.equal(rupeesToPaise('12.345').ok, false);
  assert.equal(rupeesToPaise('abc').ok, false);
  assert.equal(paiseToRupeesInput(4550), '45.50');
  assert.equal(paiseToRupeesInput(4500), '45');
});

test('validateCategoryInput enforces both EN/HI names and non-negative sortOrder', () => {
  assert.equal(validateCategoryInput({ nameEn: 'Snacks', nameHi: '' }).ok, false);
  assert.equal(validateCategoryInput({ nameEn: '', nameHi: 'नाश्ता' }).ok, false);
  assert.equal(
    validateCategoryInput({ nameEn: 'Snacks', nameHi: 'नाश्ता', sortOrder: -1 }).ok,
    false
  );

  const valid = validateCategoryInput({
    nameEn: '  Snacks & Chaat ',
    nameHi: ' नाश्ता ',
    sortOrder: '2'
  });
  assert.equal(valid.ok, true);
  assert.equal(valid.data.nameEn, 'Snacks & Chaat');
  assert.equal(valid.data.sortOrder, 2);
});

test('validateFoodItemInput enforces positive price, non-negative integer stock, and stock=0 auto-unavailable', () => {
  assert.equal(
    validateFoodItemInput({ nameEn: 'Tea', nameHi: 'चाय', priceInr: '0' }).ok,
    false
  );
  assert.equal(
    validateFoodItemInput({
      nameEn: 'Tea',
      nameHi: 'चाय',
      priceInr: '15',
      trackInventory: true,
      stockQuantity: -2
    }).ok,
    false
  );

  const zeroStock = validateFoodItemInput({
    nameEn: 'Samosa',
    nameHi: 'समोसा',
    priceInr: '20',
    isAvailable: true,
    trackInventory: true,
    stockQuantity: 0
  });
  assert.equal(zeroStock.ok, true);
  assert.equal(zeroStock.data.pricePaise, 2000);
  assert.equal(zeroStock.data.isAvailable, false);
});

test('validateFoodImageFile and buildFoodImageObjectPath enforce MIME, size, and shop-scoped paths', () => {
  assert.equal(validateFoodImageFile(null).code, 'NO_FILE_SELECTED');
  assert.equal(
    validateFoodImageFile({ type: 'application/pdf', size: 1024 }).code,
    'INVALID_IMAGE_TYPE'
  );
  assert.equal(
    validateFoodImageFile({ type: 'image/png', size: MAX_FOOD_IMAGE_BYTES + 1 }).code,
    'IMAGE_TOO_LARGE'
  );
  assert.equal(validateFoodImageFile({ type: 'image/webp', size: 102400 }).ok, true);

  const path = buildFoodImageObjectPath(
    '11111111-1111-4111-8111-111111111111',
    'image/png',
    'uuid_123'
  );
  assert.equal(path, '11111111-1111-4111-8111-111111111111/uuid_123.png');
  assert.throws(() => buildFoodImageObjectPath('not-a-uuid', 'image/png', 'abc'));
});
