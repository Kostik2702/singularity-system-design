import { describe, expect, it, vi } from 'vitest';

// a loadContracts that throws (a rejected write the read waited for): the phase must not stay in loading
vi.mock('@/storage/projects', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/storage/projects')>();
  let hasThrown = false;

  return {
    ...real,
    loadContracts: (...args: Parameters<typeof real.loadContracts>) => {
      if (!hasThrown) {
        hasThrown = true;

        return Promise.reject(new Error('boom'));
      }

      return real.loadContracts(...args);
    },
  };
});

import { createEditorStore } from '@/editor';
import { blankSchema } from '@/model/fixtures';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { createProject, createSchema } from '@/storage/projects';
import { unwrap } from '@/storage/testing/results';
import { createProjectWriteQueue } from '@/features/editor/screen/project-write-queue';
import { createSessionContracts } from '@/features/editor/screen/session-contracts';

describe('С-17: a throwing read (TH1, moved from SSD-524)', () => {
  it('С-17 TH1: a throwing loadContracts ends blocked io with the C path; retry then loads', async () => {
    const storage = new MemoryStorage();
    let project = unwrap(await createProject(storage, { root: '/p', name: 'P' }));
    const made = unwrap(await createSchema({ adapter: storage, project }, 'Alpha'));

    project = made.project;
    const queue = createProjectWriteQueue({ storage, initial: project, onProject: () => {} });
    const store = createEditorStore(blankSchema({ id: made.schema.id, name: 'Alpha' }));
    const { contracts } = createSessionContracts({
      storage,
      queue,
      store,
      schemaId: made.schema.id,
      hasSettledContracts: () => true,
      isCurrent: () => true,
      onAside: () => {},
    });

    await contracts.enter();
    const phase = store.getState().contracts;

    expect(phase.kind).toBe('blocked');
    expect(phase.kind === 'blocked' && phase.block.code).toBe('io');
    expect(phase.kind === 'blocked' && phase.block.path.endsWith('.contracts.json')).toBe(true);
    await contracts.retry();
    expect(store.getState().contracts.kind).toBe('ready');
  });
});
