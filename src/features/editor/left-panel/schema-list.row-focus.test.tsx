import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProjectSchemaEntry } from '@/common/types/model/schema/project-file';
import { initI18n } from '@/i18n';
import { ignoreCall, confirmAlways } from '@/features/editor/test-support';
import { SchemaList } from './schema-list';

function entry(id: string): ProjectSchemaEntry {
  return {
    id,
    name: id.toUpperCase(),
    file: `schemas/${id}.json`,
    updatedAt: '2020-01-02T12:00:00.000Z',
  };
}

const SCHEMAS = [entry('a'), entry('b'), entry('c')];
const WITHOUT_ENTRY_B = [entry('a'), entry('c')];

beforeAll(async () => {
  await initI18n('en');
});

beforeEach(() => vi.useFakeTimers());

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function list(
  schemas: readonly ProjectSchemaEntry[],
  onDelete: () => Promise<boolean> | boolean = confirmAlways,
) {
  return (
    <SchemaList
      schemas={schemas}
      activeId="a"
      onSelect={ignoreCall}
      onCreate={confirmAlways}
      onRename={confirmAlways}
      onDelete={onDelete}
    />
  );
}

function focusRowButton(name: string) {
  screen.getByRole('button', { name }).focus();
}

function runTimers() {
  return act(() => vi.runAllTimersAsync());
}

describe('the focus of a row that left the list', () => {
  it('is not passed on when something else took it after one tick', async () => {
    const view = render(list(SCHEMAS));
    const plus = screen.getByTestId('create-schema');
    const focused: (string | null)[] = [];

    focusRowButton('B');
    view.rerender(list(WITHOUT_ENTRY_B));

    document.addEventListener('focusin', (event) => {
      focused.push((event.target as HTMLElement).textContent);
    });

    // a window gives the focus back one tick after it closed
    setTimeout(() => plus.focus(), 0);
    await runTimers();

    // only "+", which has no text: no row had the focus on the way there
    expect(focused).toEqual(['']);
    expect(document.activeElement).toBe(plus);
  });

  it('stays where it is when the row is back within two ticks', async () => {
    const view = render(list(SCHEMAS));

    focusRowButton('B');
    view.rerender(list(WITHOUT_ENTRY_B));
    view.rerender(list(SCHEMAS));
    await runTimers();

    expect(screen.getByRole('button', { name: 'B' })).toBeTruthy();
    expect(document.activeElement).toBe(document.body);
  });
});

/** The deletion of the second row, confirmed and not yet answered; returns its answer. */
async function deleteSecondRow() {
  let answer: (ok: boolean) => void = () => {};

  function onDelete() {
    return new Promise<boolean>((resolve) => {
      answer = resolve;
    });
  }

  render(
    <>
      <div>{list(SCHEMAS, onDelete)}</div>
      <input aria-label="Title" />
    </>,
  );
  const [, second] = screen.getAllByRole('button', { name: 'Delete diagram' });

  if (second === undefined) {
    throw new Error('no second row');
  }

  fireEvent.click(second);
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete' }));
  await runTimers();

  return async () => {
    answer(true);
    await runTimers();
  };
}

describe('the end of a deletion', () => {
  it('leaves the focus in the field begun outside the column meanwhile', async () => {
    const finish = await deleteSecondRow();
    const field = screen.getByRole('textbox', { name: 'Title' });

    field.focus();
    await finish();

    expect(document.activeElement).toBe(field);
  });
});
