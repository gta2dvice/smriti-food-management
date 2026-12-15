import { supabase } from '../lib/supabase.js';
import { buildFoodImageObjectPath, validateFoodImageFile } from '../lib/menuValidation.js';
import { optimizeFoodImage } from '../lib/foodImageOptimizer.js';

const FOOD_IMAGES_BUCKET = 'food-images';

function createPublicReadCache(ttlMs) {
  let snapshot = null;
  let request = null;

  return async function readPublicResource(load, emptyData, normalize, { force = false } = {}) {
    if (!supabase) return { data: emptyData, error: new Error('Supabase is not configured.'), stale: false };
    if (request && force) await request;
    if (request) return request;
    if (!force && snapshot && Date.now() - snapshot.loadedAt < ttlMs) {
      return { data: snapshot.data, error: null, stale: false };
    }

    request = (async () => {
      try {
        const { data, error } = await load();
        if (error) return snapshot
          ? { data: snapshot.data, error, stale: true }
          : { data: emptyData, error, stale: false };
        const value = normalize(data);
        snapshot = { data: value, loadedAt: Date.now() };
        return { data: value, error: null, stale: false };
      } catch (error) {
        return snapshot
          ? { data: snapshot.data, error, stale: true }
          : { data: emptyData, error, stale: false };
      }
    })();

    try {
      return await request;
    } finally {
      request = null;
    }
  };
}

const readCachedPublicMenu = createPublicReadCache(15_000);
const readCachedPublicWorkload = createPublicReadCache(10_000);
const readCachedPublicSurplusOffers = createPublicReadCache(15_000);
let publicFoodPollRequest = null;

