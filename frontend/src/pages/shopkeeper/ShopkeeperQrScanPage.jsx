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
  const [torchAvailable, setTorchAvailable] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const [torchBusy, setTorchBusy] = useState(false);
  const [torchError, setTorchError] = useState(false);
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
          await session.torchTask;
          if (session.torchOn) {
            try {
              await session.torch.apply(false);
            } catch {
              // Stopping the stream below also turns off the flashlight.
            }
          }
          if (session.scanner?.isScanning) await session.scanner.stop();
          session.scanner?.clear();
        } catch {
          // The browser may have already released the stream.
        } finally {
          if (cameraRef.current === session) {
            cameraRef.current = null;
            if (mountedRef.current) {
              setTorchAvailable(false);
              setTorchOn(false);
              setTorchBusy(false);
              setTorchError(false);
              setCameraPhase('idle');
            }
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
      if (mountedRef.current && !session.cancelled) {
        try {
          const torch = session.scanner.getRunningTrackCameraCapabilities().torchFeature();
          if (torch.isSupported()) {
            session.torch = torch;
            setTorchAvailable(true);
          }
        } catch {
          // Torch support is optional even when the camera is running.
        }
        setCameraPhase('active');
      }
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

  async function toggleTorch() {
    const session = cameraRef.current;
    if (!session?.torch || session.cancelled || session.torchTask) return;
    setTorchBusy(true);
    setTorchError(false);
    const next = !session.torchOn;
    session.torchTask = Promise.resolve().then(() => session.torch.apply(next)).then(() => {
      session.torchOn = next;
      if (mountedRef.current && !session.cancelled) setTorchOn(next);
    }).catch(() => {
      if (mountedRef.current && !session.cancelled) setTorchError(true);
    }).finally(() => {
      session.torchTask = null;
      if (mountedRef.current && !session.cancelled) setTorchBusy(false);
    });
    await session.torchTask;
  }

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
  const ready = order?.status === 'READY_FOR_PICKUP';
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
      <div className="relative">
        <div id={readerId} className={cameraPhase !== 'idle' && !result ? 'w-full overflow-hidden rounded-xl border border-stone-300 bg-black' : 'hidden'} />
        {torchAvailable && cameraPhase === 'active' && !result && !busy && (
          <button type="button" onClick={() => void toggleTorch()} disabled={torchBusy}
            aria-label={t('qr:scanner.torch')} aria-pressed={torchOn}
            className={`absolute right-3 top-3 z-10 inline-flex min-h-12 min-w-12 items-center justify-center rounded-xl border-2 border-white shadow focus-visible:ring-4 focus-visible:ring-white ${torchOn ? 'bg-amber-100 text-amber-950' : 'bg-black text-white'}`}>
            <svg aria-hidden="true" viewBox="0 0 24 24" className="h-7 w-7" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M9 13 6 9V6h12v3l-3 4v7H9zm-3-4h12M12 2v1M5 3l1 1m13-1-1 1" />
            </svg>
          </button>
        )}
      </div>
      {torchError && !result && <p role="status" className="text-sm text-amber-900">{t('qr:scanner.torchFailed')}</p>}
      {busy && (
        <div role="status" className="flex items-center gap-3 rounded-lg border border-stone-200 bg-white px-4 py-3 font-semibold text-stone-800">
          <span aria-hidden="true" className="h-6 w-6 shrink-0 rounded-full border-2 border-current border-r-transparent motion-safe:animate-spin" />
          {t(busy === 'confirm' ? 'qr:scanner.confirming' : 'qr:scanner.checkingShort')}
        </div>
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
          <ResultHeading kind={ready ? 'success' : 'waiting'} label={t(ready
            ? 'qr:scanner.readyShort' : order.status === 'NEW' ? 'qr:scanner.awaitingShort' : 'qr:scanner.preparingShort')} />
          <p className="text-4xl font-extrabold tabular-nums">{formatOrderToken(order) || t('orders:student.tokenPending')}</p>
          <PreparationCountdown order={order} />
          <h4 className="font-bold">{t('orders:student.itemsLabel')}</h4>
          <ul className="divide-y divide-stone-200">
            {result.items.map((item) => (
              <li key={item.id} className="flex min-h-12 items-center gap-3 py-2">
                <strong className="shrink-0 text-2xl tabular-nums">{formatNumber(item.quantity, lang)}×</strong>
                <span className="min-w-0 break-words font-semibold">{getLocalizedText(item, 'name_en', 'name_hi', lang)}</span>
              </li>
            ))}
          </ul>
          {order.special_instructions && (
            <div className="rounded-lg bg-amber-50 p-3 text-amber-950"><h4 className="font-bold">{t('orders:shopkeeper.instructions')}</h4><p className="whitespace-pre-wrap break-words">{order.special_instructions}</p></div>
          )}
          <p className="font-semibold">{t(canCollectOrder(order) ? 'qr:scanner.handoverAllowed' : 'qr:scanner.acceptOnDashboard')}</p>
          {handoverError && <p role="alert" className="text-sm text-red-800">{t('qr:scanner.confirmFailed')}</p>}
          <details className="rounded-lg border border-stone-200 px-3">
            <summary className="min-h-11 cursor-pointer py-2 font-semibold">{t('qr:scanner.details')}</summary>
            <dl className="grid grid-cols-2 gap-2 pb-3 text-sm">
              <div><dt>{t('qr:scanner.verifiedPayment')}</dt><dd>{t(`orders:paymentStatus.${order.payment_status}`)}</dd></div>
              <div><dt>{t('orders:student.placedAt')}</dt><dd>{formatDateTimeIST(order.placed_at, lang)}</dd></div>
              {order.customer_name && <div><dt>{t('orders:shopkeeper.customer')}</dt><dd>{order.customer_name}</dd></div>}
              {order.payment_verified_at && <div><dt>{t('qr:scanner.paymentVerifiedAt')}</dt><dd>{formatDateTimeIST(order.payment_verified_at, lang)}</dd></div>}
              <div><dt>{t('orders:cart.totalPaid')}</dt><dd>{formatCurrencyPaise(order.total_paise, lang)}</dd></div>
              <div className="col-span-2"><dt>{t('qr:scanner.orderId')}</dt><dd className="break-all font-mono text-xs">{order.id}</dd></div>
            </dl>
          </details>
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
          <ResultHeading kind={result.outcome === 'COMPLETED' ? 'success' : 'error'}
            label={t(result.outcome === 'COMPLETED' ? 'qr:scanner.completedTitle' : 'qr:scanner.alreadyCollectedTitle')} />
          {result.collected_at && (
            <details><summary className="min-h-11 cursor-pointer py-2">{t('qr:scanner.details')}</summary>
              <p>{t('qr:scanner.collectedAt')} · {formatDateTimeIST(result.collected_at, lang)}</p></details>
          )}
          {scanNext}
        </section>
      )}

      {result && !order && !['COMPLETED', 'ALREADY_COLLECTED'].includes(result.outcome) && (
        <section role="alert" className="space-y-3 rounded-xl border border-red-300 bg-red-50 p-4 text-red-950">
          <ResultHeading kind="error" label={t([`qr:scanner.shortErrors.${result.code || result.error}`, 'qr:scanner.errorTitle'])} />
          {!['QR_INVALID', 'QR_INVALID_SIGNATURE', 'QR_EXPIRED', 'QR_WRONG_SHOP', 'QR_ORDER_MISMATCH'].includes(result.code) && (
            <p className="text-sm leading-6">{t([`qr:scanner.errors.${result.code || result.error}`, 'qr:scanner.inspectionFailed'])}</p>
          )}
          {result.outcome === 'MISMATCH' && result.scanned_token_number != null && (
            <p>{t('qr:scanner.scannedOrderTitle', { order: formatOrderToken({ customer_token_number: result.scanned_token_number }) })}</p>
          )}
          {scanNext}
        </section>
      )}
    </div>
  );
}

function ResultHeading({ kind, label }) {
  const tone = kind === 'success' ? 'bg-emerald-100 text-emerald-900'
    : kind === 'waiting' ? 'bg-amber-100 text-amber-950' : 'bg-red-100 text-red-900';
  const path = kind === 'success' ? 'm5 12 4 4L19 6'
    : kind === 'waiting' ? 'M12 7v5l3 2M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0'
      : 'm6 6 12 12M18 6 6 18';
  return (
    <h3 className="flex items-center gap-3 text-xl font-extrabold">
      <span className={`inline-flex h-14 w-14 shrink-0 items-center justify-center rounded-full ${tone}`}>
        <svg aria-hidden="true" viewBox="0 0 24 24" className="h-9 w-9" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d={path} /></svg>
      </span>
      {label}
    </h3>
  );
}
