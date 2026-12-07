export const ALLOWED_IMAGE_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
export const MAX_FOOD_IMAGE_BYTES = 2 * 1024 * 1024; // 2 MB
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const MIME_TO_EXT = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp'
};

/**
 * Converts a rupee input (string or number) into integer paise.
 * Rejects non-numeric, negative, zero, or >2 decimal place values.
 */
export function rupeesToPaise(input) {
  if (input === null || input === undefined || String(input).trim() === '') {
    return { ok: false, code: 'INVALID_PRICE' };
  }
  const str = String(input).trim();
  if (!/^\d+(\.\d{1,2})?$/.test(str)) {
    return { ok: false, code: 'INVALID_PRICE' };
  }
  const [whole, frac = ''] = str.split('.');
  const paise = Number(whole) * 100 + Number(frac.padEnd(2, '0'));
  if (!Number.isSafeInteger(paise) || paise <= 0) {
    return { ok: false, code: 'PRICE_MUST_BE_POSITIVE' };
  }
  return { ok: true, paise };
}

/**
 * Formats integer paise for numeric text input fields.
 */
export function paiseToRupeesInput(paise) {
  if (!Number.isFinite(paise) || paise <= 0) return '';
  return paise % 100 === 0 ? String(paise / 100) : (paise / 100).toFixed(2);
}

/**
 * Validates category create/edit form values before RPC submission.
 */
export function validateCategoryInput({
  nameEn,
  nameHi,
  descriptionEn = '',
  descriptionHi = '',
  sortOrder = 0
}) {
  const cleanEn = typeof nameEn === 'string' ? nameEn.trim() : '';
  const cleanHi = typeof nameHi === 'string' ? nameHi.trim() : '';
  const cleanDescEn = typeof descriptionEn === 'string' ? descriptionEn.trim() : '';
  const cleanDescHi = typeof descriptionHi === 'string' ? descriptionHi.trim() : '';
  const parsedSort = Number.isFinite(Number(sortOrder)) ? Math.trunc(Number(sortOrder)) : 0;

  if (!cleanEn || !cleanHi) {
    return { ok: false, code: 'CATEGORY_NAMES_REQUIRED' };
  }
  if (parsedSort < 0) {
    return { ok: false, code: 'INVALID_SORT_ORDER' };
  }

  return {
    ok: true,
    data: {
      nameEn: cleanEn,
      nameHi: cleanHi,
      descriptionEn: cleanDescEn,
      descriptionHi: cleanDescHi,
      sortOrder: parsedSort
    }
  };
}

/**
 * Validates food item + inventory inputs before RPC submission.
 */
export function validateFoodItemInput({
  nameEn,
  nameHi,
  descriptionEn = '',
  descriptionHi = '',
  categoryId = null,
  priceInr,
  isAvailable = true,
  isHidden = false,
  trackInventory = false,
  stockQuantity = 0
}) {
  const cleanEn = typeof nameEn === 'string' ? nameEn.trim() : '';
  const cleanHi = typeof nameHi === 'string' ? nameHi.trim() : '';
  const cleanDescEn = typeof descriptionEn === 'string' ? descriptionEn.trim() : '';
  const cleanDescHi = typeof descriptionHi === 'string' ? descriptionHi.trim() : '';

  if (!cleanEn || !cleanHi) {
    return { ok: false, code: 'ITEM_NAMES_REQUIRED' };
  }

  const priceRes = rupeesToPaise(priceInr);
  if (!priceRes.ok) {
    return { ok: false, code: priceRes.code };
  }

  if (categoryId && !UUID_RE.test(categoryId)) {
    return { ok: false, code: 'INVALID_CATEGORY' };
  }

  const parsedStock = stockQuantity === '' || stockQuantity === null || stockQuantity === undefined
    ? 0
    : Number(stockQuantity);

  if (!Number.isInteger(parsedStock) || parsedStock < 0) {
    return { ok: false, code: 'INVALID_STOCK' };
  }

  const effectiveAvailable = trackInventory && parsedStock <= 0 ? false : Boolean(isAvailable);

  return {
    ok: true,
    data: {
      nameEn: cleanEn,
      nameHi: cleanHi,
      descriptionEn: cleanDescEn,
      descriptionHi: cleanDescHi,
      categoryId: categoryId || null,
      pricePaise: priceRes.paise,
      isAvailable: effectiveAvailable,
      isHidden: Boolean(isHidden),
      trackInventory: Boolean(trackInventory),
      stockQuantity: parsedStock
    }
  };
}

/**
 * Validates image file MIME type and size before uploading to Supabase Storage.
 */
export function validateFoodImageFile(file) {
  if (!file) {
    return { ok: false, code: 'NO_FILE_SELECTED' };
  }
  if (!ALLOWED_IMAGE_MIME_TYPES.includes(file.type)) {
    return { ok: false, code: 'INVALID_IMAGE_TYPE' };
  }
  if (typeof file.size !== 'number' || file.size <= 0 || file.size > MAX_FOOD_IMAGE_BYTES) {
    return { ok: false, code: 'IMAGE_TOO_LARGE' };
  }
  return { ok: true, ext: MIME_TO_EXT[file.type] || 'jpg' };
}

/**
 * Builds a shop-scoped unique storage path (<shop_id>/<uuid>.<ext>) so shopkeepers
 * cannot overwrite files belonging to another shop.
 */
export function buildFoodImageObjectPath(shopId, mimeType, uniqueToken) {
  if (!UUID_RE.test(shopId || '')) {
    throw new Error('Invalid shopId for storage path');
  }
  const ext = MIME_TO_EXT[mimeType] || 'jpg';
  const safeToken = String(uniqueToken || '')
    .replace(/[^a-zA-Z0-9_-]/g, '')
    .slice(0, 64);
  if (!safeToken) {
    throw new Error('Unique token required for storage path');
  }
  return `${shopId}/${safeToken}.${ext}`;
}
