import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { useTranslation } from 'react-i18next';
import '../src/index.css';
import '../src/i18n/index.js';
import OrderTracker from '../src/components/student/OrderTracker.jsx';

const item = { id: 'preview-item', name: 'Veg sandwich', qty: 2, price: 12000 };
const ticket = { token: '002', canteenName: 'Campus canteen', items: [item], paid: true, totalPaise: 12000 };
const states = ['confirmed', 'preparing', 'ready', 'collected', 'loading', 'error'];

function Preview() {
  const { i18n } = useTranslation();
  const [status, setStatus] = useState('confirmed');
  const [deadline, setDeadline] = useState(() => Date.now() + 135_000);
  return (
    <main className="mx-auto max-w-5xl space-y-5 p-3 sm:p-6">
      <nav aria-label="Preview controls" className="flex flex-wrap gap-2">
        {states.map((state) => (
          <button key={state} aria-pressed={status === state} type="button" className="rounded border px-3 py-2"
            onClick={() => setStatus(state)}>{state}</button>
        ))}
        <button type="button" className="rounded border px-3 py-2"
          onClick={() => setDeadline(Date.now() - 1000)}>Reach zero</button>
        <button type="button" className="rounded border px-3 py-2"
          onClick={() => setDeadline(Date.now() + 180_000)}>New deadline</button>
        <button type="button" className="rounded border px-3 py-2"
          onClick={() => void i18n.changeLanguage(i18n.language === 'hi' ? 'en' : 'hi')}>English / हिन्दी</button>
        <button type="button" className="rounded border px-3 py-2"
          onClick={() => {
            const root = document.documentElement;
            root.dataset.theme = root.dataset.theme === 'dark' ? 'light' : 'dark';
          }}>Toggle theme</button>
      </nav>
      <OrderTracker {...ticket} status={status} readyAt={new Date(deadline).toISOString()}
        qrValue="order-tracker-preview-only" loading={status === 'loading'} error={status === 'error'}
        onRetry={() => setStatus('confirmed')} />
    </main>
  );
}

createRoot(document.getElementById('root')).render(<Preview />);
