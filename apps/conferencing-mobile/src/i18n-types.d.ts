import 'i18next';

import type { en } from './locales/en';

/**
 * Augments react-i18next so `t('home.welcome')` is type-checked against the
 * English resource tree (the source of truth). Keeps i18n usage strictly typed
 * — a missing/typo'd key is a compile error, not a silent runtime miss.
 */
declare module 'i18next' {
  interface CustomTypeOptions {
    defaultNS: 'translation';
    resources: {
      translation: typeof en;
    };
  }
}
