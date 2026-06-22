import { BrowserRouter } from 'react-router-dom';

import { AppShell } from './components/app-shell';
import { SignIn } from './components/sign-in';
import { AppIntlProvider } from './i18n/intl-provider';
import { createRuntime, type Runtime } from './lib/runtime';
import { RuntimeProvider, useSession } from './lib/runtime-context';
import { ThemeProvider } from './theme/theme-provider';
import { LiveRegionProvider } from './ui/live-region';

let cached: Runtime | null = null;
function defaultRuntime(): Runtime {
  return (cached ??= createRuntime());
}

/**
 * App root. Tests inject a runtime (fake transport); production uses the default FetchTransport one.
 * 061: wraps the tree in the theme + i18n + live-region providers so theme/locale apply app-wide and
 * async outcomes are announced to assistive technology. The token stylesheet is imported in main.tsx.
 */
export function App({ runtime }: { runtime?: Runtime } = {}) {
  return (
    <RuntimeProvider runtime={runtime ?? defaultRuntime()}>
      <ThemeProvider>
        <AppIntlProvider>
          <LiveRegionProvider>
            <Root />
          </LiveRegionProvider>
        </AppIntlProvider>
      </ThemeProvider>
    </RuntimeProvider>
  );
}

function Root() {
  const signedIn = useSession((s) => s.auth !== null);
  if (!signedIn) return <SignIn />;
  return (
    <BrowserRouter>
      <AppShell />
    </BrowserRouter>
  );
}
