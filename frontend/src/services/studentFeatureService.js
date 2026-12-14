import { supabase } from '../lib/supabase.js';

let nextNotificationChannelId = 0;

export async function fetchStudentFavorites(studentId) {
  if (!supabase || !studentId) return { data: [], error: new Error('Student account is unavailable.') };
  return supabase.from('student_favorites').select('food_item_id, created_at')
    .eq('user_id', studentId).order('created_at', { ascending: false });
}

export async function addStudentFavorite(studentId, foodItemId) {
  if (!supabase || !studentId || !foodItemId) return { error: new Error('Student account is unavailable.') };
  return supabase.from('student_favorites').upsert({ user_id: studentId, food_item_id: foodItemId }, { onConflict: 'user_id,food_item_id', ignoreDuplicates: true });
}

export async function removeStudentFavorite(studentId, foodItemId) {
  if (!supabase || !studentId || !foodItemId) return { error: new Error('Student account is unavailable.') };
  return supabase.from('student_favorites').delete().eq('user_id', studentId).eq('food_item_id', foodItemId);
}

export async function fetchPopularCampusItems(shopId) {
  if (!supabase || !shopId) return { data: [], error: null };
  return supabase.rpc('get_student_popular_items', { p_shop_id: shopId });
}

export async function fetchHistoricalShopTraffic(shopId) {
  if (!supabase || !shopId) return { data: null, error: new Error('Canteen is unavailable.') };
  return supabase.rpc('get_student_historical_shop_traffic', { p_shop_id: shopId });
}

export async function fetchStudentNotifications(studentId) {
  if (!supabase || !studentId) return { data: [], error: null };
  return supabase.from('notifications')
    .select('id, order_id, type, payload, is_read, created_at')
    .eq('user_id', studentId)
    .eq('type', 'ORDER_READY')
    .order('created_at', { ascending: false })
    .limit(20);
}

export async function fetchStudentNotificationOrder(orderId) {
  if (!supabase || !orderId) return { data: null, error: null };
  return supabase.from('orders').select('id, customer_token_number').eq('id', orderId).maybeSingle();
}

export async function fetchStudentNotificationOrders(orderIds = []) {
  const ids = [...new Set(orderIds.filter(Boolean))];
  if (!supabase || ids.length === 0) return { data: [], error: null };
  return supabase.from('orders').select('id, customer_token_number').in('id', ids);
}

export async function markStudentNotificationRead(studentId, notificationId) {
  if (!supabase || !studentId || !notificationId) return { error: new Error('Notification is unavailable.') };
  return supabase.from('notifications').update({ is_read: true }).eq('user_id', studentId).eq('id', notificationId);
}

export function subscribeStudentNotifications(studentId, onInsert) {
  if (!supabase || !studentId) return () => {};
  const channelId = globalThis.crypto?.randomUUID?.() || `${Date.now()}-${++nextNotificationChannelId}`;
  const channel = supabase.channel(`student-notifications:${studentId}:${channelId}`)
    .on('postgres_changes', {
      event: 'INSERT', schema: 'public', table: 'notifications', filter: `user_id=eq.${studentId}`
    }, (payload) => {
      if (payload.new?.type === 'ORDER_READY') onInsert?.(payload.new);
    })
    .subscribe();
  return () => { void supabase.removeChannel(channel); };
}
