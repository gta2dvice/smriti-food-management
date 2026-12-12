import { useTranslation } from 'react-i18next';
import { formatCurrencyPaise } from '../../i18n/formatters.js';

const budgetOptions = [3000, 5000, 10000, 15000];
const fieldClass = 'min-h-10 min-w-0 max-w-full rounded-lg border border-stone-300 bg-white px-3 text-sm text-stone-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-700';

function FeatureIcon({ feature }) {
  if (feature === 'quickBreak') return (
    <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" className="h-5 w-5 shrink-0" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M13 2 4.5 13h6l-.5 9 9.5-12h-6L13 2Z" />
    </svg>
  );
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" className="h-5 w-5 shrink-0" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M4 5.5h14a2 2 0 0 1 2 2V20H5a2 2 0 0 1-2-2V5.5a2 2 0 0 1 2-2h13" />
      <path d="M3 8h15m2 4h-5a2 2 0 0 0 0 4h5" />
      <circle cx="16" cy="14" r=".4" fill="currentColor" />
    </svg>
  );
}

export default function StudentMenuShortcuts({
  className = '', openFeature, onToggle, quickBreakLimit, setQuickBreakLimit, budgetChoice,
  setBudgetChoice, customBudget, setCustomBudget
}) {
  const { t, i18n } = useTranslation(['student']);

  return (
    <div className={`min-w-0 w-full sm:w-auto ${className}`}>
      <div className="grid w-full grid-cols-2 gap-2 sm:flex sm:justify-end" role="group" aria-label={t('shortcuts.filters')}>
        {['quickBreak', 'budget'].map((feature) => {
          const selected = openFeature === feature;
          return (
            <button key={feature} type="button" aria-pressed={selected}
              aria-expanded={selected}
              aria-controls={selected ? `student-feature-${feature}` : undefined}
              onClick={() => onToggle(feature)}
              className={`inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-lg border px-3 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-700 sm:w-auto ${selected ? 'border-emerald-800 bg-emerald-50 text-emerald-950' : 'border-stone-300 bg-white text-stone-800 hover:border-emerald-700 hover:bg-stone-50'}`}>
              <FeatureIcon feature={feature} />
              <span>{t(`shortcuts.${feature}.label`)}</span>
            </button>
          );
        })}
      </div>

      {openFeature === 'quickBreak' && (
        <div id="student-feature-quickBreak" className="mt-2 flex min-w-0 flex-wrap justify-start gap-2 sm:justify-end">
          <label className="inline-flex min-w-0 flex-wrap items-center gap-2 text-sm font-medium text-stone-800">
            <span>{t('smart.timeLabel')}</span>
            <select id="quick-break-limit" name="quickBreakLimit" value={quickBreakLimit} onChange={(event) => setQuickBreakLimit(event.target.value)} className={fieldClass}>
              {['any', '5', '10', '15', '20', '30'].map((value) => (
                <option key={value} value={value}>{value === 'any' ? t('smart.noLimit') : t('smart.minutes', { count: Number(value) })}</option>
              ))}
            </select>
          </label>
        </div>
      )}

      {openFeature === 'budget' && (
        <div id="student-feature-budget" className="mt-2 flex min-w-0 flex-wrap justify-start gap-2 sm:justify-end">
          <label className="inline-flex min-w-0 flex-wrap items-center gap-2 text-sm font-medium text-stone-800">
            <span>{t('smart.budgetLabel')}</span>
            <select id="budget-choice" name="budgetChoice" value={budgetChoice} onChange={(event) => setBudgetChoice(event.target.value)} className={fieldClass}>
              <option value="none">{t('smart.noBudget')}</option>
              {budgetOptions.map((paise) => <option key={paise} value={paise}>{t('smart.underBudget', { amount: formatCurrencyPaise(paise, i18n.language) })}</option>)}
              <option value="custom">{t('smart.customBudget')}</option>
            </select>
          </label>
          {budgetChoice === 'custom' && (
            <label className="inline-flex min-w-0 flex-wrap items-center gap-2 text-sm font-medium text-stone-800">
              <span>{t('smart.customAmount')}</span>
              <input id="custom-budget" name="customBudget" type="number" min="1" step="1" value={customBudget} onChange={(event) => setCustomBudget(event.target.value)} className={`${fieldClass} w-28`} />
            </label>
          )}
        </div>
      )}
    </div>
  );
}