function generateUniqueId() {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export async function fetchShopCategories(shopId) {
  if (!supabase || !shopId) return { data: [], error: null };
  return supabase
    .from('food_categories')
    .select('*')
    .eq('shop_id', shopId)
    .eq('is_archived', false)
    .order('sort_order', { ascending: true })
    .order('name_en', { ascending: true });
}

export async function saveShopCategory({
  shopId,
  categoryId = null,
  nameEn,
  nameHi,
  descriptionEn = '',
  descriptionHi = '',
  sortOrder = 0,
  isActive = true
}) {
  if (!supabase) return { data: null, error: new Error('Supabase not configured') };
  return supabase.rpc('upsert_food_category', {
    p_shop_id: shopId,
    p_name_en: nameEn,
    p_name_hi: nameHi,
    p_description_en: descriptionEn,
    p_description_hi: descriptionHi,
    p_sort_order: sortOrder,
    p_is_active: isActive,
    p_category_id: categoryId
  });
}

export async function archiveShopCategory(categoryId) {
  if (!supabase) return { data: null, error: new Error('Supabase not configured') };
  return supabase.rpc('archive_food_category', { p_category_id: categoryId });
}

export async function fetchShopMenuItems(shopId) {
  if (!supabase || !shopId) return { data: [], error: null };
  return supabase
    .from('food_items')
    .select(
      '*, food_categories(id, name_en, name_hi, is_active, is_archived), inventory(stock_quantity, reserved_quantity, low_stock_threshold)'
    )
    .eq('shop_id', shopId)
    .eq('is_archived', false)
    .order('created_at', { ascending: false });
}

export async function setFoodItemPrepTime(itemId, minutes) {
  if (!supabase || !itemId) return { data: null, error: new Error('Menu item is unavailable') };
  return supabase.rpc('set_food_item_prep_time', { p_item_id: itemId, p_minutes: minutes });
}

export async function fetchShopPrepCapacity(shopId) {
  if (!supabase || !shopId) return { data: null, error: null };
  const result = await supabase.from('shops')
    .select('prep_capacity_work_minutes_per_10m')
    .eq('id', shopId)
    .maybeSingle();
  return { data: result.data?.prep_capacity_work_minutes_per_10m ?? null, error: result.error };
}

export async function fetchShopPrepConfig(shopId) {
  if (!supabase || !shopId) return { data: null, error: null };
  const result = await supabase.from('shops')
    .select('prep_capacity_work_minutes_per_10m, prep_concurrent_orders')
    .eq('id', shopId)
    .maybeSingle();
  return { data: result.data || null, error: result.error };
}

export async function setShopPrepCapacity(shopId, capacity) {
  if (!supabase || !shopId) return { data: null, error: new Error('Canteen is unavailable') };
  return supabase.rpc('set_shop_prep_capacity', {
    p_shop_id: shopId,
    p_work_minutes_per_10m: capacity
  });
}

export async function setShopPrepConcurrency(shopId, concurrentOrders) {
  if (!supabase || !shopId) return { data: null, error: new Error('Canteen is unavailable') };
  return supabase.rpc('set_shop_prep_concurrency', {
    p_shop_id: shopId,
    p_concurrent_orders: concurrentOrders
  });
}

/**
 * Uploads a validated image to <shop_id>/<uuid>.<ext>, executes upsert_food_item_with_inventory RPC,
 * cleans up newly uploaded orphan on RPC failure, and removes replaced old image after success.
 */
export async function saveFoodItemWithOptionalImage({
  shopId,
  itemId = null,
  categoryId = null,
  nameEn,
  nameHi,
  descriptionEn = '',
  descriptionHi = '',
  pricePaise,
  existingImageUrl = null,
  existingImagePath = null,
  removeImage = false,
  imageFile = null,
  isAvailable = true,
  isHidden = false,
  trackInventory = false,
  stockQuantity = 0
}) {
  if (!supabase) return { data: null, error: new Error('Supabase not configured') };

  let nextImageUrl = removeImage ? null : existingImageUrl;
  let nextImagePath = removeImage ? null : existingImagePath;
  let uploadedPath = null;

  if (imageFile) {
    const fileCheck = validateFoodImageFile(imageFile);
    if (!fileCheck.ok) {
      return { data: null, error: { code: fileCheck.code, message: fileCheck.code } };
    }

    const uploadFile = await optimizeFoodImage(imageFile);
    uploadedPath = buildFoodImageObjectPath(shopId, uploadFile.type, generateUniqueId());
    const { error: uploadErr } = await supabase.storage
      .from(FOOD_IMAGES_BUCKET)
      .upload(uploadedPath, uploadFile, {
        cacheControl: '31536000',
        contentType: uploadFile.type,
        upsert: false
      });

    if (uploadErr) {
      return { data: null, error: { code: 'IMAGE_UPLOAD_FAILED', message: uploadErr.message } };
    }

    const { data: urlData } = supabase.storage.from(FOOD_IMAGES_BUCKET).getPublicUrl(uploadedPath);
    nextImageUrl = urlData?.publicUrl || null;
    nextImagePath = uploadedPath;
  }

  const { data, error } = await supabase.rpc('upsert_food_item_with_inventory', {
    p_shop_id: shopId,
    p_category_id: categoryId,
    p_name_en: nameEn,
    p_name_hi: nameHi,
    p_description_en: descriptionEn,
    p_description_hi: descriptionHi,
    p_price_paise: pricePaise,
    p_image_url: nextImageUrl,
    p_image_path: nextImagePath,
    p_is_available: isAvailable,
    p_is_hidden: isHidden,
    p_track_inventory: trackInventory,
    p_stock_quantity: stockQuantity,
    p_item_id: itemId
  });

  if (error) {
    // Clean up orphaned upload if database transaction failed
    if (uploadedPath) {
      await supabase.storage.from(FOOD_IMAGES_BUCKET).remove([uploadedPath]);
    }
    return { data: null, error };
  }

  // Clean up old replaced/removed image after DB commit
  if ((uploadedPath || removeImage) && existingImagePath && existingImagePath !== nextImagePath) {
    await supabase.storage.from(FOOD_IMAGES_BUCKET).remove([existingImagePath]);
  }

  return { data, error: null };
}

export async function toggleItemAvailability(itemId, isAvailable, isHidden = null) {
  if (!supabase) return { data: null, error: new Error('Supabase not configured') };
  return supabase.rpc('toggle_food_item_availability', {
    p_item_id: itemId,
    p_is_available: isAvailable,
    p_is_hidden: isHidden
  });
}

export async function updateItemStock(itemId, trackInventory, stockQuantity) {
  if (!supabase) return { data: null, error: new Error('Supabase not configured') };
  return supabase.rpc('update_food_item_stock', {
    p_item_id: itemId,
    p_track_inventory: trackInventory,
    p_stock_quantity: stockQuantity
  });
}

export async function archiveFoodItem(item) {
  if (!supabase) return { data: null, error: new Error('Supabase not configured') };
  return supabase.rpc('archive_food_item', { p_item_id: item.id });
}

export const fetchStudentMenu = fetchPublicMenu;

export async function fetchPublicMenu({ force = false } = {}) {
  if (!supabase) return { shops: [], categories: [], items: [], error: new Error('Supabase is not configured.') };
  const controller = new window.AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 12000);
  let result;
  try {
    result = await readCachedPublicMenu(
      () => supabase.rpc('get_public_menu').abortSignal(controller.signal),
      { shops: [], categories: [], items: [] },
      (data) => {
        if (!data || typeof data !== 'object' || Array.isArray(data)) {
          throw new Error('get_public_menu returned an unexpected response shape.');
        }
        return {
          shops: Array.isArray(data.shops) ? data.shops : [],
          categories: Array.isArray(data.categories) ? data.categories : [],
          items: Array.isArray(data.items) ? data.items : []
        };
      },
      { force }
    );
  } finally {
    window.clearTimeout(timeout);
  }
  if (result.error) console.error('[public-menu] RPC failed', { code: result.error.code || 'UNKNOWN' });
  return { ...result.data, error: result.error, stale: result.stale };
}

