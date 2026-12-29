import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { ProjectSchemaEntry } from '../../../common/types/model/schema/project-file';
import { initI18n } from '../../../i18n';
import { SchemaList } from './schema-list';

function entry(id: string, name: string): ProjectSchemaEntry {
  return { id, name, file: `schemas/${id}.json`, updatedAt: '2020-01-02T12:00:00.000Z' };
}

const SCHEMAS = [entry('sch_a', 'Alpha'), entry('sch_b', 'Beta')];

beforeAll(async () => {
  await initI18n('en');
});
afterEach(cleanup);

/** "+", a name and Enter: the write of the new schema is answered by the test. */
async function sendNewSchema() {
  let answer: (ok: boolean) => void = () => {};
  const props = {
    activeId: 'sch_a',
    onSelect: vi.fn(),
    onCreate: vi.fn(
      () =>
        new Promise<boolean>((resolve) => {
          answer = resolve;
        }),
    ),
    onRename: vi.fn(() => false),
    onDelete: vi.fn(),
  };
  const view = render(<SchemaList schemas={SCHEMAS} {...props} />);
  const user = userEvent.setup();

  await user.click(screen.getByTestId('create-schema'));
  const field = screen.getByRole<HTMLInputElement>('textbox');

  await user.clear(field);
  await user.type(field, 'Bills');
  field.setSelectionRange(1, 1);
  await user.keyboard('{Enter}');

  return {
    user,
    field,
    showSchemas: (schemas: ProjectSchemaEntry[]) =>
      view.rerender(<SchemaList schemas={schemas} {...props} />),
    refuse: () => act(async () => answer(false)),
  };
}

function renameFirstRow(user: ReturnType<typeof userEvent.setup>) {
  const [first] = screen.getAllByRole('button', { name: 'Rename' });

  if (first === undefined) {
    throw new Error('no row');
  }

  return user.click(first);
}

describe('the list while a new schema is being written', () => {
  it('draws the row of the new schema once its field is closed', async () => {
    const world = await sendNewSchema();

    world.showSchemas([...SCHEMAS, entry('sch_new', 'Bills')]);
    await renameFirstRow(world.user);

    const row = screen.getByRole('button', { name: 'Bills' }).closest('[data-testid=schema-item]');

    expect(row?.classList.contains('hidden')).toBe(false);
  });

  it('keeps the same field, with its letters and caret, when the write is refused', async () => {
    const world = await sendNewSchema();

    // a second "+" asks for the next field while the first one is being written
    await world.user.click(screen.getByTestId('create-schema'));
    await world.refuse();

    const field = screen.getByRole<HTMLInputElement>('textbox');

    expect(field).toBe(world.field);
    expect([field.value, field.selectionStart, field.selectionEnd]).toEqual(['Bills', 1, 1]);
  });

  it('closes the renaming of another row when "+" is pressed', async () => {
    const world = await sendNewSchema();

    await renameFirstRow(world.user);
    // a refused renaming stays open after the focus leaves it: only "+" itself can close it
    await world.user.keyboard('Gamma{Enter}');
    expect(screen.getByRole<HTMLInputElement>('textbox').value).toBe('Gamma');

    await world.user.click(screen.getByTestId('create-schema'));

    expect(screen.queryByRole('textbox')).toBeNull();
  });
});
