import { useState } from 'react';
import { Link } from 'react-router-dom';
import { checkSupabaseConnection, supabaseConfigStatus } from '../lib/supabase.js';

const COPY = {
  en: {
    badge: 'Module 1 — Local Foundation',
    title: 'Smriti Food Management System',
    subtitle: 'Supabase-first architecture • Local environment & configuration check',
    toggleLabel: 'हिन्दी में देखें',
    envTitle: 'Environment Configuration Status',
    configured: 'Configured',
    missing: 'Not configured yet',
    blocked: 'Secret key blocked',
    urlLabel: 'VITE_SUPABASE_URL',
    keyLabel: 'VITE_SUPABASE_ANON_KEY',
    appEnvLabel: 'App Environment',
    cashfreeLabel: 'Cashfree Mode',
    secretKeyWarning:
      'Security Alert: A Supabase service_role or secret key was detected in VITE_SUPABASE_ANON_KEY. Client access is disabled. Replace it with the public anon key.',
    noCredsNotice:
      'Supabase credentials are not set yet. The app runs cleanly in local setup mode without fake production data.',
    testBtn: 'Test Live Supabase Connection',
    testingBtn: 'Checking connection...',
    copyBtn: 'Copy .env.local Template',
    copiedBtn: 'Template Copied',
    copyFailedMsg: 'Clipboard unavailable — copy manually from frontend/.env.example.',
    statusLabels: {
      connected: 'Connected',
      not_configured: 'Not Configured',
      service_role_blocked: 'Blocked (Security)',
      query_error: 'Database Query Error',
      invalid_response: 'Unexpected Response',
      network_error: 'Network Error'
    },
    stepsTitle: 'Next Steps to Connect Your Accounts Later',
    steps: [
      'Create a free Supabase project (smriti-dev, Mumbai ap-south-1).',
      'Copy frontend/.env.example to frontend/.env.local and paste Project URL + Anon Key.',
      'Run npx supabase link and npx supabase db push to apply migrations 0001–0003.',
      'Push repository to GitHub and connect Vercel (Root Directory: frontend).'
    ],
    roadmapTitle: 'Module 1 Readiness vs Remaining Modules',
    readyList: [
      'React + Vite + Tailwind + React Router scaffolded',
      'Supabase CLI config & PostgreSQL migrations (0001–0003) + dev seed prepared',
      'Vercel SPA rewrite & security headers configured (frontend/vercel.json)',
      '.env.example & .gitignore configured (no secrets committed)'
    ],
    pendingList: [
      'Module 2: Auth, RBAC & RLS policies',
      'Module 3: Full EN/HI onboarding & Shopkeeper/Student UI shells',
      'Module 4: Menu categories, food items & availability',
      'Module 5: Order lifecycle, Cashfree payments & Realtime',
      'Module 6: Cryptographic QR issuance & atomic handover'
    ]
  },
  hi: {
    badge: 'मॉड्यूल 1 — लोकल फाउंडेशन',
    title: 'स्मृति फूड मैनेजमेंट सिस्टम',
    subtitle: 'Supabase आधारित आर्किटेक्चर • लोकल एनवायरनमेंट और कॉन्फ़िगरेशन जांच',
    toggleLabel: 'View in English',
    envTitle: 'एनवायरनमेंट कॉन्फ़िगरेशन स्थिति',
    configured: 'सेट है',
    missing: 'अभी सेट नहीं है',
    blocked: 'सीक्रेट कुंजी अवरुद्ध',
    urlLabel: 'VITE_SUPABASE_URL',
    keyLabel: 'VITE_SUPABASE_ANON_KEY',
    appEnvLabel: 'ऐप एनवायरनमेंट',
    cashfreeLabel: 'Cashfree मोड',
    secretKeyWarning:
      'सुरक्षा चेतावनी: VITE_SUPABASE_ANON_KEY में service_role या secret कुंजी पाई गई है। क्लाइंट कनेक्शन अवरुद्ध कर दिया गया है। कृपया केवल public anon कुंजी उपयोग करें।',
    noCredsNotice:
      'Supabase क्रेडेंशियल अभी सेट नहीं हैं। यह स्क्रीन बिना किसी नकली डेटा के लोकल सेटअप स्थिति दिखाती है।',
    testBtn: 'लाइव Supabase कनेक्शन जांचें',
    testingBtn: 'कनेक्शन जांचा जा रहा है...',
    copyBtn: '.env.local टेम्पलेट कॉपी करें',
    copiedBtn: 'टेम्पलेट कॉपी हो गया',
    copyFailedMsg: 'क्लिपबोर्ड उपलब्ध नहीं है — कृपया frontend/.env.example से मैन्युअल कॉपी करें।',
    statusLabels: {
      connected: 'कनेक्टेड',
      not_configured: 'कॉन्फ़िगर नहीं है',
      service_role_blocked: 'सुरक्षा कारण से अवरुद्ध',
      query_error: 'डेटाबेस क्वेरी त्रुटि',
      invalid_response: 'अमान्य उत्तर',
      network_error: 'नेटवर्क त्रुटि'
    },
    stepsTitle: 'बाद में अकाउंट जोड़ने के अगले चरण',
    steps: [
      'एक फ्री Supabase प्रोजेक्ट (smriti-dev, Mumbai ap-south-1) बनाएं।',
      'frontend/.env.example को frontend/.env.local में कॉपी करें और Project URL + Anon Key भरें।',
      'माइग्रेशन 0001–0003 लागू करने के लिए npx supabase link और npx supabase db push चलाएं।',
      'कोड GitHub पर पुश करें और Vercel से जोड़ें (Root Directory: frontend)।'
    ],
    roadmapTitle: 'मॉड्यूल 1 स्थिति और आगामी मॉड्यूल',
    readyList: [
      'React + Vite + Tailwind + React Router तैयार है',
      'Supabase CLI कॉन्फ़िग और PostgreSQL माइग्रेशन (0001–0003) + डेव सीड तैयार हैं',
      'Vercel SPA रीयराइट और सुरक्षा हेडर (frontend/vercel.json) तैयार हैं',
      '.env.example और .gitignore सेट हैं (कोई सीक्रेट कमिट नहीं)'
    ],
    pendingList: [
      'मॉड्यूल 2: Auth, RBAC और RLS नीतियां',
      'मॉड्यूल 3: पूर्ण हिंदी/अंग्रेजी ऑनबोर्डिंग और दुकानदार/छात्र इंटरफ़ेस',
      'मॉड्यूल 4: मेनू श्रेणियां, आइटम और उपलब्धता',
      'मॉड्यूल 5: ऑर्डर लाइफसाइकल, Cashfree पेमेंट और Realtime',
      'मॉड्यूल 6: सुरक्षित QR जनरेशन और एटॉमिक हैंडओवर'
    ]
  }
};

