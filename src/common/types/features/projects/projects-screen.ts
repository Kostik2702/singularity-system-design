import type { Project } from '../../storage/project';

export interface ProjectsScreenProps {
  onOpen(project: Project): void;
  /** A window is open above the screen: the focus is its own. */
  covered?: boolean;
}
