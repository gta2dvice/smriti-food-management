import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../../contexts/AuthContext.jsx';
import { ROLES } from '../../lib/roles.js';
import { formatDateTimeIST } from '../../i18n/formatters.js';
import { formatOrderToken } from '../../lib/orderToken.js';
import { fetchStudentNotifications, fetchStudentNotificationOrders, markStudentNotificationRead, subscribeStudentNotifications } from '../../services/studentFeatureService.js';

function BellIcon() {
  return <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" className="h-5 w-5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M18 9a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4" /></svg>;
}

export default function StudentNotificationCenter() {
  const { t, i18n } = useTranslation(['student']);
  const { profile } = useAuth();
  const [open, setOpen] = useState(false);
  const [notifications, setNotifications] = useState([]);
  const [browserPermission, setBrowserPermission] = useState(() => typeof window !== 'undefined' && 'Notification' in window ? window.Notification.permission : 'unsupported');

  const addNotification = useCallback(async (row, announce = false) => {
    let token = '';
    if (row.order_id) {
      const { data } = await fetchStudentNotificationOrders([row.order_id]);
      token = formatOrderToken(data?.[0]) || '';
    }
    const next = { ...row, token };
    setNotifications((current) => current.some((item) => item.id === next.id) ? current : [next, ...current].slice(0, 20));
    if (announce && browserPermission === 'granted' && typeof window !== 'undefined' && 'Notification' in window) {
      try { new window.Notification(t('student:notifications.readyTitle'), { body: t('student:notifications.readyBody', { token: token || '—' }), tag: `smriti-order-ready-${row.id}` }); } catch { /* In-app notification remains available. */ }
    }
  }, [browserPermission, t]);

  useEffect(() => {
    if (profile?.role !== ROLES.STUDENT || !profile.id) { setNotifications([]); return undefined; }
    let active = true;
    fetchStudentNotifications(profile.id).then(async ({ data, error }) => {
      if (!active || error) return;
      const rows = data || [];
      const orderIds = [...new Set(rows.map((row) => row.order_id).filter(Boolean))];
      const { data: orders } = await fetchStudentNotificationOrders(orderIds);
      if (!active) return;
      const tokenByOrder = new Map((orders || []).map((order) => [order.id, formatOrderToken(order) || '']));
      const loaded = rows.map((row) => ({ ...row, token: tokenByOrder.get(row.order_id) || '' }));
      setNotifications((current) => {
        const byId = new Map(loaded.map((row) => [row.id, row]));
        for (const row of current) byId.set(row.id, row);
        return [...byId.values()].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at)).slice(0, 20);
      });
    }).catch(() => {});
    const unsubscribe = subscribeStudentNotifications(profile.id, (row) => { if (active) void addNotification(row, true); });
    return () => { active = false; unsubscribe(); };
  }, [addNotification, profile?.id, profile?.role]);

  if (profile?.role !== ROLES.STUDENT) return null;
  const unread = notifications.filter((notification) => !notification.is_read).length;
  const canNotify = browserPermission !== 'unsupported';

  async function openOrder(notification) {
    if (!notification.is_read) {
      await markStudentNotificationRead(profile.id, notification.id);
      setNotifications((current) => current.map((item) => item.id === notification.id ? { ...item, is_read: true } : item));
    }
    setOpen(false);
  }

  async function enableBrowserAlerts() {
    if (typeof window === 'undefined' || !('Notification' in window)) return;
    const permission = await window.Notification.requestPermission();
    setBrowserPermission(permission);
  }

  return <div className="relative">
    <button type="button" onClick={() => setOpen((value) => !value)} aria-label={t('student:notifications.open', { count: unread })} aria-expanded={open} className="relative inline-flex h-11 w-11 items-center justify-center rounded-lg border border-stone-200 text-stone-700 hover:bg-stone-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-700">
      <BellIcon />
      {unread > 0 && <span className="absolute -right-1 -top-1 inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-red-700 px-1 text-[11px] font-bold text-white">{unread > 9 ? '9+' : unread}</span>}
    </button>
    {open && <section className="absolute right-0 top-full z-50 mt-2 w-[min(23rem,calc(100vw-1.5rem))] overflow-hidden rounded-xl border border-stone-200 bg-white text-stone-950 shadow-xl" aria-label={t('student:notifications.title')}>
      <div className="flex items-center justify-between gap-2 border-b border-stone-200 px-4 py-3">
        <h2 className="font-bold">{t('student:notifications.title')}</h2>
        {canNotify && browserPermission === 'default' && <button type="button" onClick={enableBrowserAlerts} className="min-h-9 rounded-lg border border-stone-300 px-2.5 text-xs font-semibold text-stone-800">{t('student:notifications.enableBrowser')}</button>}
      </div>
      {notifications.length === 0 ? <p className="px-4 py-5 text-sm text-stone-600">{t('student:notifications.empty')}</p> : <ul className="max-h-[60vh] divide-y divide-stone-100 overflow-y-auto">
        {notifications.map((notification) => <li key={notification.id} className={notification.is_read ? '' : 'bg-emerald-50/60'}>
          <Link to={notification.order_id ? `/student/orders?pickup_order_id=${encodeURIComponent(notification.order_id)}` : '/student/orders'} onClick={() => { void openOrder(notification); }} className="block px-4 py-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-emerald-700">
            <div className="flex items-start justify-between gap-3"><span className="text-sm font-semibold">{t('student:notifications.readyTitle')}</span>{!notification.is_read && <span aria-label={t('student:notifications.unread')} className="mt-1 h-2 w-2 shrink-0 rounded-full bg-emerald-700" />}</div>
            <p className="mt-1 text-sm text-stone-700">{t('student:notifications.readyBody', { token: notification.token || '—' })}</p>
            <p className="mt-1 text-xs text-stone-500">{formatDateTimeIST(notification.created_at, i18n.language)}</p>
          </Link>
        </li>)}
      </ul>}
      {browserPermission === 'denied' && <p className="border-t border-stone-200 px-4 py-2 text-xs text-stone-600">{t('student:notifications.permissionDenied')}</p>}
    </section>}
  </div>;
}
