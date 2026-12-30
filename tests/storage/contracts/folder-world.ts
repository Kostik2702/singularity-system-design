import type { StorageAdapter } from '@/common/types/storage/adapter';
import type { Project } from '@/common/types/storage/project';
import { unwrap } from '@/storage/testing/results';
import { openProject, createSchema } from '@/storage/projects/index';
import { clockAt, FIRST_DAY } from '@/storage/testing/clock';

interface World {
  adapter: StorageAdapter;
  dir: string;
  schemas: string;
}

/** Schemas created through the product, then their `file` rewritten by hand (as a person or an agent would). */
export async function createProjectWithEntries(world: World, files: string[]): Promise<Project> {
  let project = unwrap(await openProject(world.adapter, world.dir));

  for (let i = 0; i < files.length; i++) {
    project = unwrap(
      await createSchema({ adapter: world.adapter, project }, `S${i}`, clockAt(FIRST_DAY)),
    ).project;
  }

  const manifestPath = world.adapter.join(world.dir, 'project.json');
  const manifest = JSON.parse(await world.adapter.readText(manifestPath));

  for (let i = 0; i < files.length; i++) {
    const old = manifest.schemas[i].file as string;
    const text = await world.adapter.readText(world.adapter.join(world.dir, old));

    await world.adapter.remove(world.adapter.join(world.dir, old));
    manifest.schemas[i].file = files[i];
    await world.adapter.writeText(
      world.adapter.join(world.dir, ...(files[i] ?? '').split('/')),
      text,
    );
  }

  await world.adapter.writeText(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);

  return unwrap(await openProject(world.adapter, world.dir));
}

export function writeSchemaFile(world: World, name: string, text: string) {
  return world.adapter.writeText(world.adapter.join(world.schemas, name), text);
}
