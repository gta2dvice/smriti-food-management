import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';

import enCommon from './locales/en/common.json';
import enOnboarding from './locales/en/onboarding.json';
import enAuth from './locales/en/auth.json';
import enShopkeeper from './locales/en/shopkeeper.json';
import enStudent from './locales/en/student.json';
import enErrors from './locales/en/errors.json';
import enMenu from './locales/en/menu.json';
import enOrders from './locales/en/orders.json';
import enQr from './locales/en/qr.json';

import hiCommon from './locales/hi/common.json';
import hiOnboarding from './locales/hi/onboarding.json';
import hiAuth from './locales/hi/auth.json';
import hiShopkeeper from './locales/hi/shopkeeper.json';
import hiStudent from './locales/hi/student.json';
import hiErrors from './locales/hi/errors.json';
import hiMenu from './locales/hi/menu.json';
import hiOrders from './locales/hi/orders.json';
import hiQr from './locales/hi/qr.json';

export const LANG_STORAGE_KEY = 'smriti_lang';
export const INTENDED_ROLE_STORAGE_KEY = 'smriti_intended_role';
export const SUPPORTED_LANGUAGES = ['en', 'hi'];

export function getSavedLanguage() {
  try {
    const saved = window.localStorage.getItem(LANG_STORAGE_KEY);
    return SUPPORTED_LANGUAGES.includes(saved) ? saved : null;
  } catch {
    return null;
  }
}

export function saveLanguageLocally(lang) {
  const normalized = lang === 'hi' ? 'hi' : 'en';
  try {
    window.localStorage.setItem(LANG_STORAGE_KEY, normalized);
  } catch {
    // Ignore storage errors in restricted browsing contexts
  }
  if (typeof document !== 'undefined') {
    document.documentElement.lang = normalized;
  }
  return normalized;
}

export function getIntendedRole() {
  try {
    const saved = window.localStorage.getItem(INTENDED_ROLE_STORAGE_KEY);
    return saved === 'shopkeeper' || saved === 'student' ? saved : null;
  } catch {
    return null;
  }
}

export function saveIntendedRole(role) {
  const normalized = role === 'shopkeeper' ? 'shopkeeper' : 'student';
  try {
    window.localStorage.setItem(INTENDED_ROLE_STORAGE_KEY, normalized);
  } catch {
    // Ignore storage errors
  }
  return normalized;
}

const initialLanguage = getSavedLanguage() || 'en';
if (typeof document !== 'undefined') {
  document.documentElement.lang = initialLanguage;
}

i18n.use(initReactI18next).init({
  resources: {
    en: {
      common: enCommon,
      onboarding: enOnboarding,
      auth: enAuth,
      shopkeeper: enShopkeeper,
      student: enStudent,
      errors: enErrors,
      menu: enMenu,
      orders: enOrders,
      qr: enQr
    },
    hi: {
      common: hiCommon,
      onboarding: hiOnboarding,
      auth: hiAuth,
      shopkeeper: hiShopkeeper,
      student: hiStudent,
      errors: hiErrors,
      menu: hiMenu,
      orders: hiOrders,
      qr: hiQr
    }
  },
  lng: initialLanguage,
  fallbackLng: 'en',
  defaultNS: 'common',
  ns: ['common', 'onboarding', 'auth', 'shopkeeper', 'student', 'errors', 'menu', 'orders', 'qr'],
  interpolation: {
    escapeValue: false
  }
});

export default i18n;
