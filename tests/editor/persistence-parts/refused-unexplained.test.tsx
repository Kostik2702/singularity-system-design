// A refusal with no description for the person; the texts are typed by hand, not taken from the code.
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { createCloseGuard } from '@/app/close-guard';
import { CloseGuardDialog } from '@/app/close-guard-dialog';
import type { PersistableState, PersistableStore } from '@/common/types/editor/persistable-store';
import { createPersistence } from '@/editor/persistence/persistence';
import { ProjectOpError } from '@/features/app-context';
import { initI18n } from '@/i18n';
import { emptyContractsFile } from '@/model/contracts';
import { blankSchema } from '@/model/fixtures';

afterEach(cleanup);

const OF_SCHEMA = 'Не удалось сохранить схему. Правки остались несохранёнными.';
const OF_CONTRACTS = 'Не удалось сохранить контракты схемы. Правки остались несохранёнными.';
const REASON = 'Проверьте, что папка доступна для записи, и попробуйте ещё раз. Файл: ';

function told(path: string) {
  return new ProjectOpError({ code: 'io', path });
}

function untold() {
  return new Error('EPERM inner words');
}

/** Both parts unsaved (or the contracts alone), nothing is ever marked as saved. */
function storeOf(isSchemaDirty: boolean): PersistableStore {
  const state: PersistableState = {
    schema: blankSchema({ name: 'X' }),
    contracts: { kind: 'ready', doc: emptyContractsFile('s') },
    hasUnsavedSchema: isSchemaDirty,
    hasUnsavedContracts: true,
    schemaEpoch: 0,
    schemaRevision: isSchemaDirty ? 1 : 0,
    contractsRevision: 1,
    hasUnsavedLink: false,
    hasHalfSavedLink: false,
    markSaved: () => {},
  };

  return { getState: () => state, subscribe: () => () => {} };
}

it.each([
  [
    'both, that of the sheet untold',
    { sheet: untold(), contracts: told('/p/x.contracts.json'), text: OF_SCHEMA },
  ],
  ['the contracts alone, untold', { sheet: null, contracts: untold(), text: OF_CONTRACTS }],
  // The control: the same window does show a reason and a path when there is a description
  [
    'both, that of the contracts untold',
    { sheet: told('/p/x.json'), contracts: untold(), text: `${OF_SCHEMA} ${REASON}/p/x.json` },
  ],
  [
    'the contracts alone, told',
    {
      sheet: null,
      contracts: told('/p/x.contracts.json'),
      text: `${OF_CONTRACTS} ${REASON}/p/x.contracts.json`,
    },
  ],
])('%s', async (_what, { sheet, contracts, text }) => {
  await initI18n('ru');
  const persistence = createPersistence({
    store: storeOf(sheet !== null),
    saveSchema: () => (sheet ? Promise.reject(sheet) : Promise.resolve()),
    saveContracts: () => Promise.reject(contracts),
    isAutosaveOn: () => true,
  });

  await persistence.save();
  const guard = createCloseGuard({
    getWork: () => ({
      hasUnsavedChanges: () => persistence.hasUnsavedChanges(),
      lastError: () => persistence.lastError,
      failure: () => persistence.failure,
      flush: async () => {},
      save: async () => {},
      freeze: () => {},
      unfreeze: () => {},
    }),
    isAutosaveOn: () => true,
  });

  render(<CloseGuardDialog guard={guard} />);
  const done = guard.onCloseRequest({ preventDefault: () => {} });

  expect((await screen.findByRole('alert')).textContent).toBe(text);
  guard.answer('cancel');
  await done;
});
