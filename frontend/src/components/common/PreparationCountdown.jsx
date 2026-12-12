import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { formatDateTimeIST } from '../../i18n/formatters.js';
import { remainingPreparationSeconds } from '../../lib/preparation.js';

export default function PreparationCountdown({ order }) {
  const { t, i18n } = useTranslation('orders');
  const deadline = order.status === 'PREPARING' ? order.preparation_due_at : null;
  const [now, setNow] = useState(Date.now);

  useEffect(() => {
    if (!deadline) return undefined;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [deadline]);

  if (!deadline) return null;
  const remaining = remainingPreparationSeconds(deadline, now);
  const format = new Intl.NumberFormat(i18n.language, { minimumIntegerDigits: 2 });
  const time = [Math.floor(remaining / 60), remaining % 60].map((part) => format.format(part)).join(':');
  return (
    <div className="my-2 text-sm font-semibold tabular-nums" aria-live="off">
      <p>{t('preparation.remaining', { time })}</p>
      <p>{t('preparation.estimate', { date: formatDateTimeIST(deadline, i18n.language) })}</p>
    </div>
  );
}
