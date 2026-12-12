import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { useOutletContext } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Html5Qrcode, Html5QrcodeSupportedFormats } from 'html5-qrcode';
import { formatCurrencyPaise, formatDateTimeIST, formatNumber } from '../../i18n/formatters.js';
import { getLocalizedText } from '../../i18n/localizedContent.js';
import { formatOrderToken } from '../../lib/orderToken.js';
import PreparationCountdown from '../../components/common/PreparationCountdown.jsx';
import { canCollectOrder, qrAnnouncement } from '../../lib/preparation.js';
import { confirmPickupQr, inspectOrderQr } from '../../services/qrService.js';

export default function ShopkeeperQrScanPage({ expectedOrder = null, onBusyChange }) {
  const { activeAssignment, isOnline, reloadOrders, announceQr } = useOutletContext();
  const shopId = activeAssignment?.shop_id;
  return (
    <OrderQrInspector
      key={`${shopId}:${expectedOrder?.id}`}
      shopId={shopId}
      expectedOrder={expectedOrder}
      onBusyChange={onBusyChange}
      isOnline={isOnline}
      reloadOrders={reloadOrders}
      announceQr={announceQr}
    />
  );
}

function OrderQrInspector({ shopId, expectedOrder, onBusyChange, isOnline, reloadOrders, announceQr }) {
  const { t, i18n } = useTranslation(['qr', 'orders']);
  const readerId = useId();
  const cameraRef = useRef(null);
  const performScanRef = useRef(null);
  const mountedRef = useRef(false);
  const requestRef = useRef(false);
  const inspectedQrRef = useRef('');
  const lastCollectedQrRef = useRef('');
  const [cameraPhase, setCameraPhase] = useState('idle');
  const [cameraError, setCameraError] = useState('');
  const [manualQr, setManualQr] = useState('');
  const [busy, setBusy] = useState('');
  const [result, setResult] = useState(null);
  const [handoverError, setHandoverError] = useState(false);
  const lang = i18n.language;

  const stopCamera = useCallback(async () => {
    const session = cameraRef.current;
    if (!session) return;
    if (!session.closing) {
      session.cancelled = true;
      session.closing = (async () => {
        try {
          await session.started.catch(() => {});
          if (session.scanner?.isScanning) await session.scanner.stop();
          session.scanner?.clear();
        } catch {
          // The browser may have already released the stream.
        } finally {
          if (cameraRef.current === session) {
            cameraRef.current = null;
            if (mountedRef.current) setCameraPhase('idle');
          }
        }
      })();
    }
    await session.closing;
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      void stopCamera();
    };
  }, [stopCamera]);

  const startCamera = useCallback(async () => {
    if (!isOnline || !shopId || cameraRef.current || requestRef.current) return;
    if (!window.isSecureContext || !window.navigator.mediaDevices?.getUserMedia) {
      setCameraError(window.isSecureContext ? 'cameraUnavailable' : 'cameraInsecure');
      return;
    }

    setCameraError('');
    setCameraPhase('starting');
    const session = { scanner: null, cancelled: false, started: null, closing: null };
    cameraRef.current = session;
    session.started = (async () => {
      // Let the reader become visible before the library measures its width.
      await new Promise((resolve) => window.requestAnimationFrame(resolve));
      if (session.cancelled || !mountedRef.current) return;
      session.scanner = new Html5Qrcode(readerId, {
        formatsToSupport: [Html5QrcodeSupportedFormats.QR_CODE]
      });
      await session.scanner.start(
        { facingMode: 'environment' },
        { fps: 10 },
        (decodedText) => {
          if (!session.cancelled && decodedText.trim() !== lastCollectedQrRef.current) {
            void performScanRef.current?.(decodedText);
          }
        },
        () => { /* A frame without a complete QR is normal. */ }
      );
    })();

    try {
      await session.started;
      if (mountedRef.current && !session.cancelled) setCameraPhase('active');
    } catch (error) {
      const wasCancelled = session.cancelled;
      await stopCamera();
      if (!wasCancelled && mountedRef.current) {
        const detail = String(error);
        setCameraError(/NotAllowedError|Permission denied/i.test(detail)
          ? 'cameraPermission'
          : /NotFoundError|DevicesNotFoundError/i.test(detail) ? 'cameraUnavailable' : 'cameraError');
      }
    }
  }, [isOnline, shopId, readerId, stopCamera]);

  useEffect(() => {
    if (!isOnline) void stopCamera();
  }, [isOnline, stopCamera]);

  useEffect(() => {
    if (!isOnline || !shopId || cameraPhase !== 'idle' || cameraError || result || busy) return undefined;
    const timer = window.setTimeout(() => { void startCamera(); }, 0);
    return () => window.clearTimeout(timer);
  }, [busy, cameraError, cameraPhase, isOnline, result, shopId, startCamera]);

  async function performScan(rawQr) {
    const payload = rawQr.trim();
    if (!isOnline || !shopId || !payload || requestRef.current) return;
    requestRef.current = true;
    setBusy('inspect');
    onBusyChange?.(true);
    setCameraError('');
    setManualQr('');
    try {
      // Verification can proceed while the stream is released.
      void stopCamera();
      const inspection = await inspectOrderQr(payload, shopId, expectedOrder?.id);
      if (!mountedRef.current) return;
      const nextResult = inspection ?? { code: 'VERIFY_FAILED' };
      inspectedQrRef.current = nextResult.outcome === 'INSPECTED' ? payload : '';
      setResult(nextResult);
      speakResult(nextResult);
    } catch {
      if (mountedRef.current) {
        const failure = { code: 'NETWORK_ERROR' };
        setResult(failure);
        speakResult(failure);
      }
    } finally {
      requestRef.current = false;
      if (mountedRef.current) {
        setBusy('');
        onBusyChange?.(false);
      }
    }
  }

  useEffect(() => {
    performScanRef.current = performScan;
  });

  function speakResult(value) {
    const message = qrAnnouncement(value);
    const numbers = new Intl.NumberFormat(lang, { useGrouping: false });
    function spokenNumber(number) {
      return number == null ? '' : numbers.format(number);
    }
    announceQr?.(t(`qr:voice.${message}`, {
      order: spokenNumber(value.order?.customer_token_number ?? value.customer_token_number),
      selected: spokenNumber(expectedOrder?.customer_token_number),
      scanned: spokenNumber(value.scanned_token_number)
    }), ['correct', 'collected'].includes(message));
  }

  async function handleConfirmHandover() {
    const order = result?.outcome === 'INSPECTED' ? result.order : null;
    if (!isOnline || !shopId || requestRef.current || !inspectedQrRef.current ||
        !canCollectOrder(order)) return;

    requestRef.current = true;
    setBusy('confirm');
    onBusyChange?.(true);
    setHandoverError(false);
    try {
      const confirmed = await confirmPickupQr(inspectedQrRef.current, shopId, expectedOrder?.id ?? order.id);
      if (!mountedRef.current) return;
      speakResult(confirmed ?? { code: 'VERIFY_FAILED' });
      if ((confirmed?.ok === true && confirmed.outcome === 'COMPLETED') || confirmed?.outcome === 'ALREADY_COLLECTED') {
        if (confirmed.outcome === 'COMPLETED') lastCollectedQrRef.current = inspectedQrRef.current;
        inspectedQrRef.current = '';
        setResult(confirmed);
        void reloadOrders?.().catch(() => {});
      } else if (confirmed?.outcome && !['ERROR', 'OFFLINE', 'COMPLETED'].includes(confirmed.outcome)) {
        inspectedQrRef.current = '';
        setResult(confirmed);
      } else {
        setHandoverError(true);
      }
    } catch {
      if (mountedRef.current) {
        setHandoverError(true);
        speakResult({ code: 'NETWORK_ERROR' });
      }
    } finally {
      requestRef.current = false;
      if (mountedRef.current) {
        setBusy('');
        onBusyChange?.(false);
      }
    }
  }

  useEffect(() => {
    if (result?.outcome !== 'COMPLETED') return undefined;
    const timeout = window.setTimeout(() => setResult(null), 1600);
    return () => window.clearTimeout(timeout);
  }, [result]);

  function handleScanNext() {
    inspectedQrRef.current = '';
    setHandoverError(false);
    setResult(null);
    setManualQr('');
  }

  const order = result?.outcome === 'INSPECTED' ? result.order : null;
  const [clock, setClock] = useState(() => Date.now());
  const placedAt = order?.placed_at;
  useEffect(() => {
    if (!placedAt) return undefined;
    setClock(Date.now());
    const timer = window.setInterval(() => setClock(Date.now()), 15000);
    return () => window.clearInterval(timer);
  }, [placedAt]);
  const placedAtMs = Date.parse(placedAt);
  const elapsedMinutes = Number.isFinite(placedAtMs)
    ? Math.max(0, Math.floor((clock - placedAtMs) / 60000))
    : null;
  const scanNext = (
    <button type="button" disabled={Boolean(busy)} onClick={handleScanNext} className="min-h-11 rounded-lg border border-stone-300 bg-white px-4 py-2 text-sm font-bold text-stone-900 disabled:opacity-50">
      {t('qr:scanner.scanNextBtn')}
    </button>
  );

  return (
    <div className="mx-auto w-full max-w-xl space-y-3">
      <header className="rounded-xl border border-stone-200 bg-white p-3 sm:p-4">
        <h2 className="text-lg font-bold text-stone-950">{t('qr:scanner.title')}</h2>
        {expectedOrder && (
          <p className="mt-1 text-sm font-semibold text-stone-700">
            {t('qr:scanner.selectedOrderTitle', { order: formatOrderToken(expectedOrder) || t('orders:student.tokenPending') })}
          </p>
        )}
      </header>

      {!isOnline && <p role="status" className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm font-semibold text-amber-950">{t('qr:scanner.offlineWarning')}</p>}
      <div id={readerId} className={cameraPhase !== 'idle' && !result ? 'w-full overflow-hidden rounded-xl border border-stone-300 bg-black' : 'hidden'} />
      {busy && (
        <p role="status" className="rounded-lg border border-stone-200 bg-white px-4 py-3 text-sm font-semibold text-stone-800">
          {t(busy === 'confirm' ? 'qr:scanner.confirming' : 'qr:scanner.verifying')}
        </p>
      )}

      {cameraError && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950">
          <span>{t(`qr:scanner.${cameraError}`)}</span>
          <button type="button" disabled={!isOnline || Boolean(busy)} onClick={() => void startCamera()} className="min-h-11 rounded-lg border border-amber-500 bg-white px-4 font-bold text-stone-900 disabled:opacity-50">
            {t('qr:scanner.retryCamera')}
          </button>
        </div>
      )}

      {!result && cameraPhase !== 'active' && !cameraError && !busy && isOnline && shopId && (
        <p role="status" className="rounded-lg bg-white px-4 py-3 text-sm text-stone-700">{t('qr:scanner.cameraStarting')}</p>
      )}

      {!result && (
        <details className="rounded-lg border border-stone-200 bg-white px-4 py-3">
          <summary className="min-h-11 cursor-pointer py-2 text-sm font-semibold text-stone-800">{t('qr:scanner.troubleshooting')}</summary>
          <p className="mb-3 text-sm leading-6 text-stone-600">{t('qr:scanner.manualHelp')}</p>
          <form onSubmit={(event) => { event.preventDefault(); void performScan(manualQr); }} className="space-y-2">
            <label htmlFor={`${readerId}-manual`} className="block text-sm font-medium text-stone-700">{t('qr:scanner.manualLabel')}</label>
            <input id={`${readerId}-manual`} type="text" value={manualQr} onChange={(event) => setManualQr(event.target.value)}
              placeholder={t('qr:scanner.manualPlaceholder')} autoCapitalize="none" autoCorrect="off" spellCheck={false}
              className="min-h-11 w-full rounded-lg border border-stone-300 px-3 py-2 text-sm font-mono"
            />
            <button type="submit" disabled={!isOnline || Boolean(busy) || !manualQr.trim()} className="min-h-11 rounded-lg bg-stone-900 px-4 py-2 text-sm font-bold text-white disabled:opacity-50">
              {t('qr:scanner.verifyBtn')}
            </button>
          </form>
        </details>
      )}

      {order && (
        <section className="space-y-3 rounded-xl border border-stone-200 bg-white p-4 text-stone-950">
          <h3 className="text-lg font-bold text-emerald-800">{t('qr:scanner.verifiedTitle')}</h3>
          <PreparationCountdown order={order} />
          <dl className="grid grid-cols-2 gap-3 text-sm">
            <div><dt>{t('orders:student.orderToken')}</dt><dd className="text-lg font-bold">{formatOrderToken(order) || t('orders:student.tokenPending')}</dd></div>
            <div><dt>{t('qr:scanner.orderStatus')}</dt><dd className="font-bold">{t(`orders:status.${order.status}`)}</dd></div>
            <div><dt>{t('qr:scanner.verifiedPayment')}</dt><dd className="font-bold">{t(`orders:paymentStatus.${order.payment_status}`)}</dd></div>
            <div><dt>{t('orders:student.placedAt')}</dt><dd>{formatDateTimeIST(order.placed_at, lang)}</dd></div>
            {order.customer_name && <div><dt>{t('orders:shopkeeper.customer')}</dt><dd>{order.customer_name}</dd></div>}
            {order.payment_verified_at && <div><dt>{t('qr:scanner.paymentVerifiedAt')}</dt><dd>{formatDateTimeIST(order.payment_verified_at, lang)}</dd></div>}
            {elapsedMinutes !== null && <div><dt>{t('qr:scanner.elapsedSincePlacement')}</dt><dd>{new Intl.NumberFormat(lang, { style: 'unit', unit: 'minute' }).format(elapsedMinutes)}</dd></div>}
            <div className="col-span-2"><dt>{t('qr:scanner.orderId')}</dt><dd className="break-all font-mono text-xs">{order.id}</dd></div>
          </dl>
          <h4 className="font-bold">{t('orders:student.itemsLabel')}</h4>
          <ul className="divide-y divide-stone-200 text-sm">
            {result.items.map((item) => (
              <li key={item.id} className="flex justify-between gap-3 py-2">
                <div>
                  <p className="break-words font-semibold">{getLocalizedText(item, 'name_en', 'name_hi', lang)}</p>
                  <p>{formatNumber(item.quantity, lang)} × {formatCurrencyPaise(item.unit_price_paise, lang)}</p>
                </div>
                <span className="shrink-0 font-bold">{formatCurrencyPaise(item.line_total_paise, lang)}</span>
              </li>
            ))}
          </ul>
          <p className="flex justify-between gap-3 border-t border-stone-200 pt-2 font-bold">
            <span>{t('orders:cart.totalPaid')}</span><span>{formatCurrencyPaise(order.total_paise, lang)}</span>
          </p>
          {order.special_instructions && (
            <div className="text-sm"><h4 className="font-bold">{t('orders:shopkeeper.instructions')}</h4><p className="whitespace-pre-wrap break-words">{order.special_instructions}</p></div>
          )}
          {order.status === 'NEW' && <p className="text-amber-900">{t('qr:scanner.acceptOnDashboard')}</p>}
          {handoverError && <p role="alert" className="text-sm text-red-800">{t('qr:scanner.confirmFailed')}</p>}
          <div className="flex flex-wrap gap-2">
            {canCollectOrder(order) && (
              <button type="button" disabled={!isOnline || Boolean(busy)} onClick={() => void handleConfirmHandover()} className="min-h-11 rounded-lg bg-emerald-800 px-4 py-2 text-sm font-bold text-white disabled:opacity-50">
                {t('qr:scanner.confirmHandoverBtn')}
              </button>
            )}
            {scanNext}
          </div>
        </section>
      )}

      {(result?.outcome === 'COMPLETED' || result?.outcome === 'ALREADY_COLLECTED') && (
        <section role="status" className="space-y-3 rounded-xl border border-stone-200 bg-white p-4 text-stone-950">
          <h3 className="text-lg font-bold">{t(result.outcome === 'COMPLETED' ? 'qr:scanner.completedTitle' : 'qr:scanner.alreadyCollectedTitle')}</h3>
          {result.collected_at && <p>{t('qr:scanner.collectedAt')} · {formatDateTimeIST(result.collected_at, lang)}</p>}
          {scanNext}
        </section>
      )}

      {result && !order && !['COMPLETED', 'ALREADY_COLLECTED'].includes(result.outcome) && (
        <section role="alert" className={`space-y-3 rounded-xl border p-4 ${result.code === 'QR_EXPIRED'
          ? 'border-amber-300 bg-amber-50 text-amber-950'
          : 'border-red-300 bg-red-50 text-red-950'}`}>
          <h3 className="text-lg font-bold">{t('qr:scanner.errorTitle')}</h3>
          <p className="text-sm leading-6">{t([`qr:scanner.errors.${result.code || result.error}`, 'qr:scanner.inspectionFailed'])}</p>
          {result.outcome === 'MISMATCH' && result.scanned_token_number != null && (
            <p>{t('qr:scanner.scannedOrderTitle', { order: formatOrderToken({ customer_token_number: result.scanned_token_number }) })}</p>
          )}
          {scanNext}
        </section>
      )}
    </div>
  );
}
