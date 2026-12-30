import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { initI18n } from '@/i18n';
import { ignoreCall, confirmAlways } from '@/features/editor/test-support';
import { SchemaList } from './schema-list';

const SCHEMAS = ['a', 'b'].map((id) => ({
  id,
  name: id.toUpperCase(),
  file: `schemas/${id}.json`,
  updatedAt: '2020-01-02T12:00:00.000Z',
}));

beforeAll(async () => {
  await initI18n('en');
});

afterEach(cleanup);

function deleteButtonOfFirstRow() {
  const [first] = screen.getAllByRole('button', { name: 'Delete diagram' });

  if (first === undefined) {
    throw new Error('no rows');
  }

  return first;
}

/** A row chosen and the delete question opened in one commit: what the list does, in order. */
async function chooseRowUnderQuestion() {
  const done: string[] = [];
  let chooseSecond = () => {};

  function take(hold: string) {
    done.push(hold);

    return () => {};
  }

  function noteRowFocus(event: FocusEvent) {
    const row = (event.target as Element).closest('[data-schema-id]');

    if (row !== null) {
      done.push(`row ${row.getAttribute('data-schema-id')}`);
    }
  }

  function Screen() {
    const [activeId, setActiveId] = useState('a');

    chooseSecond = () => setActiveId('b');

    return (
      <SchemaList
        schemas={SCHEMAS}
        activeId={activeId}
        onSelect={ignoreCall}
        onCreate={confirmAlways}
        onRename={confirmAlways}
        onDelete={confirmAlways}
        holdFirst={() => take('first')}
        holdOpen={() => take('open')}
      />
    );
  }

  render(<Screen />);
  // a click that leaves the focus nowhere, as in WebKit: the chosen row has to take it
  fireEvent.click(screen.getByRole('button', { name: 'B' }));
  document.addEventListener('focusin', noteRowFocus);

  await act(async () => {
    chooseSecond();
    fireEvent.click(deleteButtonOfFirstRow());
  });

  document.removeEventListener('focusin', noteRowFocus);

  return done;
}

describe('the holds of the list', () => {
  it('asks to hold the first schema before it asks to hold the opening', async () => {
    const done = await chooseRowUnderQuestion();

    expect(done.filter((step) => !step.startsWith('row'))).toEqual(['first', 'open']);
  });

  it('takes the holds before the chosen row gets the focus', async () => {
    const done = await chooseRowUnderQuestion();

    expect(done).toHaveLength(3);
    expect(done.at(-1)).toBe('row b');
  });
});
