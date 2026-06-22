import { createContext, type ReactNode, useCallback, useContext, useMemo, useState } from 'react';

/**
 * Shared ARIA live-region announcer (FR-016). Async outcomes (save, sync, drag result, error) are
 * announced to assistive technology via a single polite live region. Components call `announce(text)`.
 */
interface LiveRegionApi {
  announce: (message: string, assertive?: boolean) => void;
}

const LiveRegionContext = createContext<LiveRegionApi | null>(null);

export function LiveRegionProvider({ children }: { children: ReactNode }) {
  const [polite, setPolite] = useState('');
  const [assertiveMsg, setAssertive] = useState('');

  const announce = useCallback((message: string, assertive = false) => {
    if (assertive) {
      // Toggle to force re-announcement of an identical message.
      setAssertive('');
      requestAnimationFrame(() => setAssertive(message));
    } else {
      setPolite('');
      requestAnimationFrame(() => setPolite(message));
    }
  }, []);

  const api = useMemo(() => ({ announce }), [announce]);

  return (
    <LiveRegionContext.Provider value={api}>
      {children}
      <div aria-live="polite" aria-atomic="true" style={visuallyHidden}>
        {polite}
      </div>
      <div aria-live="assertive" role="alert" aria-atomic="true" style={visuallyHidden}>
        {assertiveMsg}
      </div>
    </LiveRegionContext.Provider>
  );
}

/** Returns the announcer; a no-op when no provider is mounted (so tests/leaf components are safe). */
export function useAnnounce(): (message: string, assertive?: boolean) => void {
  const ctx = useContext(LiveRegionContext);
  return ctx?.announce ?? (() => {});
}

const visuallyHidden: React.CSSProperties = {
  position: 'absolute',
  width: 1,
  height: 1,
  padding: 0,
  margin: -1,
  overflow: 'hidden',
  clip: 'rect(0 0 0 0)',
  whiteSpace: 'nowrap',
  border: 0,
};
