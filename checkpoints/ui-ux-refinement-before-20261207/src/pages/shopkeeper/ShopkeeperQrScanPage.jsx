import { useCallback, useEffect, useRef, useState } from 'react';
import { useOutletContext } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Html5Qrcode } from 'html5-qrcode';
import { formatDateTimeIST } from '../../i18n/formatters.js';
import { formatOrderToken } from '../../lib/orderToken.js';
import { confirmPickupQr, verifyPickupQr } from '../../services/qrService.js';

const SCANNER_ELEMENT_ID = 'smriti-qr-reader';

export default function ShopkeeperQrScanPage({ expectedOrder = null, onBusyChange, onSuccess }) {
  const { t, i18n } = useTranslation(['qr', 'orders']);
  const { activeAssignment, isOnline, reloadOrders, playPickupSuccess, playPickupFailure } = useOutletContext();
  const shopId = activeAssignment?.shop_id;
  const scannerRef = useRef(null);
  const runVerifyRef = useRef(null);
  const isMountedRef = useRef(true);
  const scanLockRef = useRef(false);
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraError, setCameraError] = useState('');
  const [manualQr, setManualQr] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const [continuousMode, setContinuousMode] = useState(false);
  const [lastSuccessOrder, setLastSuccessOrder] = useState('');

  const stopCamera = useCallback(async () => {
    const inst = scannerRef.current;
    if (inst) {
      try {
        if (inst.isScanning) {
          await inst.stop();
        }
        await inst.clear();
      } catch {
        // Ignore teardown errors
      }
      scannerRef.current = null;
    }
    if (isMountedRef.current) setCameraActive(false);
  }, []);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      const inst = scannerRef.current;
      scannerRef.current = null;
      if (inst) {
        const releaseCamera = async () => {
          try {
            if (inst.isScanning) await inst.stop();
            await inst.clear();
          } catch {
            // Ignore camera teardown errors during route changes.
          }
        };
        releaseCamera();
      }
    };
  }, []);

  useEffect(() => {
    if (!isOnline) void stopCamera();
  }, [isOnline, stopCamera]);

  async function runVerify(rawQr, lockHeld = false) {
    if (!isOnline || !shopId || !rawQr?.trim()) {
      if (lockHeld) scanLockRef.current = false;
      return;
    }
    if (!lockHeld && scanLockRef.current) return;
    if (!lockHeld) scanLockRef.current = true;
    setBusy(true);
    onBusyChange?.(true);
    setResult(null);
    setLastSuccessOrder('');
    let completedResult = null;
    try {
      const verified = await verifyPickupQr(rawQr.trim(), shopId, expectedOrder?.id || null);
      if (verified?.outcome !== 'VERIFIED') {
        setResult(verified);
        await playPickupFailure?.();
        return;
      }

      const confirmed = await confirmPickupQr(rawQr.trim(), shopId, expectedOrder?.id || null);
      setResult(confirmed);
      if (confirmed?.ok && confirmed?.outcome === 'COMPLETED') {
        completedResult = confirmed;
        try {
          await reloadOrders?.();
        } catch {
          // The handover is already confirmed by the server; the dashboard can refresh separately.
        }
        await playPickupSuccess?.();
      } else {
        await playPickupFailure?.();
      }
    } catch {
      setResult({ ok: false, outcome: 'ERROR' });
      await playPickupFailure?.();
    } finally {
      setBusy(false);
      onBusyChange?.(false);
      scanLockRef.current = false;
    }

    if (completedResult) {
      if (expectedOrder) {
        await onSuccess?.(completedResult);
      } else if (continuousMode) {
        setLastSuccessOrder(formatOrderToken(completedResult) || '');
        await handleScanNext();
      }
    }
  }

  useEffect(() => {
    runVerifyRef.current = runVerify;
  });

  const startCamera = useCallback(async () => {
    if (!isOnline || !shopId || scannerRef.current) return;
    setCameraError('');
    setResult(null);

    try {
      const scanner = new Html5Qrcode(SCANNER_ELEMENT_ID);
      scannerRef.current = scanner;
      setCameraActive(true);
      await scanner.start(
        { facingMode: 'environment' },
        {
          fps: 10,
          qrbox: (width, height) => {
            const edge = Math.min(width, height, 280);
            return { width: edge, height: edge };
          }
        },
        async (decodedText) => {
          if (scanLockRef.current) return;
          scanLockRef.current = true;
          await stopCamera();
          await runVerifyRef.current?.(decodedText, true);
        },
        () => {
          // Ignore per-frame decode misses
        }
      );
      if (!isMountedRef.current) {
        try {
          if (scanner.isScanning) await scanner.stop();
          await scanner.clear();
        } catch {
          // Finish releasing a camera whose permission prompt resolved after close.
        }
        if (scannerRef.current === scanner) scannerRef.current = null;
        return;
      }
      setCameraActive(true);
    } catch {
      await stopCamera();
      if (isMountedRef.current) setCameraError(t('qr:scanner.cameraError'));
    }
  }, [isOnline, shopId, stopCamera, t]);

  useEffect(() => {
    if (!isOnline || !shopId) return undefined;
    // Defer one tick so React StrictMode's development cleanup can cancel the
    // first mount attempt before starting the real camera session.
    const timer = window.setTimeout(() => { void startCamera(); }, 0);
    return () => window.clearTimeout(timer);
  }, [isOnline, shopId, startCamera]);

  function handleReset() {
    setResult(null);
    setManualQr('');
    setCameraError('');
  }

  async function handleScanNext() {
    await stopCamera();
    handleReset();
    window.requestAnimationFrame(() => startCamera());
  }

  return (
    <div className="mx-auto w-full max-w-xl space-y-3">
      <header className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-stone-200 bg-white p-3 sm:p-4">
        <div>
          <h2 className="text-lg font-bold text-stone-950">{t('qr:scanner.title')}</h2>
          {expectedOrder && (
            <p className="mt-1 text-sm font-semibold text-stone-700">
              {t('qr:scanner.selectedOrderTitle', { order: formatOrderToken(expectedOrder) || t('orders:student.tokenPending') })}
            </p>
          )}
        </div>
        {!expectedOrder && (
          <label className="flex min-h-11 items-center gap-2 text-sm font-semibold text-stone-800">
            <input type="checkbox" checked={continuousMode} onChange={(event) => setContinuousMode(event.target.checked)} className="h-5 w-5 accent-emerald-800" />
            <span>{t('qr:scanner.continuousMode')}</span>
          </label>
        )}
      </header>

      {!isOnline && <p role="status" className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm font-semibold text-amber-950">{t('qr:scanner.offlineWarning')}</p>}

      {lastSuccessOrder && (
        <div role="status" className="rounded-lg border border-emerald-300 bg-emerald-50 px-4 py-3 text-sm font-bold text-emerald-950">
          {t('qr:scanner.continuousReady', { order: lastSuccessOrder })}
        </div>
      )}

      <div id={SCANNER_ELEMENT_ID} className={cameraActive ? 'min-h-64 overflow-hidden rounded-xl border border-stone-300 bg-black' : 'hidden'} />

      {busy && (
        <p role="status" className="rounded-lg border border-stone-200 bg-white px-4 py-3 text-sm font-semibold text-stone-800">
          {t('qr:scanner.verifying')}
        </p>
      )}

      {cameraError && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950">
          <span>{cameraError}</span>
          <button type="button" disabled={!isOnline || busy} onClick={() => void startCamera()} className="min-h-11 rounded-lg border border-amber-500 bg-white px-4 font-bold text-amber-950 disabled:opacity-50">
            {t('qr:scanner.retryCamera')}
          </button>
        </div>
      )}

      {!result && !cameraActive && !cameraError && !busy && isOnline && (
        <p role="status" className="rounded-lg bg-white px-4 py-3 text-sm text-stone-700">{t('qr:scanner.cameraStarting')}</p>
      )}

      {!result && (
        <details className="rounded-lg border border-stone-200 bg-white px-4 py-3">
          <summary className="min-h-11 cursor-pointer py-2 text-sm font-semibold text-stone-800">{t('qr:scanner.troubleshooting')}</summary>
          <p className="mb-3 text-sm leading-6 text-stone-600">{t('qr:scanner.manualHelp')}</p>
          <form
            onSubmit={async (event) => {
              event.preventDefault();
              await stopCamera();
              await runVerify(manualQr);
            }}
            className="space-y-2"
          >
            <label htmlFor="manual-qr-input" className="block text-sm font-medium text-stone-700">{t('qr:scanner.manualLabel')}</label>
            <input
              id="manual-qr-input"
              type="text"
              value={manualQr}
              onChange={(event) => setManualQr(event.target.value)}
              placeholder={t('qr:scanner.manualPlaceholder')}
              className="min-h-11 w-full rounded-lg border border-stone-300 px-3 py-2 text-sm font-mono"
            />
            <button type="submit" disabled={!isOnline || busy || !manualQr.trim()} className="min-h-11 rounded-lg bg-stone-900 px-4 py-2 text-sm font-bold text-white disabled:opacity-50">
              {busy ? t('qr:scanner.verifying') : t('qr:scanner.verifyBtn')}
            </button>
          </form>
        </details>
      )}

      {result?.outcome === 'COMPLETED' && (
        <section role="status" className="space-y-3 rounded-xl border border-emerald-400 bg-emerald-50 p-4 text-emerald-950">
          <h3 className="text-lg font-bold">{t('qr:scanner.completedTitle')}</h3>
          <p className="text-base font-semibold">{formatOrderToken(result) || t('orders:student.tokenPending')} — {t('qr:scanner.completedMsg')}</p>
          <button type="button" onClick={handleScanNext} className="min-h-12 w-full rounded-lg bg-emerald-800 px-4 py-2 text-sm font-bold text-white hover:bg-emerald-900">
            {continuousMode && !expectedOrder ? t('qr:scanner.continuousNextBtn') : t('qr:scanner.scanNextBtn')}
          </button>
        </section>
      )}

      {result?.outcome === 'ALREADY_COLLECTED' && (
        <section className="space-y-3 rounded-xl border border-red-300 bg-red-50 p-4 text-red-950">
          <h3 className="text-lg font-bold">{t('qr:scanner.alreadyCollectedTitle')}</h3>
          <p className="text-sm font-medium">{t('qr:scanner.alreadyCollectedMsg')}</p>
          {formatOrderToken(result) && <p className="text-base font-bold">{formatOrderToken(result)}</p>}
          {result.collected_at && <p className="text-sm">{t('qr:scanner.collectedAt')}: {formatDateTimeIST(result.collected_at, i18n.language)}</p>}
          {result.verified_by_name && <p className="text-sm">{t('qr:scanner.verifiedBy')}: {result.verified_by_name}</p>}
          <button type="button" onClick={handleScanNext} className="min-h-12 w-full rounded-lg bg-red-800 px-4 py-2 text-sm font-bold text-white">
            {t('qr:scanner.scanNextBtn')}
          </button>
        </section>
      )}

      {result && !['COMPLETED', 'ALREADY_COLLECTED'].includes(result.outcome) && (
        <section role="alert" className="space-y-3 rounded-xl border border-red-300 bg-red-50 p-4 text-red-950">
          <h3 className="text-lg font-bold">{result?.outcome === 'MISMATCH' ? t('qr:scanner.orderMismatchTitle') : result?.outcome === 'ERROR' ? t('qr:scanner.errorTitle') : t('qr:scanner.ineligibleTitle')}</h3>
          <p className="text-sm leading-6">{result?.outcome === 'MISMATCH' ? t('qr:scanner.orderMismatchMsg') : result?.outcome === 'ERROR' ? t('qr:scanner.networkError') : t('qr:scanner.ineligibleMsg')}</p>
          <button type="button" onClick={handleScanNext} className="min-h-12 w-full rounded-lg bg-stone-900 px-4 py-2 text-sm font-bold text-white">
            {t('qr:scanner.scanNextBtn')}
          </button>
        </section>
      )}
    </div>
  );
}
