import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { getLocalizedText } from '../../i18n/localizedContent.js';
import { getStudentOrderProgress } from '../../lib/orderTracking.js';
import { formatOrderToken } from '../../lib/orderToken.js';
import { fetchOrderQrToken } from '../../services/qrService.js';
import OrderTracker from './OrderTracker.jsx';

const pickupStatuses = ['NEW', 'ACCEPTED', 'PREPARING', 'READY_FOR_PICKUP'];

export default function StudentOrderTicket({ order, children }) {
  const { t, i18n } = useTranslation('orders');
  const paid = order.payment_status === 'PAID';
  const qrEligible = paid && pickupStatuses.includes(order.status);
  const progress = getStudentOrderProgress(order);
  const status = progress === 'queue' ? (order.status === 'ACCEPTED' ? 'confirmed' : undefined) : progress;
  const [attempt, setAttempt] = useState(0);
  const [ticket, setTicket] = useState(null);
  const currentTicket = ticket?.attempt === attempt ? ticket : null;
  const language = i18n.language;

  useEffect(() => {
    if (!qrEligible) return undefined;
    let active = true;
    let expiryTimer;
    async function loadTicket() {
      const result = await fetchOrderQrToken(order.id);
      if (!active) return;

      const expiresAt = Date.parse(result?.expires_at);
      const lifetime = expiresAt - Date.now();
      if (!result?.qr_payload || !Number.isFinite(lifetime) || lifetime <= 0) {
        const error = result?.error || result?.code
          || (result?.qr_payload && Number.isFinite(lifetime) ? 'QR_EXPIRED' : 'QR_ISSUE_FAILED');
        setTicket({ attempt, error });
        return;
      }

      setTicket({ attempt, value: result.qr_payload, expiresAt: result.expires_at });
      expiryTimer = window.setTimeout(() => setTicket({ attempt, error: 'QR_EXPIRED' }), lifetime);
    }
    void loadTicket();
    return () => {
      active = false;
      window.clearTimeout(expiryTimer);
    };
  }, [attempt, order.id, qrEligible]);

  return (
    <OrderTracker
      token={formatOrderToken(order)}
      canteenName={getLocalizedText(order.shops, 'name_en', 'name_hi', language)}
      status={status}
      statusLabel={!status ? t(`status.${order.status}`) : undefined}
      readyAt={order.preparation_due_at}
      items={(order.order_items || []).map((item) => ({
        id: item.id,
        name: getLocalizedText(item, 'name_snapshot_en', 'name_snapshot_hi', language),
        qty: item.quantity,
        price: item.line_total_paise
      }))}
      totalPaise={order.total_paise}
      paid={paid}
      paymentLabel={!paid ? t(`paymentStatus.${order.payment_status}`) : undefined}
      qrEligible={qrEligible}
      qrValue={currentTicket?.value}
      qrExpiresAt={currentTicket?.expiresAt}
      qrError={currentTicket?.error}
      qrLoading={qrEligible && !currentTicket}
      onQrRetry={() => setAttempt((value) => value + 1)}
    >
      {children}
    </OrderTracker>
  );
}
