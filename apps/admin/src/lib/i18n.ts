import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';

// i18n scaffolding (Art. XV) — English + Hindi to start; catalogs grow per feature.
void i18n.use(initReactI18next).init({
  resources: {
    en: { translation: { appName: 'Lumen Admin', welcome: 'Lumen Admin Console' } },
    hi: { translation: { appName: 'लुमेन एडमिन', welcome: 'लुमेन एडमिन कंसोल' } },
  },
  lng: 'en',
  fallbackLng: 'en',
  interpolation: { escapeValue: false },
});

export default i18n;
