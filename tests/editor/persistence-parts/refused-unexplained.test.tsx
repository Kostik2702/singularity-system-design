// SSD-943 (tester), S-7: a refusal that has no description for the person. The real writer, guard and window; the two
// save functions refuse with what the scenario says. The texts are typed by hand from the ticket (G-1, G-12).
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { createCloseGuard } from '../../../src/app/close-guard';
import { CloseGuardDialog } from '../../../src/app/close-guard-dialog';
import type {
  PersistableState,
  PersistableStore,
} from '../../../src/common/types/editor/persistable-store';
import { createPersistence } from '../../../src/editor/persistence/persistence';
import { ProjectOpError } from '../../../src/features/app-context';
import { initI18n } from '../../../src/i18n';
import { emptyContractsFile } from '../../../src/model/contracts';
import { blankSchema } from '../../../src/model/fixtures';

afterEach(cleanup);

const OF_SCHEMA = 'Не удалось сохранить схему. Правки остались несохранёнными.';
const OF_CONTRACTS = 'Не удалось сохранить контракты схемы. Правки остались несохранёнными.';
const REASON = 'Проверьте, что папка доступна для записи, и попробуйте ещё раз. Файл: ';
const told = (path: string) => new ProjectOpError({ code: 'io', path });
const untold = () => new Error('EPERM inner words');

/** Both parts unsaved (or the contracts alone), nothing is ever marked as saved. */
function storeOf(schemaDirty: boolean): PersistableStore {
  const state: PersistableState = {
    schema: blankSchema({ name: 'X' }),
    contracts: { kind: 'ready', doc: emptyContractsFile('s') },
    schemaDirty,
    contractsDirty: true,
    schemaEpoch: 0,
    schemaRev: schemaDirty ? 1 : 0,
    contractsRev: 1,
    linkedUnsaved: false,
    linkedHalfSaved: false,
    markSaved: () => {},
  };

  return { getState: () => state, subscribe: () => () => {} };
}

it.each([
  ['both, that of the sheet untold', untold(), told('/p/x.contracts.json'), OF_SCHEMA],
  ['the contracts alone, untold', null, untold(), OF_CONTRACTS],
  // the control: the same window does show a reason and a path when there is a description
  [
    'both, that of the contracts untold',
    told('/p/x.json'),
    untold(),
    `${OF_SCHEMA} ${REASON}/p/x.json`,
  ],
  [
    'the contracts alone, told',
    null,
    told('/p/x.contracts.json'),
    `${OF_CONTRACTS} ${REASON}/p/x.contracts.json`,
  ],
])('%s', async (_what, sheet, contracts, text) => {
  await initI18n('ru');
  const p = createPersistence({
    store: storeOf(sheet !== null),
    saveSchema: () => (sheet ? Promise.reject(sheet) : Promise.resolve()),
    saveContracts: () => Promise.reject(contracts),
    getAutosave: () => true,
  });

  await p.save();
  const guard = createCloseGuard({
    getWork: () => ({
      hasUnsavedChanges: () => p.hasUnsavedChanges(),
      lastError: () => p.lastError,
      failure: () => p.failure,
      flush: async () => {},
      save: async () => {},
      freeze: () => {},
      unfreeze: () => {},
    }),
    getAutosave: () => true,
  });

  render(<CloseGuardDialog guard={guard} />);
  const done = guard.onCloseRequest({ preventDefault: () => {} });

  expect((await screen.findByRole('alert')).textContent).toBe(text);
  guard.answer('cancel');
  await done;
});
