import type { Project } from '../../../../common/types/storage/project';
import { contractsFileOf, loadSchema } from '../../../../storage/projects';
import type { useAppContext } from '../../../app-context';

/**
 * The links of the schema have contracts and no contracts file lies beside its file. Never rejects: a file
 * that cannot be looked for gives no second phrase.
 */
export async function lacksContracts(
  storage: ReturnType<typeof useAppContext>['storage'],
  project: Project,
  id: string,
): Promise<boolean> {
  const entry = project.manifest.schemas.find((schema) => schema.id === id);
  const read = await loadSchema(storage, project, id);

  if (!entry || !read.ok || !read.value.edges.some((edge) => edge.contractCount)) {
    return false;
  }

  const path = storage.join(project.dir, contractsFileOf(entry.file));

  return !(await storage.exists(path).catch(() => true));
}
