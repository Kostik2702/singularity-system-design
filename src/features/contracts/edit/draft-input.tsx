import { useEffect, useRef, useState, type RefObject } from 'react';
import type {
  DraftInputProps,
  TextDraft,
} from '@/common/types/features/contracts/edit/edit-fields';
import { Input } from '@/ui/components/input';
import { registerDraftFlusher } from './draft-flush';

function flushTextDraft(ref: RefObject<TextDraft>): void {
  const now = ref.current;

  if (!now.isDeferred || now.draft === now.value) {
    return;
  }

  now.commit(now.draft);
}

function settleTextDraft(ref: RefObject<TextDraft>, setDraft: (value: string) => void): void {
  const now = ref.current;

  if (!now.isDeferred || now.draft === now.value) {
    return;
  }

  ref.current = { ...now, draft: now.value };
  setDraft(now.value);
  now.commit(now.draft);
}

/**
 * Delete, Up and Down call `settleDrafts` first, so each draft goes to its own row.
 * After the shift a field may show a neighbour with the same value and keep the old draft,
 * which would then be written to the neighbour or to the deleted row.
 */
const draftSettlers = new Set<() => void>();

export function settleDrafts(): void {
  for (const settle of [...draftSettlers]) {
    settle();
  }
}

/**
 * A queue message (`isDeferred`) is written once, on leaving the field: a merge with another message
 * is checked then, not on every keystroke. See docs/code/contracts-editing.md.
 */
export function useFieldText(value: string, isDeferred: boolean, commit: (text: string) => void) {
  const [draft, setDraft] = useState(value);
  const [seen, setSeen] = useState(value);

  if (value !== seen) {
    // The model value changed elsewhere (undo, group edit): the draft follows it.
    setSeen(value);
    setDraft(value);
  }

  const latest = useRef<TextDraft>({ draft, value, isDeferred, commit });

  useEffect(() => {
    latest.current = { draft, value, isDeferred, commit };
  });

  useEffect(() => {
    const flush = () => flushTextDraft(latest);
    const settle = () => settleTextDraft(latest, setDraft);

    const unregister = registerDraftFlusher(flush);

    draftSettlers.add(settle);

    return () => {
      unregister();
      draftSettlers.delete(settle);
      flush();
    };
  }, []);

  return {
    value: isDeferred ? draft : value,
    onChange: (text: string) => (isDeferred ? setDraft(text) : commit(text)),
    onBlur: () => flushTextDraft(latest),
  };
}

export function DraftInput({ value, isDeferred, onCommit, ...rest }: DraftInputProps) {
  const text = useFieldText(value, isDeferred, onCommit);

  return (
    <Input
      {...rest}
      value={text.value}
      onChange={(event) => text.onChange(event.target.value)}
      onBlur={text.onBlur}
    />
  );
}
