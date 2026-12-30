import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { EditorSession } from '@/common/types/features/editor/editor-session';
import { initI18n } from '@/i18n';
import { DEFAULT_SETTINGS } from '@/storage/settings';
import { AppContextProvider } from '@/features/app-context';
import { fakeAppContext } from '@/features/app-context/test-support';
import { http, newStore, webApi } from '@/features/contracts/test-support';
import { LostBar } from './lost-bar';

beforeAll(() => initI18n('en'));
afterEach(cleanup);

const REMOVED = /was removed from the project outside this window/;

/** The bar of a lost schema with nothing to save yet, under autosave. */
function mountLost() {
  const [nodes, edges] = webApi();
  const store = newStore([...nodes], [...edges], { e1: [http('c1'), http('c2')] });
  const session = { schemaId: 'sch_1', store } as unknown as NonNullable<EditorSession['session']>;
  const model = {
    session,
    removed: new Set(['sch_1']),
    hushed: null,
    project: { manifest: { schemas: [{ id: 'sch_1', name: 'Orders' }] } },
    hush: vi.fn(),
    saveLost: vi.fn(),
  } as unknown as EditorSession;
  const settings = { ...DEFAULT_SETTINGS, autosave: true };

  render(
    <AppContextProvider value={fakeAppContext({ settings })}>
      <LostBar model={model} session={session} />
    </AppContextProvider>,
  );

  return store;
}

describe('the bar of a lost schema under autosave', () => {
  it('leaves once only its contracts are unsaved: the write brings the window', () => {
    const store = mountLost();

    expect(screen.getByText(REMOVED)).toBeTruthy();

    act(() => {
      store.getState().dispatch({ type: 'moveContract', edgeId: 'e1', contractId: 'c1', to: 1 });
    });

    expect(screen.queryByText(REMOVED)).toBeNull();
  });
});
