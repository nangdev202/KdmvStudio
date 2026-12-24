import { useEffect, useState, type InputHTMLAttributes } from 'react';

type Props = Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'onBlur'> & {
  value: string | number;
  onSave: (value: string) => Promise<void>;
};

/** Saves when the field is left, then shows what was actually stored: saving on each key rejects half-typed values. */
export function SavedInput({ value, onSave, ...props }: Props) {
  const [draft, setDraft] = useState(String(value));
  const [round, setRound] = useState(0);
  useEffect(() => setDraft(String(value)), [value, round]);
  return (
    <input
      {...props}
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }}
      onBlur={() => { if (draft !== String(value)) void onSave(draft.trim()).then(() => setRound((n) => n + 1)); }}
    />
  );
}