const ENV_TEMPLATE = `VITE_SUPABASE_URL=https://your-dev-project-ref.supabase.co
VITE_SUPABASE_ANON_KEY=your-supabase-anon-public-key
VITE_APP_ENV=development
VITE_CASHFREE_ENV=sandbox`;

export default function SetupStatusPage() {
  const [lang, setLang] = useState('en');
  const [checking, setChecking] = useState(false);
  const [connResult, setConnResult] = useState(null);
  const [copyState, setCopyState] = useState('idle');

  const t = COPY[lang];

  async function handleTestConnection() {
    setChecking(true);
    const result = await checkSupabaseConnection();
    setConnResult(result);
    setChecking(false);
  }

  async function handleCopyTemplate() {
    try {
      if (!navigator.clipboard?.writeText) {
        setCopyState('failed');
        return;
      }
      await navigator.clipboard.writeText(ENV_TEMPLATE);
      setCopyState('copied');
      window.setTimeout(() => setCopyState('idle'), 2000);
    } catch {
      setCopyState('failed');
    }
  }

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-4xl items-center justify-between px-4 py-4 sm:px-6">
          <div>
            <span className="inline-block rounded-full bg-blue-50 px-3 py-1 text-xs font-semibold text-blue-700">
              {t.badge}
            </span>
            <h1 className="mt-2 text-xl font-bold tracking-tight text-slate-900 sm:text-2xl">
              {t.title}
            </h1>
            <p className="text-sm text-slate-600">{t.subtitle}</p>
          </div>
          <button
            type="button"
            onClick={() => setLang((prev) => (prev === 'en' ? 'hi' : 'en'))}
            className="min-h-12 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-800 hover:bg-slate-100"
          >
            {t.toggleLabel}
          </button>
        </div>
      </header>

      <main className="mx-auto max-w-4xl space-y-6 px-4 py-6 sm:px-6">
        <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
          <h2 className="text-lg font-semibold text-slate-900">{t.envTitle}</h2>

          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <StatusRow
              label={t.urlLabel}
              ok={supabaseConfigStatus.hasValidUrl}
              okText={t.configured}
              missingText={t.missing}
            />
            <StatusRow
              label={t.keyLabel}
              ok={supabaseConfigStatus.hasValidAnonKey && !supabaseConfigStatus.isSecretKeyExposed}
              danger={supabaseConfigStatus.isSecretKeyExposed}
              okText={t.configured}
              missingText={t.missing}
              dangerText={t.blocked}
            />
            <div className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 text-sm">
              <span className="text-slate-500">{t.appEnvLabel}: </span>
              <span className="font-semibold text-slate-900">{supabaseConfigStatus.appEnv}</span>
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 text-sm">
              <span className="text-slate-500">{t.cashfreeLabel}: </span>
              <span className="font-semibold text-slate-900">{supabaseConfigStatus.cashfreeEnv}</span>
            </div>
          </div>

          {supabaseConfigStatus.isSecretKeyExposed && (
            <p className="mt-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-900">
              {t.secretKeyWarning}
            </p>
          )}

          {!supabaseConfigStatus.isConfigured && !supabaseConfigStatus.isSecretKeyExposed && (
            <p className="mt-4 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
              {t.noCredsNotice}
            </p>
          )}

          <div className="mt-4 flex flex-wrap gap-3">
            <button
              type="button"
              disabled={!supabaseConfigStatus.isConfigured || checking}
              onClick={handleTestConnection}
              className="min-h-12 rounded-lg bg-blue-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-blue-800 disabled:cursor-not-allowed disabled:bg-slate-300 disabled:text-slate-600"
            >
              {checking ? t.testingBtn : t.testBtn}
            </button>
            <button
              type="button"
              onClick={handleCopyTemplate}
              className="min-h-12 rounded-lg border border-slate-300 bg-white px-5 py-2.5 text-sm font-semibold text-slate-800 hover:bg-slate-100"
            >
              {copyState === 'copied' ? t.copiedBtn : t.copyBtn}
            </button>
            {supabaseConfigStatus.isConfigured && (
              <Link
                to="/login"
                className="flex min-h-12 items-center rounded-lg bg-emerald-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-emerald-800"
              >
                {lang === 'hi' ? 'साइन इन पर जाएं' : 'Go to Sign In'}
              </Link>
            )}
          </div>

          {copyState === 'failed' && (
            <p className="mt-3 text-sm text-amber-800">{t.copyFailedMsg}</p>
          )}

          {connResult && (
            <div
              className={`mt-4 rounded-lg border px-4 py-3 text-sm ${
                connResult.ok
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                  : 'border-red-200 bg-red-50 text-red-900'
              }`}
            >
              <span className="font-semibold">
                {t.statusLabels[connResult.status] || connResult.status}:{' '}
              </span>
              <span>{connResult.message}</span>
            </div>
          )}
        </section>

        <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
          <h2 className="text-lg font-semibold text-slate-900">{t.stepsTitle}</h2>
          <ol className="mt-3 list-decimal space-y-2 pl-5 text-sm text-slate-700">
            {t.steps.map((step) => (
              <li key={step}>{step}</li>
            ))}
          </ol>
        </section>

        <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
          <h2 className="text-lg font-semibold text-slate-900">{t.roadmapTitle}</h2>
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <div>
              <ul className="space-y-2 text-sm text-emerald-800">
                {t.readyList.map((item) => (
                  <li key={item} className="flex items-start gap-2">
                    <span className="font-bold">[OK]</span>
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </div>
            <div>
              <ul className="space-y-2 text-sm text-slate-600">
                {t.pendingList.map((item) => (
                  <li key={item} className="flex items-start gap-2">
                    <span className="font-semibold text-slate-400">[..]</span>
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </section>
      </main>
    </div>
  );
}

function StatusRow({ label, ok, danger, okText, missingText, dangerText }) {
  let badgeClass = 'bg-amber-100 text-amber-800';
  let text = missingText;
  if (danger) {
    badgeClass = 'bg-red-100 text-red-800';
    text = dangerText;
  } else if (ok) {
    badgeClass = 'bg-emerald-100 text-emerald-800';
    text = okText;
  }

  return (
    <div className="flex items-center justify-between rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 text-sm">
      <code className="font-mono text-xs text-slate-700">{label}</code>
      <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${badgeClass}`}>
        {text}
      </span>
    </div>
  );
}
