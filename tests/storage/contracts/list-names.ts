import type { StorageAdapter } from '@/common/types/storage/adapter';

interface World {
  adapter: StorageAdapter;
  schemas: string;
}

export async function listNames(world: World, dir = world.schemas) {
  return (await world.adapter.list(dir)).map((entry) => entry.name).sort();
}
