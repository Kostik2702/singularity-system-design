import type { StorageAdapter } from '@/common/types/storage/adapter';
import type { Project } from '@/common/types/storage/projects/project';
import { unwrap } from '@/storage/testing/results';
import { openProject, createSchema } from '@/storage/projects/index';
import { clockAt, FIRST_DAY } from '@/storage/testing/clock';

export type ManifestPair = readonly [id: string, file: string];

export function createHttpDoc(schemaId: string, tag = 'n') {
  return {
    formatVersion: 1,
    schemaId,
    edges: { e_1: [{ id: 'c_1', form: 'http', method: 'GET', path: `/x${tag}` }] },
  } as never;
}

interface World {
  adapter: StorageAdapter;
  dir: string;
}

async function readManifest(
  world: World,
): Promise<{ schemas: Array<Record<string, unknown>> } & Record<string, unknown>> {
  return JSON.parse(await world.adapter.readText(world.adapter.join(world.dir, 'project.json')));
}

/** Adds schemas through the product, then rewrites their `file` fields by hand (as a person or agent would). */
export async function createProjectWithFiles(
  world: World,
  files: string[],
  schemaWrites: boolean[] = files.map(() => true),
): Promise<Project> {
  let project = unwrap(await openProject(world.adapter, world.dir));

  for (let i = 0; i < files.length; i++) {
    project = unwrap(
      await createSchema({ adapter: world.adapter, project }, `S${i}`, clockAt(FIRST_DAY)),
    ).project;
  }

  const manifest = await readManifest(world);

  for (let i = 0; i < files.length; i++) {
    const entry = manifest.schemas[i] ?? {};
    const old = entry.file as string;
    const text = await world.adapter.readText(world.adapter.join(world.dir, old));

    await world.adapter.remove(world.adapter.join(world.dir, old));
    entry.file = files[i];

    if (schemaWrites[i]) {
      const segs = (files[i] ?? '').split('/');

      if (segs.length > 2) {
        await world.adapter.mkdir(world.adapter.join(world.dir, ...segs.slice(0, -1)));
      }

      await world.adapter.writeText(world.adapter.join(world.dir, ...segs), text);
    }
  }

  await writeRawManifest(world, manifest);

  return unwrap(await openProject(world.adapter, world.dir));
}

export async function writeRawManifest(world: World, manifest: unknown): Promise<void> {
  await world.adapter.writeText(
    world.adapter.join(world.dir, 'project.json'),
    `${JSON.stringify(manifest, null, 2)}\n`,
  );
}
