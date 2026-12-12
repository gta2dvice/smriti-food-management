import { useEffect, useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { useTranslation } from 'react-i18next';
import { formatCurrencyPaise, formatDateTimeIST, formatNumber } from '../../i18n/formatters.js';
import { remainingPreparationSeconds } from '../../lib/preparation.js';
import './OrderTracker.css';

const stages = ['confirmed', 'preparing', 'ready', 'collected'];

function Countdown({ readyAt, status, statusLabel }) {
  const { t, i18n } = useTranslation('orders');
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const seconds = remainingPreparationSeconds(readyAt, now);
  const digits = new Intl.NumberFormat(i18n.language, { minimumIntegerDigits: 2, useGrouping: false });
  const time = [Math.floor(seconds / 60), seconds % 60].map((part) => digits.format(part)).join(':');
  return (
    <>
      <div className="order-tracker__headline" role="timer" aria-live="off"
        aria-label={t('tracker.timeRemaining', { time })}>
        {seconds ? time : t('tracker.soon')}
      </div>
      <p className="order-tracker__status" aria-live="polite">
        {seconds ? (statusLabel || t(`tracker.status.${status}`)) : t('tracker.almostThere')}
      </p>
      <p className="order-tracker__muted">{t('tracker.estimate')}</p>
    </>
  );
}

export default function OrderTracker({
  token, canteenName, status, statusLabel, readyAt, items = [], totalPaise, paid, paymentLabel,
  qrValue, qrEligible = Boolean(qrValue), qrLoading, qrError, qrExpiresAt, onQrRetry,
  loading, error, onRetry, children
}) {
  const { t, i18n } = useTranslation(['orders', 'common', 'qr']);
  const current = stages.indexOf(status);
  const showQr = Boolean(paid && qrEligible && status !== 'collected');
  const hasCountdown = ['confirmed', 'preparing'].includes(status) && Number.isFinite(Date.parse(readyAt));

  if (loading || error) {
    return (
      <section className="order-tracker" aria-busy={loading || undefined}>
        {loading ? (
          <>
            <p role="status">{t('common:loading')}</p>
            <div className="order-tracker__skeleton" aria-hidden="true" />
          </>
        ) : (
          <div role="alert">
            <p>{t('orders:tracker.loadError')}</p>
            {onRetry && <button type="button" onClick={onRetry}>{t('common:retry')}</button>}
          </div>
        )}
      </section>
    );
  }

  const tokenLabel = token && t('orders:tracker.token', { token: String(token).replace(/^#/, '') });
  return (
    <section className="order-tracker">
      <header className="order-tracker__top">
        <span>{canteenName}</span>
        {status !== 'ready' && tokenLabel && <span className="order-tracker__muted">{tokenLabel}</span>}
      </header>
      <div className={showQr ? 'order-tracker__hero order-tracker__hero--qr' : 'order-tracker__hero'}>
        {showQr && (
          <div className="order-tracker__pickup">
            {qrValue && !qrError && (
              <QRCodeSVG value={qrValue} size={220} level="M" marginSize={4}
                fgColor="#000000" bgColor="#ffffff" className="order-tracker__qr" role="img"
                aria-label={tokenLabel
                  ? t('orders:tracker.qrLabel', { token: String(token).replace(/^#/, '') })
                  : t('qr:student.ticketTitle')} />
            )}
            {qrValue && !qrError && qrExpiresAt && (
              <p className="order-tracker__muted">
                {t('qr:student.expiresAt')} · {formatDateTimeIST(qrExpiresAt, i18n.language)}
              </p>
            )}
            {qrLoading && <p role="status" className="order-tracker__muted">{t('qr:student.loadingQr')}</p>}
            {qrError && (
              <div role="alert" className="order-tracker__muted">
                <p>{t([`qr:student.errors.${qrError}`, 'qr:student.loadError'])}</p>
                <button type="button" onClick={onQrRetry}>{t('common:retry')}</button>
              </div>
            )}
          </div>
        )}
        <div className="order-tracker__summary">
          {hasCountdown ? (
            <Countdown key={readyAt} readyAt={readyAt} status={status} statusLabel={statusLabel} />
          ) : (
            <>
              {status === 'ready' && tokenLabel && (
                <div className="order-tracker__headline" aria-label={tokenLabel}>#{String(token).replace(/^#/, '')}</div>
              )}
              <p className="order-tracker__status" aria-live="polite">
                {statusLabel || (current >= 0 && t(`orders:tracker.status.${status}`))}
              </p>
            </>
          )}
        </div>
      </div>

      {current >= 0 && (
        <ol className="order-tracker__stages" aria-label={t('orders:student.orderProgress')}>
          {stages.map((stage, index) => (
            <li key={stage} className={index <= current ? 'order-tracker__stage--reached' : undefined}
              aria-current={index === current ? 'step' : undefined}>
              {t(`orders:tracker.stage.${stage}`)}
            </li>
          ))}
        </ol>
      )}
      <ul className="order-tracker__items">
        {items.map(({ id, name, qty, price }) => (
          <li key={id || name} className="order-tracker__row">
            <span>{name} × {formatNumber(qty, i18n.language)}</span>
            <span>{formatCurrencyPaise(price, i18n.language)}</span>
          </li>
        ))}
      </ul>
      <div className="order-tracker__total order-tracker__row">
        <span>{t('orders:tracker.total')} {(paid || paymentLabel) && (
          <small className="order-tracker__muted">{paid ? t('orders:paymentStatus.PAID') : paymentLabel}</small>
        )}</span>
        {totalPaise != null && <span>{formatCurrencyPaise(totalPaise, i18n.language)}</span>}
      </div>
      {children && <div className="order-tracker__actions">{children}</div>}
    </section>
  );
}
