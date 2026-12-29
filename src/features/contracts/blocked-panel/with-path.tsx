import type { ReactNode } from 'react';

/** A translation returns a string, so this marks where the path goes in as markup. */
export const PATH_SENTINEL = '\u0001';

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
