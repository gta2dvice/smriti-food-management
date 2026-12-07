import { useEffect, useRef, useState } from 'react';
import { useOutletContext } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Html5Qrcode } from 'html5-qrcode';
import { formatCurrencyPaise, formatDateTimeIST } from '../../i18n/formatters.js';
import { getLocalizedText } from '../../i18n/localizedContent.js';
import { confirmPickupQr, verifyPickupQr } from '../../services/qrService.js';

const SCANNER_ELEMENT_ID = 'smriti-qr-reader';

export default function ShopkeeperQrScanPage() {
  const { t, i18n } = useTranslation(['qr', 'orders', 'common']);
  const { activeAssignment, isOnline, reloadOrders } = useOutletContext();
  const shopId = activeAssignment?.shop_id;
  const scannerRef = useRef(null);
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraError, setCameraError] = useState('');
  const [manualQr, setManualQr] = useState('');
  const [scannedQr, setScannedQr] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);

  const stopCamera = async () => {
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
    setCameraActive(false);
  };

  useEffect(() => {
    return () => {
      const inst = scannerRef.current;
      if (inst) {
        inst
          .stop()
          .then(() => inst.clear())
          .catch(() => {});
      }
    };
  }, []);

  async function runVerify(rawQr) {
    if (!isOnline || !shopId || !rawQr?.trim()) return;
    setBusy(true);
    setResult(null);
    setScannedQr(rawQr.trim());
    const res = await verifyPickupQr(rawQr.trim(), shopId);
    setBusy(false);
    setResult(res);
  }

  async function startCamera() {
    if (!isOnline) return;
    setCameraError('');
    setResult(null);

    try {
      const scanner = new Html5Qrcode(SCANNER_ELEMENT_ID);
      scannerRef.current = scanner;
      setCameraActive(true);

      await scanner.start(
        { facingMode: 'environment' },
        { fps: 10, qrbox: { width: 240, height: 240 } },
        async (decodedText) => {
          await stopCamera();
          await runVerify(decodedText);
        },
        () => {
          // Ignore per-frame decode misses
        }
      );
    } catch {
      setCameraActive(false);
      scannerRef.current = null;
      setCameraError(t('qr:scanner.cameraError'));
    }
  }

  async function handleConfirmHandover() {
    if (!isOnline || !shopId || !scannedQr) return;
    setBusy(true);
    const res = await confirmPickupQr(scannedQr, shopId);
    setBusy(false);
    setResult(res);
    if (res?.ok) {
      await reloadOrders?.();
    }
  }

  function handleReset() {
    setResult(null);
    setScannedQr('');
    setManualQr('');
    setCameraError('');
  }

  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <div className="rounded-xl border border-slate-200 bg-white p-5">
        <h2 className="text-xl font-bold text-slate-900">{t('qr:scanner.title')}</h2>
        <p className="mt-1 text-sm text-slate-600">{t('qr:scanner.subtitle')}</p>
      </div>

      {!isOnline && (
        <div className="rounded-xl border border-red-300 bg-red-50 p-4 text-sm font-bold text-red-900">
          {t('qr:scanner.offlineWarning')}
        </div>
      )}

      {!result && (
        <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex flex-wrap gap-3">
            {!cameraActive ? (
              <button
                type="button"
                disabled={!isOnline || busy}
                onClick={startCamera}
                className="min-h-14 flex-1 rounded-xl bg-blue-700 px-6 py-3 text-base font-bold text-white hover:bg-blue-800 disabled:bg-slate-300"
              >
                {t('qr:scanner.startCamera')}
              </button>
            ) : (
              <button
                type="button"
                onClick={stopCamera}
                className="min-h-14 flex-1 rounded-xl border border-red-300 bg-red-50 px-6 py-3 text-base font-bold text-red-700 hover:bg-red-100"
              >
                {t('qr:scanner.stopCamera')}
              </button>
            )}
          </div>

          <div
            id={SCANNER_ELEMENT_ID}
            className={cameraActive ? 'overflow-hidden rounded-xl border border-slate-200' : 'hidden'}
          />

          {cameraError && (
            <p className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
              {cameraError}
            </p>
          )}

          <form
            onSubmit={(e) => {
              e.preventDefault();
              runVerify(manualQr);
            }}
            className="space-y-2 border-t border-slate-200 pt-4"
          >
            <label htmlFor="manual-qr-input" className="block text-xs font-semibold text-slate-600">
              {t('qr:scanner.manualLabel')}
            </label>
            <div className="flex gap-2">
              <input
                id="manual-qr-input"
                type="text"
                value={manualQr}
                onChange={(e) => setManualQr(e.target.value)}
                placeholder={t('qr:scanner.manualPlaceholder')}
                className="flex-1 rounded-lg border border-slate-300 px-3 py-2.5 text-sm font-mono"
              />
              <button
                type="submit"
                disabled={!isOnline || busy || !manualQr.trim()}
                className="min-h-11 rounded-lg bg-slate-900 px-5 py-2 text-sm font-bold text-white hover:bg-slate-800 disabled:bg-slate-300"
              >
                {busy ? t('qr:scanner.verifying') : t('qr:scanner.verifyBtn')}
              </button>
            </div>
          </form>
        </section>
      )}

      {result && result.outcome === 'VERIFIED' && (
        <section className="space-y-4 rounded-xl border-2 border-emerald-600 bg-white p-6 shadow-xs">
          <div className="rounded-lg bg-emerald-50 px-4 py-3">
            <h3 className="text-xl font-bold text-emerald-800">{t('qr:scanner.verifiedTitle')}</h3>
            <p className="mt-1 text-sm font-semibold text-emerald-950">
              #{result.order?.order_number} • {result.order?.customer_name}
            </p>
          </div>

          <ul className="divide-y divide-slate-200 rounded-lg border border-slate-200 bg-slate-50 px-4 py-2 text-sm">
            {(result.items || []).map((item) => (
              <li key={item.id} className="flex justify-between py-2">
                <span className="font-semibold text-slate-900">
                  {getLocalizedText(item, 'name_snapshot_en', 'name_snapshot_hi', i18n.language)} × {item.quantity}
                </span>
                <span className="font-bold text-slate-800">
                  {formatCurrencyPaise(item.line_total_paise, i18n.language)}
                </span>
              </li>
            ))}
          </ul>

          {result.order?.special_instructions && (
            <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs font-medium text-amber-900">
              {t('orders:shopkeeper.instructions')}: {result.order.special_instructions}
            </p>
          )}

          <div className="flex items-center justify-between text-base font-bold text-slate-900">
            <span>{t('orders:cart.totalPayable')}</span>
            <span>{formatCurrencyPaise(result.order?.total_paise, i18n.language)}</span>
          </div>

          <div className="flex flex-wrap gap-3 pt-2">
            <button
              type="button"
              disabled={!isOnline || busy}
              onClick={handleConfirmHandover}
              className="min-h-16 flex-1 rounded-xl bg-emerald-700 px-6 py-3 text-lg font-bold text-white hover:bg-emerald-800 disabled:bg-slate-300"
            >
              {busy ? t('qr:scanner.confirming') : t('qr:scanner.confirmHandoverBtn')}
            </button>
            <button
              type="button"
              onClick={handleReset}
              className="min-h-16 rounded-xl border border-slate-300 px-5 py-3 text-sm font-semibold text-slate-700 hover:bg-slate-100"
            >
              {t('common:back')}
            </button>
          </div>
        </section>
      )}

      {result && result.outcome === 'COMPLETED' && (
        <section className="space-y-4 rounded-xl border-2 border-emerald-600 bg-emerald-50 p-6 text-emerald-950">
          <h3 className="text-xl font-bold text-emerald-800">{t('qr:scanner.completedTitle')}</h3>
          <p className="text-sm font-medium">
            #{result.order_number} — {t('qr:scanner.completedMsg')}
          </p>
          <button
            type="button"
            onClick={handleReset}
            className="min-h-14 w-full rounded-xl bg-emerald-700 px-6 py-3 text-base font-bold text-white hover:bg-emerald-800"
          >
            {t('qr:scanner.scanNextBtn')}
          </button>
        </section>
      )}

      {result && result.outcome === 'ALREADY_COLLECTED' && (
        <section className="space-y-4 rounded-xl border-2 border-red-600 bg-red-50 p-6 text-red-950">
          <h3 className="text-xl font-bold text-red-700">{t('qr:scanner.alreadyCollectedTitle')}</h3>
          <p className="text-sm font-medium">{t('qr:scanner.alreadyCollectedMsg')}</p>
          <div className="space-y-1 rounded-lg bg-white/80 p-3 text-xs text-red-900">
            {result.order_number && <p>#{result.order_number}</p>}
            {result.collected_at && (
              <p>
                {t('qr:scanner.collectedAt')}:{' '}
                {formatDateTimeIST(result.collected_at, i18n.language)}
              </p>
            )}
            {result.verified_by_name && (
              <p>
                {t('qr:scanner.verifiedBy')}: {result.verified_by_name}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={handleReset}
            className="min-h-14 w-full rounded-xl bg-red-700 px-6 py-3 text-base font-bold text-white hover:bg-red-800"
          >
            {t('qr:scanner.scanNextBtn')}
          </button>
        </section>
      )}

      {result &&
        result.outcome !== 'VERIFIED' &&
        result.outcome !== 'COMPLETED' &&
        result.outcome !== 'ALREADY_COLLECTED' && (
          <section className="space-y-4 rounded-xl border-2 border-red-500 bg-red-50 p-6 text-red-950">
            <h3 className="text-xl font-bold text-red-700">{t('qr:scanner.ineligibleTitle')}</h3>
            <p className="text-sm">{t('qr:scanner.ineligibleMsg')}</p>
            <button
              type="button"
              onClick={handleReset}
              className="min-h-14 w-full rounded-xl bg-slate-900 px-6 py-3 text-base font-bold text-white hover:bg-slate-800"
            >
              {t('qr:scanner.scanNextBtn')}
            </button>
          </section>
        )}
    </div>
  );
}
