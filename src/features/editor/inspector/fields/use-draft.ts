import { useState } from 'react';

/**
 * The model trims every edit, so a field fully controlled by the schema value could not take a
 * space. While the field has the focus, the typed text is shown.
 */
export function useDraft(value: string) {
  const [draft, setDraft] = useState<string | null>(null);

  return {
    value: draft ?? value,
    onChange: setDraft,
    onBlur: () => setDraft(null),
  };
}
