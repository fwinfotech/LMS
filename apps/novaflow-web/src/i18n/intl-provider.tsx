import { DEFAULT_LOCALE, directionFor, messagesFor } from '@repo/novaflow-i18n';
import { type ReactNode, useEffect } from 'react';
import { IntlProvider } from 'react-intl';

import { useLocale } from './use-locale';

/**
 * Web i18n binding (FR-019/FR-020/FR-023). Wires react-intl's <IntlProvider> to the active locale's
 * merged catalog (every key filled from the default locale → no raw keys), and sets the document `dir`
 * for RTL. Missing keys fall back to the default-locale string.
 */
export function AppIntlProvider({ children }: { children: ReactNode }) {
  const { locale } = useLocale();
  const messages = messagesFor(locale);
  const dir = directionFor(locale);

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.setAttribute('dir', dir);
      document.documentElement.setAttribute('lang', locale === 'pseudo' ? 'en' : locale);
    }
  }, [dir, locale]);

  return (
    <IntlProvider
      locale={locale === 'pseudo' ? 'en' : locale}
      defaultLocale={DEFAULT_LOCALE}
      messages={messages}
      // Missing keys already fall back via messagesFor; silence react-intl's dev warning.
      onError={() => {}}
    >
      {children}
    </IntlProvider>
  );
}
