// Vernacular-first i18n: Hindi (hi) ships alongside English (en) from day
// one so vernacular support is a first-class concern, not a retrofit.
// Additional Indic locales are added as resource modules in ./locales.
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
