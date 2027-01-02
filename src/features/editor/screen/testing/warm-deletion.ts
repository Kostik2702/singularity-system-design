import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { createProject, createSchema, deleteSchema } from '@/storage/projects';
import { makeOldDate } from '@/storage/testing/clock';
import { unwrap } from '@/storage/testing/results';

/*
 * The first load of the deletion code takes longer than the turn of the queue a test with fake timers waits for,
 * so a file whose tests delete a schema loads it beforehand.
 */
export async function warmDeletionCode() {
  const storage = new MemoryStorage();
  const created = unwrap(
    await createProject(storage, { root: '/warm', name: 'Warm' }, { now: makeOldDate }),
  );
  const { project, schema } = unwrap(
    await createSchema({ adapter: storage, project: created }, 'Warm', { now: makeOldDate }),
  );

  // Only a call of deleteSchema loads the chunk of the deletion, so the schema is deleted for real
  unwrap(await deleteSchema({ adapter: storage, project }, schema.id, { now: makeOldDate }));
}
