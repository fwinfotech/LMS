import { catalogs } from '@repo/i18n';
import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';

// Shared catalogs from @repo/i18n with admin-specific overrides (FR-010 consistency + admin flavor).
void i18n.use(initReactI18next).init({
  resources: {
    en: {
      translation: {
        ...catalogs.en,
        appName: 'Femto LMS Admin',
        welcome: 'Femto LMS Admin Console',
      },
    },
    hi: { translation: { ...catalogs.hi, appName: 'लुमेन एडमिन', welcome: 'लुमेन एडमिन कंसोल' } },
  },
  lng: 'en',
  fallbackLng: 'en',
  interpolation: { escapeValue: false },
});

export default i18n;
