import type { World } from './support';

export function saveOpen(world: World) {
  return world.open().persistence.save();
}

export function saveStatusOf(world: World) {
  return world.open().persistence.status;
}

export function schemaPathOf(world: World, name: string) {
  return world.storage.join(world.project.dir, 'schemas', name);
}

export function noticeOf(world: World) {
  return world.session.getSnapshot().notice;
}
