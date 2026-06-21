import { useState } from 'react';

import { focusRing, t } from './tokens';

/**
 * Skip-to-main-content affordance (FR-018). Visually hidden until focused; the first Tab on any page
 * reveals it ahead of the navigation, jumping focus to the `#main` landmark.
 */
export function SkipLink({ label, targetId = 'main' }: { label: string; targetId?: string }) {
  const [focused, setFocused] = useState(false);
  return (
    <a
      href={`#${targetId}`}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      style={{
        position: 'absolute',
        left: t.space2,
        top: focused ? t.space2 : '-100%',
        zIndex: t.zToast,
        background: t.accent,
        color: t.accentText,
        padding: `${t.space2} ${t.space3}`,
        borderRadius: t.radiusSm,
        textDecoration: 'none',
        ...(focused ? focusRing : {}),
      }}
    >
      {label}
    </a>
  );
}
