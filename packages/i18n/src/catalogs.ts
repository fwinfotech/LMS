/** Shared interface-text catalogs. English is the fallback source (FR-005). */
export const catalogs = {
  en: {
    appName: 'Femto LMS',
    welcome: 'Welcome to Femto LMS',
    language: 'Language',
    signIn: 'Sign in',
    organizations: 'Organizations',
  },
  hi: {
    appName: 'फ़ेम्टो LMS',
    welcome: 'फ़ेम्टो LMS में आपका स्वागत है',
    language: 'भाषा',
    signIn: 'साइन इन करें',
    organizations: 'संगठन',
  },
} as const;

export type MessageKey = keyof (typeof catalogs)['en'];
