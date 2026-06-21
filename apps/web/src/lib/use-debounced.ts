import { useEffect, useState } from 'react';

/**
 * Debounce a fast-changing value (e.g. a search box) so dependent queries fire only after the user
 * pauses. Keeps the keystroke state responsive while throttling the network — 047 typeahead (FR-005).
 */
export const useDebounced = <T>(value: T, delayMs = 250): T => {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const id = setTimeout(() => setDebounced(value), delayMs);
    return () => clearTimeout(id);
  }, [value, delayMs]);
  return debounced;
};
