import { useState } from 'react';

/**
 * Модель обрезает пробелы по краям при каждой правке, поэтому поле, целиком управляемое значением
 * из схемы, не дало бы набрать пробел. Пока поле в фокусе, показывается набранный текст.
 */
export function useDraft(value: string) {
  const [draft, setDraft] = useState<string | null>(null);

  return {
    value: draft ?? value,
    onChange: setDraft,
    onBlur: () => setDraft(null),
  };
}
