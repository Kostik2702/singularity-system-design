import type { ProjectNameProps } from '@/common/types/features/projects/project-row';
import { folderName } from '@/features/projects/same-names';
import { FolderName } from './folder-name';

/** The name of a project in its row; a name that occurs twice stands with its folder. */
export function ProjectName({ name, dir, isRepeated }: ProjectNameProps) {
  if (isRepeated) {
    return (
      <span className="flex min-w-48 flex-1 basis-48 items-baseline gap-2">
        <span className="min-w-0 truncate text-lead font-semibold" title={name}>
          {name}
        </span>
        <FolderName name={folderName(dir)} />
      </span>
    );
  }

  return (
    <span className="min-w-48 flex-1 basis-48 truncate text-lead font-semibold" title={name}>
      {name}
    </span>
  );
}
