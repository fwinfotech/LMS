import { useMemo, useState } from 'react';

import { input, theme } from '../theme';

/** A member candidate for @-autocomplete. Display name/email are optional (the list may lack them). */
export interface MentionMember {
  accountId: string;
  displayName?: string;
  email?: string;
}

/**
 * A comment input with @-autocomplete over workspace members (050 US2). Typing `@frag` opens a member
 * dropdown; selecting one inserts `@handle`. The actual mention resolution happens server-side (the
 * body text is what is saved); this is a UI affordance. Controlled: parent owns `value`.
 */
export function MentionInput({
  value,
  onChange,
  members,
  placeholder,
  ariaLabel = 'Comment',
}: {
  value: string;
  onChange: (v: string) => void;
  members: readonly MentionMember[];
  placeholder?: string;
  ariaLabel?: string;
}) {
  const [open, setOpen] = useState(false);

  /** The active @-fragment at the caret end (simple: the last @token in the string). */
  const fragment = useMemo(() => {
    const m = /@([A-Za-z0-9_.-]*)$/.exec(value);
    return m ? m[1]! : null;
  }, [value]);

  const suggestions = useMemo(() => {
    if (fragment == null) return [];
    const f = fragment.toLowerCase();
    return members
      .filter((m) => m.displayName?.toLowerCase().includes(f) || m.email?.toLowerCase().includes(f))
      .slice(0, 6);
  }, [fragment, members]);

  const handleFor = (m: MentionMember): string => {
    if (m.displayName && m.displayName.trim() !== '') return m.displayName.replace(/\s+/g, '');
    if (m.email) return m.email.split('@')[0]!;
    return m.accountId;
  };

  const pick = (m: MentionMember) => {
    const replaced = value.replace(/@([A-Za-z0-9_.-]*)$/, `@${handleFor(m)} `);
    onChange(replaced);
    setOpen(false);
  };

  return (
    <div style={{ position: 'relative', flex: 1 }}>
      <input
        aria-label={ariaLabel}
        style={{ ...input, width: '100%' }}
        value={value}
        placeholder={placeholder}
        onChange={(e) => {
          onChange(e.target.value);
          setOpen(true);
        }}
      />
      {open && fragment != null && suggestions.length > 0 && (
        <ul
          role="listbox"
          aria-label="Mention suggestions"
          style={{
            position: 'absolute',
            zIndex: 10,
            top: '100%',
            left: 0,
            right: 0,
            margin: 0,
            padding: 0,
            listStyle: 'none',
            background: theme.bg,
            border: `1px solid ${theme.border}`,
            borderRadius: 6,
          }}
        >
          {suggestions.map((m) => (
            <li key={m.accountId}>
              <button
                type="button"
                role="option"
                aria-selected={false}
                style={{ ...input, width: '100%', textAlign: 'left', cursor: 'pointer', border: 'none' }}
                onClick={() => pick(m)}
              >
                @{handleFor(m)} <span style={{ color: theme.muted }}>{m.email}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
