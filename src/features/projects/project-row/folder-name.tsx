import type { FolderNameProps } from '@/common/types/features/projects/project-row';
import { splitFolderName } from '@/features/projects/same-names';

/**
 * Folder name next to a repeated project name. Two-part layout: the head shrinks with an ellipsis,
 * the tail (where same-named folders differ: `-2`, `-3`) never shrinks. The text stays unaltered;
 * `whitespace-pre` keeps a space at the seam of the two parts (a folder not made by the app).
 */
export function FolderName({ name }: FolderNameProps) {
  const { head, tail } = splitFolderName(name);

  return (
    <span
      className="flex max-w-[50%] shrink-0 font-mono text-mono text-muted"
      data-testid="project-folder"
      title={name}
    >
      {head ? (
        <span className="min-w-0 overflow-hidden text-ellipsis whitespace-pre">{head}</span>
      ) : null}
      <span className="shrink-0 whitespace-pre">{tail}</span>
    </span>
  );
}
