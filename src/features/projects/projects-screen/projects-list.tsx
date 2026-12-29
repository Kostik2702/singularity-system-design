import type { ProjectsListProps } from '@/common/types/features/projects/projects-screen';
import { ProjectRow } from '@/features/projects/project-row';

export function ProjectsList({ listings, repeated, onOpen }: ProjectsListProps) {
  return (
    <ul
      data-testid="projects-list"
      className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-panel"
    >
      {listings.map((listing) => (
        <li key={listing.dir}>
          <ProjectRow listing={listing} repeated={repeated} onOpen={onOpen} />
        </li>
      ))}
    </ul>
  );
}
