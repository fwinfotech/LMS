/** Shared interface-text catalogs. English is the fallback source (FR-005). */
export const catalogs = {
  en: {
    appName: 'Lumen',
    welcome: 'Welcome to Lumen',
    language: 'Language',
    signIn: 'Sign in',
    organizations: 'Organizations',
  },
  hi: {
    appName: 'लुमेन',
    welcome: 'लुमेन में आपका स्वागत है',
    language: 'भाषा',
    signIn: 'साइन इन करें',
    organizations: 'संगठन',
  },
} as const;

export type MessageKey = keyof (typeof catalogs)['en'];
