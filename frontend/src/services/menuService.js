import { supabase } from '../lib/supabase.js';
import { buildFoodImageObjectPath, validateFoodImageFile } from '../lib/menuValidation.js';

const FOOD_IMAGES_BUCKET = 'food-images';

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

    uploadedPath = buildFoodImageObjectPath(shopId, imageFile.type, generateUniqueId());
    const { error: uploadErr } = await supabase.storage
      .from(FOOD_IMAGES_BUCKET)
      .upload(uploadedPath, imageFile, {
        cacheControl: '3600',
        contentType: imageFile.type,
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

export async function fetchStudentMenu() {
  if (!supabase) return { shops: [], categories: [], items: [], error: null };

  const [shopsRes, catsRes, itemsRes] = await Promise.all([
    supabase.from('shops').select('id, code, name_en, name_hi').eq('is_active', true).order('name_en'),
    supabase
      .from('food_categories')
      .select('id, shop_id, name_en, name_hi, description_en, description_hi, sort_order')
      .eq('is_active', true)
      .eq('is_archived', false)
      .order('sort_order', { ascending: true })
      .order('name_en', { ascending: true }),
    supabase
      .from('food_items')
      .select(
        'id, shop_id, category_id, name_en, name_hi, description_en, description_hi, price_paise, image_url, is_available, estimated_prep_minutes, track_inventory, inventory(stock_quantity, reserved_quantity)'
      )
      .eq('is_hidden', false)
      .eq('is_archived', false)
      .order('name_en', { ascending: true })
  ]);

  const error = shopsRes.error || catsRes.error || itemsRes.error || null;
  return {
    shops: shopsRes.data || [],
    categories: catsRes.data || [],
    items: itemsRes.data || [],
    error
  };
}

/** Public menu fields only; availability is derived without returning stock counts. */
export async function fetchPublicMenu() {
  if (!supabase) return { shops: [], categories: [], items: [], error: new Error('Supabase is not configured.') };

  try {
    const { data, error } = await supabase.rpc('get_public_menu');
    if (error) {
      console.error('[public-menu] Supabase RPC failed', {
        code: error.code || 'UNKNOWN'
      });
      return { shops: [], categories: [], items: [], error };
    }

    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      const responseError = new Error('get_public_menu returned an unexpected response shape.');
      console.error('[public-menu] Invalid RPC response');
      return { shops: [], categories: [], items: [], error: responseError };
    }

    return {
      shops: Array.isArray(data.shops) ? data.shops : [],
      categories: Array.isArray(data.categories) ? data.categories : [],
      items: Array.isArray(data.items) ? data.items : [],
      error: null
    };
  } catch (error) {
    console.error('[public-menu] Request threw before returning a Supabase response', {
      name: error?.name || 'UnknownError'
    });
    return { shops: [], categories: [], items: [], error };
  }
}

/** Privacy-safe public aggregates only; never returns order identifiers or customer data. */
export async function fetchPublicShopWorkload() {
  if (!supabase) return { data: null, error: new Error('Supabase is not configured.') };
  const { data, error } = await supabase.rpc('get_public_shop_workload');
  if (error) return { data: null, error };
  if (!data || !Array.isArray(data.shops)) {
    return { data: null, error: new Error('Public workload response is invalid.') };
  }
  return { data, error: null };
}

export async function fetchPublicFoodPolls() {
  if (!supabase) return { data: [], error: new Error('Supabase is not configured.') };
  const { data, error } = await supabase.rpc('get_public_food_polls');
  return { data: Array.isArray(data) ? data : [], error };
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
  if (!supabase) return { data: [], error: new Error('Supabase is not configured.') };
  const { data, error } = await supabase.rpc('get_public_surplus_offers');
  return { data: Array.isArray(data?.offers) ? data.offers : [], error };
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
