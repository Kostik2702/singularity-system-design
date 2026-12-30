import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { createProject, loadContracts } from '@/storage/projects';
import { makeOldDate } from '@/storage/testing/clock';
import { unwrap } from '@/storage/testing/results';

/*
 * The first `import()` of a chunk can take longer than the turn of the queue a test waits, so a file whose tests wait
 * so loads the contracts code beforehand: then a test run alone waits for the same steps as after its neighbours.
 */
export async function warmContractsCode() {
  await import('@/features/editor/screen/session-contracts');

  const storage = new MemoryStorage();
  const project = unwrap(
    await createProject(storage, { root: '/warm', name: 'Warm' }, { now: makeOldDate }),
  );

  // The storage has a chunk of its own, and only a call of it loads that one
  await loadContracts({ adapter: storage, project }, 'none');
}
