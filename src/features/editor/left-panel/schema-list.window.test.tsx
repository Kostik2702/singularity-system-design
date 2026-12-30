// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { initI18n } from '@/i18n';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { createProject } from '@/storage/projects';
import { Dialog } from '@/ui/components/dialog';
import { Select } from '@/ui/components/select';
import { createProjectSession } from '@/features/editor/screen/project-session';
import { ignoreCall, confirmAlways } from '@/features/editor/test-support';
import { SchemaList } from './schema-list';

const SCHEMAS = [
  { id: 'sch_a', name: 'Alpha', file: 'schemas/a.json', updatedAt: '2020-01-02T12:00:00.000Z' },
];

beforeAll(async () => {
  await initI18n('en');
  // the pointer is watched from the first session on
  const storage = new MemoryStorage();
  const created = await createProject(storage, { root: '/p', name: 'Chat' });

  if (!created.ok) {
    throw new Error('setup');
  }

  createProjectSession({ storage, initial: created.value, isAutosaveOn: () => true, onLeave() {} });
  // what Radix Select asks of an element and jsdom has not
  Element.prototype.scrollIntoView ??= () => {};
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.releasePointerCapture ??= () => {};
});

afterEach(async () => {
  fireEvent.mouseUp(document.body);
  await settle();
  cleanup();
});

function settle() {
  return act(() => new Promise((resolve) => setTimeout(resolve, 20)));
}

function show() {
  const onCreate = vi.fn(() => true);
  const onRename = vi.fn(() => true);
  const screenWith = (open: boolean) => (
    <>
      <SchemaList
        schemas={SCHEMAS}
        activeId="sch_a"
        onSelect={ignoreCall}
        onCreate={onCreate}
        onRename={onRename}
        onDelete={confirmAlways}
      />
      <Select label="Kind" options={[{ value: 'a', label: 'One' }]} />
      <Dialog open={open} title="Close?" actions={<button type="button">Stay</button>} />
    </>
  );
  const view = render(screenWith(false));
  const window = (open: boolean) => view.rerender(screenWith(open));

  return { onCreate, onRename, window, user: userEvent.setup() };
}

function field() {
  return document.querySelector<HTMLInputElement>('input')!;
}

function selectInNextTick(input: HTMLInputElement) {
  return new Promise<void>((resolve) => {
    setTimeout(() => {
      input.select();
      resolve();
    }, 0);
  });
}

type World = ReturnType<typeof show>;

function newField(world: World) {
  return world.user.click(screen.getByTestId('create-schema'));
}

function renameField(world: World) {
  return world.user.click(screen.getByRole('button', { name: 'Rename' }));
}

describe('a window that comes up over a name field (SSD-905, G-39)', () => {
  it.each([
    ['of a new schema', newField],
    ['of a renaming', renameField],
  ])('the field %s writes nothing and gets its letters and caret back', async (_, begin) => {
    const world = show();

    await begin(world);
    await world.user.keyboard('New');
    field().setSelectionRange(1, 1);
    act(() => world.window(true));
    await settle();

    expect(document.activeElement?.closest('[role=dialog]')).not.toBeNull();
    expect(world.onCreate).not.toHaveBeenCalled();
    expect(world.onRename).not.toHaveBeenCalled();

    act(() => world.window(false));
    // Radix may select the whole text of the element it gives the focus back to
    await act(() => selectInNextTick(field()));

    // the caret comes back a few ticks later: wait for it, not for a span of time
    await waitFor(() => {
      expect(document.activeElement).toBe(field());
      expect([field().value, field().selectionStart, field().selectionEnd]).toEqual(['New', 1, 1]);
    });

    await world.user.keyboard('{Enter}');
    expect(world.onCreate.mock.calls.length + world.onRename.mock.calls.length).toBe(1);
  });

  // the button is still down when the window comes, unlike in the tests above
  it.each([
    ['of a new schema', newField],
    ['of a renaming', renameField],
  ])('a press held in the field %s confirms nothing', async (_, begin) => {
    const world = show();

    await begin(world);
    await world.user.keyboard('New');
    await world.user.pointer({ keys: '[MouseLeft>]', target: field() });
    act(() => world.window(true));
    await settle();

    expect(world.onCreate).not.toHaveBeenCalled();
    expect(world.onRename).not.toHaveBeenCalled();
    expect(document.querySelector('input')).not.toBeNull();
  });

  it.each([
    ['"+"', 'New diagram'],
    ['the pencil', 'Rename'],
  ])('a window right after a click on %s leaves the field', async (_, name) => {
    const world = show();
    const button = screen.getByRole('button', { name });

    // no tick between the release and the window: the press still counts as under way
    fireEvent.pointerDown(button);
    fireEvent.mouseDown(button);
    fireEvent.mouseUp(button);
    fireEvent.click(button);
    act(() => world.window(true));
    await settle();

    expect(world.onCreate).not.toHaveBeenCalled();
    expect(world.onRename).not.toHaveBeenCalled();
    expect(document.querySelector('input')).not.toBeNull();
  });

  it('a field with nothing to write is not cancelled either', async () => {
    const world = show();

    await renameField(world);
    act(() => world.window(true));
    await settle();
    act(() => world.window(false));
    await settle();

    expect(document.activeElement).toBe(field());
    expect(field().value).toBe('Alpha');
  });

  it.each([
    ['of a new schema', newField, 'onCreate' as const],
    ['of a renaming', renameField, 'onRename' as const],
  ])('a press that opens a list confirms the field %s as before', async (_, begin, called) => {
    const world = show();

    await begin(world);
    await world.user.keyboard('New');
    await world.user.pointer({ keys: '[MouseLeft>]', target: screen.getByRole('combobox') });
    await settle();

    expect(screen.getByRole('listbox')).toBeTruthy();
    expect(world[called]).toHaveBeenCalledTimes(1);
  });
});

describe('the second "+" at the close of the window (SSD-905)', () => {
  it('is forgotten, and holds till the creation is over: it may not have decided yet', async () => {
    const release = vi.fn();
    const holdOpen = vi.fn<(newer: (closing?: true) => void) => () => void>(() => release);
    let answer!: (ok: boolean) => void;
    const onCreate = () =>
      new Promise<boolean>((resolve) => {
        answer = resolve;
      });

    render(
      <SchemaList
        schemas={SCHEMAS}
        activeId="sch_a"
        onSelect={ignoreCall}
        onCreate={onCreate}
        onRename={confirmAlways}
        onDelete={confirmAlways}
        holdOpen={holdOpen}
      />,
    );
    const user = userEvent.setup();
    const plus = () => user.click(screen.getByTestId('create-schema'));

    await plus();
    await user.keyboard('{Enter}');
    await plus();
    act(() => holdOpen.mock.lastCall![0](true));
    await settle();
    expect(release).not.toHaveBeenCalled();

    await act(async () => answer(true));

    expect(release).toHaveBeenCalled();
    expect(document.querySelector('input')).toBeNull();
  });
});
