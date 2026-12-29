// The window "saved separately" and its delete question pass the focus on two timer ticks after a press: a closing
// window gives the focus back after the first one.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EditorSession } from '../../../../common/types/features/editor/editor-session';
import type { ProjectSchemaEntry } from '../../../../common/types/model/schema/project-file';
import { initI18n } from '../../../../i18n';
import { MemoryStorage } from '../../../../storage/adapters/memory/memory-storage';
import { AppContextProvider } from '../../../app-context';
import { fakeAppContext } from '../../../app-context/test-support';
import { SavedApartWindow } from './saved-apart-window';

const storage = new MemoryStorage();

beforeAll(() => initI18n('en'));

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function entryOf(id: string): ProjectSchemaEntry {
  return { id, name: id.toUpperCase(), file: `schemas/${id}.json` } as ProjectSchemaEntry;
}

/** The window about `x` and then `y`, over the rows of the list and the button that had the focus. */
function Stand() {
  const [returned, setReturned] = useState(['x', 'y']);
  const [schemas, setSchemas] = useState(['x', 'y', 'z'].map(entryOf));
  const model = {
    returned,
    session: null,
    busy: false,
    closing: false,
    project: { manifest: { schemas } },
    takeReturned: (id: string) => setReturned((all) => all.filter((one) => one !== id)),
    remove: (id: string) => {
      setSchemas((all) => all.filter((one) => one.id !== id));

      return Promise.resolve({ ok: true });
    },
  } as unknown as EditorSession;

  return (
    <AppContextProvider value={fakeAppContext({ storage })}>
      <button type="button" autoFocus>
        opener
      </button>
      {schemas.map((schema) => (
        <div key={schema.id} data-testid="schema-item" data-schema-id={schema.id}>
          <button type="button">{schema.name}</button>
        </div>
      ))}
      <SavedApartWindow model={model} lacksContracts={() => Promise.resolve(false)} />
    </AppContextProvider>
  );
}

function pass(delayMs: number) {
  return act(() => vi.advanceTimersByTimeAsync(delayMs));
}

/** The timers of one tick: what they set up runs on the next one. */
function tick() {
  act(() => {
    vi.advanceTimersToNextTimer();
  });
}

/** The two ticks are over, and the next window has not looked for its way yet. */
function settle() {
  return pass(10);
}

/** The window looks for its way from time to time. */
function awaitWindow() {
  return pass(100);
}

function button(name: string) {
  // a modal window hides the rest from the accessibility tree
  return screen.getByRole('button', { name, hidden: true });
}

async function showWindow() {
  render(<Stand />);
  await awaitWindow();
}

async function askToDelete() {
  fireEvent.click(button('Delete diagram'));
  await settle();
}

/** The answer of the question; `after` happens one tick later, before the focus is passed on. */
async function answer(name: string, after: () => void) {
  fireEvent.click(button(name));
  // the outcome of the deletion is read first: only then are the two ticks started
  await act(async () => {});
  setTimeout(after, 0);
  await settle();
}

function loseFocus() {
  (document.activeElement as HTMLElement).blur();
}

describe('the delete question of the window', () => {
  it('opens a tick after the closed window gave the focus back', async () => {
    await showWindow();
    fireEvent.click(button('Delete diagram'));

    tick();

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(button('opener'));
    tick();
    expect(document.activeElement).toBe(button('Cancel'));
  });
});

describe('the focus after the answer of the delete question', () => {
  it('goes to the neighbour row over what a closing window gives back a tick later', async () => {
    await showWindow();
    await askToDelete();

    await answer('Delete', () => button('opener').focus());

    expect(document.activeElement).toBe(button('Y'));
  });

  it('returns after "Cancel" when it got lost a tick after the answer', async () => {
    await showWindow();
    await askToDelete();

    await answer('Cancel', loseFocus);

    expect(document.activeElement).toBe(button('opener'));
  });

  it('returns after "Cancel" of the second question, whose first one deleted', async () => {
    await showWindow();
    await askToDelete();
    await answer('Delete', () => {});
    await awaitWindow();
    await askToDelete();

    await answer('Cancel', loseFocus);

    expect(document.activeElement).toBe(button('Y'));
  });
});
