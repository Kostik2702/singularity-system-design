import type { StorageAdapter } from '@/common/types/storage/adapter';

interface World {
  adapter: StorageAdapter;
  schemas: string;
}

export function writeSchemaFile(world: World, name: string, text: string) {
  return world.adapter.writeText(world.adapter.join(world.schemas, name), text);
}
