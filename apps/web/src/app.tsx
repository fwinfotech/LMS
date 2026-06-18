import { BrowserRouter } from 'react-router-dom';

import { AppShell } from './components/app-shell';
import { SignIn } from './components/sign-in';
import { createRuntime, type Runtime } from './lib/runtime';
import { RuntimeProvider, useSession } from './lib/runtime-context';

let cached: Runtime | null = null;
function defaultRuntime(): Runtime {
  return (cached ??= createRuntime());
}

/** App root. Tests inject a runtime (fake transport); production uses the default FetchTransport one. */
export function App({ runtime }: { runtime?: Runtime } = {}) {
  return (
    <RuntimeProvider runtime={runtime ?? defaultRuntime()}>
      <Root />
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
