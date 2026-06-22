import { useEffect, useState } from 'react';

import { useRuntime } from '../lib/runtime-context';
import { button, input, theme } from '../theme';

const pad = (n: number): string => String(n).padStart(2, '0');
function todayKey(): string {
  const d = new Date();
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

/** Private daily wrap-up journal (PRD §16), persisted per date to the local store. */
export function WrapUpJournal() {
  const { journal } = useRuntime();
  const [date] = useState(todayKey);
  const [text, setText] = useState('');
  const [saved, setSaved] = useState(true);

  useEffect(() => {
    let active = true;
    void journal.read(date).then((t) => {
      if (active) setText(t);
    });
    return () => {
      active = false;
    };
  }, [journal, date]);

  const save = (): void => {
    void journal.write(date, text).then(() => setSaved(true));
  };

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 6 }}>
        <span style={{ color: theme.muted, fontSize: 12 }}>Wrap-up · {date}</span>
        <span style={{ color: saved ? theme.muted : theme.warning, fontSize: 12 }}>{saved ? 'saved' : 'unsaved'}</span>
      </div>
      <textarea
        aria-label="Wrap-up journal"
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          setSaved(false);
        }}
        rows={6}
        placeholder="What did you get done today?"
        style={{ ...input, width: '100%', resize: 'vertical', fontSize: 13 }}
      />
      <div style={{ marginTop: 6 }}>
        <button type="button" style={button} onClick={save}>
          Save
        </button>
      </div>
    </div>
  );
}
