import type { ReactNode } from 'react';

/** Stands for the path in a translated text: the path is put there as markup. */
export const PATH_SENTINEL = '\u0001';

/** Путь в тексте - моно, переносится в любом месте и выделяется для копирования. */
export function withPath(text: string, path: string): ReactNode {
  const parts = text.split(PATH_SENTINEL);

  return parts.map((part, i) => (
    <span key={i}>
      {part}
      {i < parts.length - 1 ? (
        <code className="font-mono break-all text-text select-text">{path}</code>
      ) : null}
    </span>
  ));
}
