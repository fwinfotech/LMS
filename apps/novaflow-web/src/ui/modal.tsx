import { type ReactNode, useEffect, useRef } from 'react';

import { Surface } from './primitives';
import { t } from './tokens';

/**
 * Accessible modal/drawer with focus trap + restore (FR-015). On open, focus moves into the dialog and
 * is trapped (Tab cycles within); Escape and the scrim close it; on close, focus returns to the element
 * that was focused before open. Reuses tokens for all style values.
 */
const FOCUSABLE =
  'a[href], button:not([disabled]), textarea, input, select, [tabindex]:not([tabindex="-1"])';

export interface ModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  /** 'dialog' (centered) or 'drawer' (side panel). */
  variant?: 'dialog' | 'drawer';
}

export function Modal({ open, onClose, title, children, variant = 'dialog' }: ModalProps) {
  const ref = useRef<HTMLDivElement>(null);
  const restoreTo = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!open) return;
    restoreTo.current = (document.activeElement as HTMLElement) ?? null;
    const node = ref.current;
    const first = node?.querySelector<HTMLElement>(FOCUSABLE) ?? node;
    first?.focus();

    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
        return;
      }
      if (e.key !== 'Tab' || !node) return;
      const focusables = Array.from(node.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
        (el) => !el.hasAttribute('disabled') && el.getAttribute('aria-hidden') !== 'true',
      );
      if (focusables.length === 0) {
        e.preventDefault();
        return;
      }
      const firstEl = focusables[0]!;
      const lastEl = focusables[focusables.length - 1]!;
      if (e.shiftKey && document.activeElement === firstEl) {
        e.preventDefault();
        lastEl.focus();
      } else if (!e.shiftKey && document.activeElement === lastEl) {
        e.preventDefault();
        firstEl.focus();
      }
    }

    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      restoreTo.current?.focus?.();
    };
  }, [open, onClose]);

  if (!open) return null;

  const panel =
    variant === 'drawer'
      ? { marginLeft: 'auto', height: '100%', width: 'min(28rem, 100%)', borderRadius: 0 }
      : { margin: 'auto', maxWidth: 'min(32rem, 92vw)', borderRadius: t.radiusLg };

  return (
    <div
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      style={{
        position: 'fixed',
        inset: 0,
        background: t.overlay,
        zIndex: t.zModal,
        display: 'flex',
      }}
    >
      <Surface
        ref={ref as React.RefObject<HTMLDivElement>}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        style={{
          padding: t.space5,
          border: `1px solid ${t.border}`,
          boxShadow: t.elevation2,
          maxHeight: '100%',
          overflowY: 'auto',
          boxSizing: 'border-box',
          ...panel,
        }}
      >
        {children}
      </Surface>
    </div>
  );
}
