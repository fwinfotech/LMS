// Vernacular-first i18n (mirrors apps/web/src/i18n): Hindi (hi) ships alongside
// English (en) from day one. Additional Indic locales are added as resource
// modules in ./locales. RN has no DOM, so language detection (device locale)
// is wired in a later batch; the shell defaults to English with hi available.
import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';

import { en } from './locales/en';
import { hi } from './locales/hi';

void i18n.use(initReactI18next).init({
  resources: {
    en: { translation: en },
    hi: { translation: hi },
  },
  lng: 'en',
  fallbackLng: 'en',
  interpolation: {
    // React already escapes rendered output.
    escapeValue: false,
  },
});

export default i18n;
