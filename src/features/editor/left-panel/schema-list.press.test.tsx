import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { ProjectSchemaEntry } from '@/common/types/model/schema/project-file';
import { initI18n } from '@/i18n';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { createProject } from '@/storage/projects';
import { createProjectSession } from '@/features/editor/screen/project-session';
import { SchemaList } from './schema-list';

function entry(id: string, name: string): ProjectSchemaEntry {
  return {
    id,
    name,
    file: `schemas/${id}.json`,
    updatedAt: '2020-01-02T12:00:00.000Z',
  };
}

const SCHEMAS = [entry('sch_a', 'Alpha'), entry('sch_b', 'Beta')];

beforeAll(async () => {
  await initI18n('en');
  // The document is watched for the pointer from the first session on
  const storage = new MemoryStorage();
  const created = await createProject(storage, { root: '/p', name: 'Chat' });

  if (!created.ok) {
    throw new Error('setup');
  }

  createProjectSession({ storage, initial: created.value, isAutosaveOn: () => true, onLeave() {} });
});

afterEach(async () => {
  cleanup();
  await released();
});

function released() {
  return act(async () => {
    fireEvent.mouseUp(document.body);
    await new Promise((resolve) => setTimeout(resolve, 10));
  });
}

function show(schemas = SCHEMAS) {
  const props = {
    activeId: 'sch_a',
    onSelect: vi.fn(),
    onCreate: vi.fn(() => new Promise<boolean>(() => {})),
    onRename: vi.fn(() => true),
    onDelete: vi.fn(),
  };
  const view = render(<SchemaList schemas={schemas} {...props} />);
  const rerender = (next: ProjectSchemaEntry[]) =>
    view.rerender(<SchemaList schemas={next} {...props} />);

  return { rerender, user: userEvent.setup() };
}

/** A press outside the field, as far as the blur it causes. */
function pressAway() {
  act(() => {
    fireEvent.mouseDown(document.body);
    screen.getByRole('textbox').blur();
  });
}

describe('SchemaList under a pressed pointer (SSD-878)', () => {
  it('an emptied field leaves only at the release', async () => {
    const { user } = show();

    await user.click(screen.getByTestId('create-schema'));
    await user.clear(screen.getByRole('textbox'));

    await pressAway();
    expect(screen.queryByRole('textbox')).not.toBeNull();

    await released();
    expect(screen.queryByRole('textbox')).toBeNull();
  });

  it('an emptied field without a press leaves at once', async () => {
    const { user } = show();

    await user.click(screen.getByTestId('create-schema'));
    await user.clear(screen.getByRole('textbox'));
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('textbox')).toBeNull();
  });

  it('"+" pressed on an emptied field opens a fresh one that stays', async () => {
    const { user } = show();

    await user.click(screen.getByTestId('create-schema'));
    await user.clear(screen.getByRole('textbox'));

    await user.click(screen.getByTestId('create-schema'));
    await released();

    expect(screen.getByRole<HTMLInputElement>('textbox').value).toBe('Diagram 3');
  });

  it('the row of the new schema is not drawn while the field is there', async () => {
    const { rerender, user } = show();

    await user.click(screen.getByTestId('create-schema'));
    await user.keyboard('{Enter}');
    rerender([...SCHEMAS, entry('sch_new', 'Diagram 3')]);

    const drawn = screen.getAllByTestId('schema-item').map((row) => row.className);

    expect(drawn.map((name) => name.split(' ').includes('hidden'))).toEqual([false, false, true]);
  });
});
