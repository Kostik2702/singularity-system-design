import { useEffect, useRef, useState, type RefObject } from 'react';
import type { DraftInputProps, TextDraft } from '../../common/types/features/contracts/edit-fields';
import { Input } from '../../ui/components/input';
import { registerDraftFlusher } from './draft-flush';

function flushTextDraft(ref: RefObject<TextDraft>): void {
  const now = ref.current;

  if (!now.deferred || now.draft === now.value) {
    return;
  }

  now.commit(now.draft);
}

/** Отдаёт набранное модели и забывает черновик: перед командой, которая сдвигает список. */
function settleTextDraft(ref: RefObject<TextDraft>, setDraft: (value: string) => void): void {
  const now = ref.current;

  if (!now.deferred || now.draft === now.value) {
    return;
  }

  ref.current = { ...now, draft: now.value };
  setDraft(now.value);
  now.commit(now.draft);
}

/**
 * Черновики смонтированных полей. «Удалить», «Выше», «Ниже» до своей команды зовут `settleDrafts`: набранное уходит в
 * свою строку, пока поле ещё стоит на ней, и поле его забывает. После сдвига списка то же поле может показать соседа с
 * тем же значением: черновик остался бы на экране и ушёл бы в соседа или в удалённую строку.
 */
const draftSettlers = new Set<() => void>();

export function settleDrafts(): void {
  for (const settle of [...draftSettlers]) {
    settle();
  }
}

/**
 * Текст поля контракта. Сообщение очереди (`deferred`): набранное живёт в черновике и уходит в модель одной командой
 * при уходе с поля, а при исчезновении поля и Ctrl+S - через черновые сбрасыватели (FR-98): совпадение содержимого
 * копий проверяется при уходе, не на каждое нажатие (FR-71, Д-06). Остальные контракты пишут на каждое нажатие.
 */
export function useFieldText(value: string, deferred: boolean, commit: (text: string) => void) {
  const [draft, setDraft] = useState(value);
  const [seen, setSeen] = useState(value);

  if (value !== seen) {
    // значение в модели изменилось не здесь (отмена, правка группы): черновик следует за ним
    setSeen(value);
    setDraft(value);
  }

  const latest = useRef<TextDraft>({ draft, value, deferred, commit });

  useEffect(() => {
    latest.current = { draft, value, deferred, commit };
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
    value: deferred ? draft : value,
    onChange: (text: string) => (deferred ? setDraft(text) : commit(text)),
    onBlur: () => flushTextDraft(latest),
  };
}

/** Однострочное поле ячейки блока полей: текст по правилам `useFieldText`. */
export function DraftInput({ value, deferred, onCommit, ...rest }: DraftInputProps) {
  const text = useFieldText(value, deferred, onCommit);

  return (
    <Input
      {...rest}
      value={text.value}
      onChange={(event) => text.onChange(event.target.value)}
      onBlur={text.onBlur}
    />
  );
}
