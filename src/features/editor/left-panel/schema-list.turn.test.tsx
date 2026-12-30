// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Project } from '@/common/types/storage/projects/project';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { createProject, createSchema } from '@/storage/projects';
import { ScriptedStorage } from '@/storage/testing/scripted-storage';
import { createProjectSession } from '@/features/editor/screen/project-session';
import { ignoreCall, confirmAlways } from '@/features/editor/test-support';
import { SchemaList } from './schema-list';

// The end of a deletion leaves the focus where it went meanwhile.

beforeEach(() => vi.useFakeTimers());

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function settle() {
  return vi.advanceTimersByTimeAsync(0);
}

const entries = ['a', 'b', 'c'].map((id) => ({
  id,
  file: `schemas/${id}.json`,
  name: id.toUpperCase(),
  updatedAt: '2026-12-28T00:00:00.000Z',
}));

function rowButton(id: string) {
  return document.querySelector<HTMLButtonElement>(`[data-schema-id="${id}"] button`)!;
}

function draw(onDelete: (id: string) => Promise<boolean> | boolean = () => true) {
  render(
    <SchemaList
      schemas={entries}
      activeId="a"
      onSelect={ignoreCall}
      onCreate={confirmAlways}
      onRename={confirmAlways}
      onDelete={onDelete}
    />,
  );
}

describe('"to the projects" is called off by what the list begins', () => {
  it.each([
    ['the pencil', () => screen.getAllByRole('button', { name: /rename|Переименовать/i })[1]!],
    ['the bin', () => screen.getAllByRole('button', { name: /delete|Удалить/i })[1]!],
    ['"+"', () => screen.getByTestId('create-schema')],
  ])('%s', async (_, button) => {
    const storage = new ScriptedStorage(new MemoryStorage());
    const created = await createProject(storage, { root: '/p', name: 'Chat' });

    if (!created.ok) {
      throw new Error('setup');
    }

    const next = await createSchema({ adapter: storage, project: created.value }, 'Main');

    if (!next.ok) {
      throw new Error('setup');
    }

    const project: Project = next.value.project;
    const onLeave = vi.fn();
    const session = createProjectSession({
      storage,
      initial: project,
      isAutosaveOn: () => true,
      onLeave,
    });

    session.start();
    await settle();
    draw();
    const held = storage.hold('writeText', (path) => path.endsWith('/project.json'));

    void session.rename(project.manifest.schemas[0]!.id, 'Other');
    await settle();
    session.leave();
    fireEvent.click(button());
    held.release();
    await settle();
    expect(onLeave).not.toHaveBeenCalled();
    session.leave();
    await settle();
    expect(onLeave).toHaveBeenCalledTimes(1);
  });
});

describe('the end of a deletion (FR-7)', () => {
  async function confirmed() {
    let end: (ok: boolean) => void = () => {};

    draw(
      () =>
        new Promise<boolean>((resolve) => {
          end = resolve;
        }),
    );

    fireEvent.click(screen.getAllByRole('button', { name: /delete|Удалить/i })[1]!);
    await settle();
    const yes = screen.getByRole('dialog').querySelectorAll('button');

    fireEvent.click(yes[yes.length - 1]!);
    await settle();
    (document.activeElement as HTMLElement | null)?.blur();

    return async () => {
      end(true);
      await vi.advanceTimersByTimeAsync(10);
    };
  }

  it('gives the focus to the neighbour when nothing was done meanwhile', async () => {
    const finish = await confirmed();

    await finish();
    expect(document.activeElement).toBe(rowButton('c'));
  });

  it('leaves it on the row chosen meanwhile', async () => {
    const finish = await confirmed();

    rowButton('a').focus();
    await finish();
    expect(document.activeElement).toBe(rowButton('a'));
  });

  it('takes none after a press that left the focus nowhere (WebKit)', async () => {
    const finish = await confirmed();

    fireEvent.pointerDown(document.body);
    await finish();
    expect(document.activeElement).toBe(document.body);
  });
});
