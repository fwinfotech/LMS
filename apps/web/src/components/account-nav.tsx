import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';

/** Shared navigation for the self-service /account/* pages. */
export function AccountNav() {
  const { t } = useTranslation();
  return (
    <nav aria-label={t('account.title')}>
      <ul>
        <li>
          <Link to="/account/profile">{t('account.nav.profile')}</Link>
        </li>
        <li>
          <Link to="/account/password">{t('account.nav.password')}</Link>
        </li>
        <li>
          <Link to="/account/sessions">{t('account.nav.sessions')}</Link>
        </li>
        <li>
          <Link to="/account/mfa">{t('account.nav.mfa')}</Link>
        </li>
        <li>
          <Link to="/account/privacy">{t('account.nav.privacy')}</Link>
        </li>
      </ul>
    </nav>
  );
}

/** Sign-in prompt shown when an /account page is opened without a session. */
export function SignInRequired() {
  const { t } = useTranslation();
  return (
    <main>
      <h1>{t('account.title')}</h1>
      <p role="alert">{t('account.signinFirst')}</p>
      <Link to="/auth/signin">{t('auth.signin.title')}</Link>
    </main>
  );
}
