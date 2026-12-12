export function canCollectOrder(order) {
  return order?.payment_status === 'PAID' &&
    ['ACCEPTED', 'PREPARING', 'READY_FOR_PICKUP'].includes(order.status);
}

export function remainingPreparationSeconds(deadline, now = Date.now()) {
  return Math.max(0, Math.ceil((Date.parse(deadline) - now) / 1000));
}

export function qrAnnouncement(result) {
  if (result.outcome === 'INSPECTED') return canCollectOrder(result.order) ? 'correct' : 'notReady';
  if (result.ok === true && result.outcome === 'COMPLETED') return 'collected';
  if (result.outcome === 'ALREADY_COLLECTED') return 'alreadyCollected';
  const messages = {
    QR_ORDER_MISMATCH: 'wrongOrder',
    QR_EXPIRED: 'expired',
    QR_INVALID: 'invalid',
    QR_INVALID_SIGNATURE: 'invalid',
    QR_REVOKED: 'invalid',
    QR_WRONG_SHOP: 'wrongShop',
    QR_UNPAID: 'notReady',
    QR_INELIGIBLE: 'notReady'
  };
  return messages[result.code] ?? 'failure';
}