/** Privacy-safe public aggregates only; never returns order identifiers or customer data. */
export async function fetchPublicShopWorkload() {
  const result = await readCachedPublicWorkload(
    () => supabase.rpc('get_public_shop_workload'),
    { updated_at: '', shops: [] },
    (data) => {
      if (!data || !Array.isArray(data.shops)) throw new Error('Public workload response is invalid.');
      return data;
    }
  );
  if (result.error) console.warn('[public-workload] RPC failed', {
    code: result.error.code || 'UNKNOWN',
    status: Number.isFinite(result.error.status) ? result.error.status : undefined
  });
  return result;
}

export async function fetchPublicFoodPolls() {
  if (!supabase) return { data: [], error: new Error('Supabase is not configured.') };
  if (publicFoodPollRequest) return publicFoodPollRequest;
  publicFoodPollRequest = (async () => {
    try {
      const { data, error } = await supabase.rpc('get_public_food_polls');
      if (error) throw error;
      if (!Array.isArray(data)) throw new Error('Unexpected public poll response.');
      return { data, error: null };
    } catch (error) {
      console.warn('[public-food-polls] RPC failed', { code: error?.code || 'UNKNOWN' });
      return { data: [], error };
    }
  })();
  try {
    return await publicFoodPollRequest;
  } finally {
    publicFoodPollRequest = null;
  }
}

export async function voteFoodPoll(pollId, optionId) {
  if (!supabase) return { data: null, error: new Error('Supabase is not configured.') };
  return supabase.rpc('vote_food_poll', { p_poll_id: pollId, p_option_id: optionId });
}

export async function fetchShopFoodPolls(shopId) {
  if (!supabase || !shopId) return { data: [], error: null };
  const { data, error } = await supabase.rpc('get_shop_food_polls', { p_shop_id: shopId });
  return { data: Array.isArray(data) ? data : [], error };
}

export async function createFoodPoll({ shopId, questionEn, questionHi, options, closesAt }) {
  if (!supabase) return { data: null, error: new Error('Supabase is not configured.') };
  return supabase.rpc('create_food_poll', {
    p_shop_id: shopId,
    p_question_en: questionEn,
    p_question_hi: questionHi,
    p_options: options,
    p_closes_at: closesAt
  });
}

export async function closeFoodPoll(pollId) {
  if (!supabase) return { data: null, error: new Error('Supabase is not configured.') };
  return supabase.rpc('close_food_poll', { p_poll_id: pollId });
}

export async function fetchPublicSurplusOffers() {
  return readCachedPublicSurplusOffers(
    () => supabase.rpc('get_public_surplus_offers'),
    [],
    (data) => Array.isArray(data?.offers) ? data.offers : []
  );
}

export async function fetchShopSurplusOffers(shopId) {
  if (!supabase || !shopId) return { data: [], error: null };
  const { data, error } = await supabase.rpc('get_shop_surplus_offers', { p_shop_id: shopId });
  return { data: Array.isArray(data) ? data : [], error };
}

export async function createSurplusOffer({ shopId, itemId, quantity, discountedPricePaise, collectionDeadline, descriptionEn, descriptionHi, safetyConfirmed }) {
  if (!supabase) return { data: null, error: new Error('Supabase is not configured.') };
  return supabase.rpc('create_surplus_offer', {
    p_shop_id: shopId,
    p_food_item_id: itemId,
    p_quantity: quantity,
    p_discounted_price_paise: discountedPricePaise,
    p_collection_deadline: collectionDeadline,
    p_description_en: descriptionEn,
    p_description_hi: descriptionHi,
    p_safety_confirmed: safetyConfirmed
  });
}

export async function updateSurplusOffer({ offerId, quantity, discountedPricePaise, collectionDeadline, descriptionEn, descriptionHi }) {
  if (!supabase) return { data: null, error: new Error('Supabase is not configured.') };
  return supabase.rpc('update_surplus_offer', {
    p_offer_id: offerId,
    p_remaining_quantity: quantity,
    p_discounted_price_paise: discountedPricePaise,
    p_collection_deadline: collectionDeadline,
    p_description_en: descriptionEn,
    p_description_hi: descriptionHi
  });
}

export async function endSurplusOffer(offerId) {
  if (!supabase) return { data: null, error: new Error('Supabase is not configured.') };
  return supabase.rpc('end_surplus_offer', { p_offer_id: offerId });
}

export function subscribeToMenuUpdates(channelName, shopId, onMenuChanged) {
  if (!supabase) return () => {};

  const filter = shopId ? `shop_id=eq.${shopId}` : undefined;
  const channel = supabase
    .channel(channelName)
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'food_categories', ...(filter ? { filter } : {}) },
      onMenuChanged
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'food_items', ...(filter ? { filter } : {}) },
      onMenuChanged
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'inventory' },
      onMenuChanged
    )
    .subscribe();

  return () => {
    supabase.removeChannel(channel);
  };
}
