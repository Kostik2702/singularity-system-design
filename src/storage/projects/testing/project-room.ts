import type { StorageAdapter } from '@/common/types/storage/adapter';
import type { Project } from '@/common/types/storage/projects/project';
import { unwrap } from '@/storage/testing/results';
import { FIRST_DAY, clockAt } from '@/storage/testing/clock';
import { createProject } from '@/storage/projects/index';

export const ROOT = '/projects';

export function deepFreeze<Value>(value: Value): Value {
  if (typeof value === 'object' && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    Object.values(value).forEach(deepFreeze);
  }

  return value;
}

export async function setup<Adapter extends StorageAdapter>(
  storage: Adapter,
): Promise<{ storage: Adapter; project: Project }> {
  const project = unwrap(
    await createProject(storage, { root: ROOT, name: 'Chat App' }, clockAt(FIRST_DAY)),
  );

  return { storage, project };
}

export async function names(storage: StorageAdapter, dir: string): Promise<string[]> {
  return (await storage.list(dir)).map((entry) => entry.name);
}

export function isSchemaFile(path: string): boolean {
  return path.includes('/schemas/');
}
