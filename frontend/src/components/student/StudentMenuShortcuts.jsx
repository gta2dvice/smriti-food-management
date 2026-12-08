import { useTranslation } from 'react-i18next';
import { formatCurrencyPaise } from '../../i18n/formatters.js';

const features = ['quickBreak', 'budget', 'saveFood'];
const budgetOptions = [3000, 5000, 10000, 15000];
const fieldClass = 'mt-1 min-h-11 w-full rounded-lg border border-stone-300 bg-white px-3 text-base sm:w-auto';

export default function StudentMenuShortcuts({
  openFeature, onToggle, quickBreakLimit, setQuickBreakLimit, budgetChoice,
  setBudgetChoice, customBudget, setCustomBudget, budgetLimitPaise
}) {
  const { t, i18n } = useTranslation(['student']);
  const timeActive = quickBreakLimit !== 'any';
  const budgetActive = budgetChoice !== 'none';
  const amount = budgetLimitPaise == null ? null : formatCurrencyPaise(budgetLimitPaise, i18n.language);

  function resetBudget() {
    setBudgetChoice('none');
    setCustomBudget('');
  }

  return (
    <div className="space-y-2">
      <div className="grid grid-cols-3 gap-2">
        {features.map((feature) => (
          <button key={feature} type="button" aria-expanded={openFeature === feature}
            aria-controls={openFeature === feature ? `student-feature-${feature}` : undefined}
            onClick={() => onToggle(feature)}
            className={`min-h-14 min-w-0 rounded-xl border px-1.5 py-2 text-center sm:px-3 ${openFeature === feature ? 'border-emerald-700 bg-emerald-50' : 'border-stone-200 bg-white hover:border-emerald-600'}`}>
            <span className="block text-sm font-bold text-emerald-950">{t(`shortcuts.${feature}.label`)}</span>
            <span className="block break-words text-xs leading-snug text-stone-600">{t(`shortcuts.${feature}.description`)}</span>
          </button>
        ))}
      </div>

      {openFeature === 'quickBreak' && (
        <div id="student-feature-quickBreak" className="rounded-xl border border-stone-200 bg-white p-3">
          <label className="block text-sm font-semibold text-stone-800">
            <span className="block">{t('smart.timeLabel')}</span>
            <select value={quickBreakLimit} onChange={(event) => setQuickBreakLimit(event.target.value)} className={fieldClass}>
              {['any', '5', '10', '15', '20', '30'].map((value) => (
                <option key={value} value={value}>{value === 'any' ? t('smart.noLimit') : t('smart.minutes', { count: Number(value) })}</option>
              ))}
            </select>
          </label>
        </div>
      )}

      {openFeature === 'budget' && (
        <div id="student-feature-budget" className="flex flex-wrap gap-3 rounded-xl border border-stone-200 bg-white p-3">
          <label className="block text-sm font-semibold text-stone-800">
            <span className="block">{t('smart.budgetLabel')}</span>
            <select value={budgetChoice} onChange={(event) => setBudgetChoice(event.target.value)} className={fieldClass}>
              <option value="none">{t('smart.noBudget')}</option>
              {budgetOptions.map((paise) => <option key={paise} value={paise}>{t('smart.underBudget', { amount: formatCurrencyPaise(paise, i18n.language) })}</option>)}
              <option value="custom">{t('smart.customBudget')}</option>
            </select>
          </label>
          {budgetChoice === 'custom' && (
            <label className="block text-sm font-semibold text-stone-800">
              <span className="block">{t('smart.customAmount')}</span>
              <input type="number" min="1" step="1" value={customBudget} onChange={(event) => setCustomBudget(event.target.value)} className={`${fieldClass} max-w-40`} />
            </label>
          )}
        </div>
      )}

      {(timeActive || budgetActive) && (
        <div role="group" aria-label={t('shortcuts.activeFilters')} className="flex flex-wrap items-center gap-2 text-sm">
          {timeActive && <button type="button" className="min-h-11 rounded-full bg-emerald-50 px-3 font-semibold text-emerald-950" onClick={() => setQuickBreakLimit('any')} aria-label={t('shortcuts.clearTime')}>{t('smart.minutes', { count: Number(quickBreakLimit) })} <span aria-hidden="true">×</span></button>}
          {budgetActive && <button type="button" className="min-h-11 rounded-full bg-emerald-50 px-3 font-semibold text-emerald-950" onClick={resetBudget} aria-label={t('shortcuts.clearBudget')}>{amount ? t('smart.underBudget', { amount }) : t('smart.customBudget')} <span aria-hidden="true">×</span></button>}
          {timeActive && budgetActive && <button type="button" className="min-h-11 px-2 font-semibold text-emerald-800 underline" onClick={() => { setQuickBreakLimit('any'); resetBudget(); }}>{t('shortcuts.clearAll')}</button>}
        </div>
      )}
    </div>
  );
}
