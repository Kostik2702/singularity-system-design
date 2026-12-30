import { describe, expect, it, vi } from 'vitest';
import type { Project, ProjectResult } from '@/common/types/storage/project';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { createProject, openProject } from '@/storage/projects';
import { createProjectWriteQueue } from './project-write-queue';

function now() {
  return new Date(2020, 0, 2, 12);
}

/** Lets every promise that can settle without outside help settle. */
function settleAll() {
  return new Promise<void>((resolve) => setTimeout(resolve, 0));
}

function deferred() {
  let resolve!: () => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<void>((fulfil, refuse) => {
    resolve = fulfil;
    reject = refuse;
  });

  return { promise, resolve, reject };
}

async function setup() {
  const storage = new MemoryStorage();
  const created = await createProject(storage, { root: '/p', name: 'Chat' }, { now });

  if (!created.ok) {
    throw new Error('setup');
  }

  const onProject = vi.fn<(project: Project) => void>();
  const queue = createProjectWriteQueue({ storage, initial: created.value, onProject });

  return { storage, initial: created.value, queue, onProject };
}

/** Another project value: what a successful call returns. */
function renamed(project: Project, name: string): Project {
  return {
    ...project,
    manifest: { ...project.manifest, name },
  };
}

describe('enqueue', () => {
  it('starts a task only after the one queued before it has settled', async () => {
    const { queue } = await setup();
    const first = deferred();
    const order: string[] = [];

    void queue.enqueue(async () => {
      order.push('first start');
      await first.promise;
      order.push('first end');
    });
    void queue.enqueue(async () => {
      order.push('second start');
    });
    await settleAll();
    expect(order).toEqual(['first start']);

    first.resolve();
    await settleAll();
    expect(order).toEqual(['first start', 'first end', 'second start']);
  });

  it('a failed task rejects for its caller only; the next task still runs', async () => {
    const { queue } = await setup();
    const failing = queue.enqueue(() => Promise.reject(new Error('disk gone')));
    const next = queue.enqueue(() => Promise.resolve('ran'));

    await expect(failing).rejects.toThrow('disk gone');
    await expect(next).resolves.toBe('ran');
  });

  it('is tracked for the storage: a read of the project called at once waits for the task', async () => {
    const { storage, initial, queue } = await setup();

    // control: with nothing queued the read does not wait
    expect((await openProject(storage, initial.dir)).ok).toBe(true);

    const gate = deferred();

    void queue.enqueue(() => gate.promise);
    let isRead = false;
    const reading = openProject(storage, initial.dir).then(() => {
      isRead = true;
    });

    await settleAll();
    expect(isRead).toBe(false);

    gate.resolve();
    await reading;
    expect(isRead).toBe(true);
  });

  it('a failed task does not hold a read of the project back for good', async () => {
    const { storage, initial, queue } = await setup();
    const failed = queue.enqueue(() => Promise.reject(new Error('disk gone')));

    await expect(failed).rejects.toThrow();
    expect((await openProject(storage, initial.dir)).ok).toBe(true);
  });
});

describe('change', () => {
  it('passes the current project to the call and takes the project it returns', async () => {
    const { queue, initial, onProject } = await setup();
    const seen: Project[] = [];
    const next = renamed(initial, 'Next');

    const result = await queue.change(
      (project) => {
        seen.push(project);

        return Promise.resolve<ProjectResult<Project>>({ ok: true, value: next });
      },
      (value) => value,
    );

    expect(result).toEqual({ ok: true, value: next });
    expect(seen).toEqual([initial]);
    expect(queue.project()).toBe(next);
    expect(onProject).toHaveBeenCalledExactlyOnceWith(next);
  });

  it('a call starts from the result of the one before it, also when both were queued at once', async () => {
    const { queue, initial } = await setup();
    const seen: string[] = [];
    const step = (name: string) =>
      queue.change(
        (project) => {
          seen.push(project.manifest.name);

          return Promise.resolve<ProjectResult<string>>({ ok: true, value: name });
        },
        (value) => renamed(initial, value),
      );

    await Promise.all([step('One'), step('Two'), step('Three')]);

    expect(seen).toEqual([initial.manifest.name, 'One', 'Two']);
    expect(queue.project().manifest.name).toBe('Three');
  });

  it('a failed result leaves the project as it was and tells nobody', async () => {
    const { queue, initial, onProject } = await setup();
    const failure: ProjectResult<Project> = {
      ok: false,
      error: { code: 'io', path: '/p', storageCode: 'io' },
    };

    const result = await queue.change<Project>(
      () => Promise.resolve(failure),
      (value) => value,
    );

    expect(result).toBe(failure);
    expect(queue.project()).toBe(initial);
    expect(onProject).not.toHaveBeenCalled();
  });

  it('a call that throws rejects for its caller and the queue goes on', async () => {
    const { queue, initial } = await setup();
    const broken = queue.change(
      () => Promise.reject(new Error('boom')),
      (value: Project) => value,
    );

    await expect(broken).rejects.toThrow('boom');

    const next = renamed(initial, 'After');

    await queue.change(
      () => Promise.resolve<ProjectResult<Project>>({ ok: true, value: next }),
      (value) => value,
    );
    expect(queue.project()).toBe(next);
  });
});

describe('idle', () => {
  it('settles at once when nothing was queued', async () => {
    const { queue } = await setup();

    await expect(queue.idle()).resolves.toBeUndefined();
  });

  it('waits for the tasks queued up to the call, and not for the ones queued after it', async () => {
    const { queue } = await setup();
    const first = deferred();
    const later = deferred();

    void queue.enqueue(() => first.promise);
    let isIdle = false;

    void queue.idle().then(() => {
      isIdle = true;
    });
    void queue.enqueue(() => later.promise);

    await settleAll();
    expect(isIdle).toBe(false);
    first.resolve();
    await settleAll();
    expect(isIdle).toBe(true);
    later.resolve();
  });

  it('does not reject when a task failed', async () => {
    const { queue } = await setup();

    void queue.enqueue(() => Promise.reject(new Error('disk gone'))).catch(() => undefined);
    await expect(queue.idle()).resolves.toBeUndefined();
  });
});
