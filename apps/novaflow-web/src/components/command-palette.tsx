import { useCallback, useEffect, useRef, useState } from 'react';

import { useSearch } from '../hooks/use-search';
import { input, theme } from '../theme';
import { ErrorBanner } from './status';

export interface CommandPaletteProps {
  /** Invoked with the highlighted hit's id on Enter / click — the shell navigates by id (FR-021). */
  onSelect: (id: string) => void;
  /** Test seam: 0 disables debounce so results appear synchronously. */
  debounceMs?: number;
  /** Test seam: start open (the test opens via the shortcut by default). */
  initialOpen?: boolean;
}

/**
 * Keyboard-first command palette for global navigation (US4). Opens on the shortcut (Cmd/Ctrl+K) with
 * the input focused (FR-021); reuses the SAME `useSearch` hook as the box so ranking/scoping are
 * consistent (FR-023). Arrow keys move the selection, Enter navigates to the highlighted node by id,
 * Escape closes and restores focus to where it was (FR-022). A no-match shows an explicit empty
 * state, never a blank list (FR-022).
 */
export function CommandPalette({ onSelect, debounceMs, initialOpen = false }: CommandPaletteProps) {
  const [open, setOpen] = useState(initialOpen);
  const [term, setTerm] = useState('');
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  // The element focused BEFORE the palette opened, restored on close (FR-022).
  const restoreFocusRef = useRef<HTMLElement | null>(null);

  const query = useSearch(term, debounceMs !== undefined ? { debounceMs } : {});
  const hits = query.data?.hits ?? [];

  const openPalette = useCallback(() => {
    restoreFocusRef.current = (document.activeElement as HTMLElement | null) ?? null;
    setOpen(true);
  }, []);

  const closePalette = useCallback(() => {
    setOpen(false);
    setTerm('');
    setActive(0);
    // Restore focus to the previously focused element (FR-022).
    restoreFocusRef.current?.focus();
  }, []);

  // Global shortcut: Cmd/Ctrl+K toggles the palette open.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        openPalette();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [openPalette]);

  // Focus the input whenever the palette opens.
  useEffect(() => {
    if (open) inputRef.current?.focus();
  }, [open]);

  // Keep the active index in range as the result set changes.
  useEffect(() => {
    setActive((i) => (hits.length === 0 ? 0 : Math.min(i, hits.length - 1)));
  }, [hits.length]);

  if (!open) return null;

  const onInputKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      closePalette();
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive((i) => (hits.length === 0 ? 0 : (i + 1) % hits.length));
      return;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((i) => (hits.length === 0 ? 0 : (i - 1 + hits.length) % hits.length));
      return;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      const hit = hits[active];
      if (hit) {
        onSelect(hit.id);
        closePalette();
      }
    }
  };

  return (
    <div
      role="dialog"
      aria-label="Command palette"
      aria-modal="true"
      style={{
        position: 'fixed',
        inset: 0,
        background: 'rgba(0,0,0,0.5)',
        display: 'flex',
        alignItems: 'flex-start',
        justifyContent: 'center',
        paddingTop: '12vh',
        zIndex: 50,
      }}
      onClick={closePalette}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{ width: 560, maxWidth: '90vw', background: theme.panel, border: `1px solid ${theme.border}`, borderRadius: 10, overflow: 'hidden' }}
      >
        <input
          ref={inputRef}
          aria-label="Command palette search"
          type="search"
          placeholder="Jump to a node…"
          value={term}
          onChange={(e) => {
            setTerm(e.target.value);
            setActive(0);
          }}
          onKeyDown={onInputKey}
          style={{ ...input, width: '100%', borderRadius: 0, border: 'none', borderBottom: `1px solid ${theme.border}`, fontSize: 15, padding: 14 }}
        />
        <div role="listbox" aria-label="Palette results" style={{ maxHeight: 360, overflowY: 'auto' }}>
          {query.isError ? (
            <ErrorBanner error={query.error} />
          ) : term.trim().length === 0 ? (
            <div style={{ color: theme.muted, padding: 14, fontSize: 13 }}>Type to search nodes…</div>
          ) : hits.length === 0 ? (
            <div style={{ color: theme.muted, padding: 14, fontSize: 13 }}>
              {query.isFetching ? 'Searching…' : 'No matching nodes'}
            </div>
          ) : (
            hits.map((hit, i) => (
              <button
                key={hit.id}
                type="button"
                role="option"
                aria-selected={i === active}
                onMouseEnter={() => setActive(i)}
                onClick={() => {
                  onSelect(hit.id);
                  closePalette();
                }}
                style={{
                  display: 'block',
                  width: '100%',
                  textAlign: 'left',
                  border: 'none',
                  borderBottom: `1px solid ${theme.border}`,
                  color: theme.text,
                  background: i === active ? theme.accent : 'transparent',
                  padding: '10px 14px',
                  cursor: 'pointer',
                  fontSize: 14,
                }}
              >
                <span style={{ fontSize: 11, opacity: 0.8 }}>{hit.type}</span> {hit.title}
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
