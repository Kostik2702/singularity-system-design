// @vitest-environment node
// The diagram in the window is replaced by another one: nothing the window remembered of the refusals of the former one
// may reach the new one. No screen does it yet, so the store and the saving are driven without a session.
import { describe, expect, it } from 'vitest';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import { createEditorStore } from '@/editor/core/store';
import { createPersistence } from '@/editor/persistence';
import { sheetOf } from '@tests/editor/contracts-outside/support';
import { OWN_CONTRACTS } from './support';

type Answer = (() => void) | null;

class Refused extends Error {
  readonly isForeignSheet: boolean;
  readonly hasForeignContracts: boolean;

  constructor(place: 'sheet' | 'contracts') {
    super(place);
    this.isForeignSheet = place === 'sheet';
    this.hasForeignContracts = place === 'contracts';
  }
}

function refuse(place: 'sheet' | 'contracts'): Answer {
  return () => {
    throw new Refused(place);
  };
}

function open() {
  const store = createEditorStore(JSON.parse(sheetOf(['e1'])) as SchemaFile);
  const log: string[] = [];
  /** What the next writes of each part do before they answer; past the end they pass. */
  const answers: Record<'sheet' | 'contracts', Answer[]> = { sheet: [], contracts: [] };
  const write = async (part: 'sheet' | 'contracts', way: string) => {
    log.push(`${part} ${way}`);
    await Promise.resolve();
    answers[part].shift()?.();
  };

  const persistence = createPersistence({
    store,
    saveSchema: (_, isAddOnly) => write('sheet', isAddOnly ? 'only missing' : 'as usual'),
    saveContracts: (_, isUntouched, shouldKeep) =>
      write('contracts', shouldKeep || isUntouched ? 'unedited' : 'as usual'),
    isAutosaveOn: () => false,
  });

  function load(): void {
    const ticket = store.getState().beginContractsLoad();
    const doc = JSON.parse(OWN_CONTRACTS) as ContractsFile;

    store.getState().settleContractsLoad(ticket, { kind: 'doc', doc });
  }

  function replace(): void {
    store.getState().replaceSchema(JSON.parse(sheetOf(['e1'])) as SchemaFile);
    load();
  }

  load();

  return {
    persistence,
    answers,
    log,
    replace,
    undo: () => store.getState().undo(),
    name: () =>
      store.getState().dispatch({ type: 'updateNode', id: 'n_1', patch: { name: 'mine' } }),
    title: () =>
      store.getState().dispatch({
        type: 'setContractValue',
        edgeId: 'e1',
        contractId: 'c1',
        path: ['title'],
        value: 'mine',
      }),
  };
}

type Stand = ReturnType<typeof open>;

/** The edit of the part is refused, undone, and saved again. Returns how it went then. */
async function repeatAfterRefusal(stand: Stand, part: 'sheet' | 'contracts'): Promise<string[]> {
  stand.answers[part].push(refuse(part));
  (part === 'sheet' ? stand.name : stand.title)();
  await stand.persistence.save();
  stand.undo();
  stand.log.length = 0;
  await stand.persistence.save();

  return stand.log;
}

describe('the former diagram was ahead on the disk', () => {
  it('its sheet: that of the new one goes only where there is none', async () => {
    const stand = open();

    stand.answers.sheet.push(stand.undo, refuse('sheet'));
    stand.name();
    await stand.persistence.save();
    expect(stand.log).toEqual(['sheet as usual', 'sheet as usual']);
    stand.replace();

    expect(stand.persistence.hasUnsavedChanges()).toBe(false);
    expect((await repeatAfterRefusal(stand, 'sheet'))[0]).toBe('sheet only missing');
  });

  it('its contracts: those of the new one go as unedited', async () => {
    const stand = open();

    stand.answers.contracts.push(stand.undo, refuse('contracts'));
    stand.title();
    await stand.persistence.save();
    expect(stand.log).toEqual(['contracts as usual', 'contracts as usual']);
    stand.replace();

    expect(stand.persistence.hasUnsavedChanges()).toBe(false);
    expect(await repeatAfterRefusal(stand, 'contracts')).toEqual(['contracts unedited']);
  });
});

it('the contracts of the former diagram were refused: those of the new one go beside its sheet', async () => {
  const stand = open();

  stand.answers.contracts.push(refuse('contracts'));
  stand.title();
  await stand.persistence.save();
  stand.undo();
  expect(stand.persistence.hasUnsavedChanges()).toBe(true);
  stand.replace();

  expect(stand.persistence.hasUnsavedChanges()).toBe(false);
  expect(await repeatAfterRefusal(stand, 'sheet')).toEqual([
    'sheet only missing',
    'contracts unedited',
  ]);
});

function diskFails(): void {
  throw new Error('disk');
}

describe('the former diagram was nowhere but in the window', () => {
  it.each([
    ['its sheet', { part: 'sheet', only: 'schema' }],
    ['its contracts', { part: 'contracts', only: 'contracts' }],
  ] as const)('%s: the lag of the new one is not named so', async (_, { part, only }) => {
    const stand = open();
    const edit = part === 'sheet' ? stand.name : stand.title;

    stand.answers[part].push(refuse(part));
    edit();
    await stand.persistence.save();
    stand.undo();
    expect(stand.persistence.windowOnlyPart).toBe(only);
    stand.replace();

    stand.answers[part].push(stand.undo, diskFails);
    edit();
    await stand.persistence.save();

    expect({
      isUnsaved: stand.persistence.hasUnsavedChanges(),
      status: stand.persistence.status,
      windowOnlyPart: stand.persistence.windowOnlyPart,
    }).toEqual({ isUnsaved: true, status: 'error', windowOnlyPart: null });
  });
});

describe('the diagram is replaced while the write that will be refused runs', () => {
  it.each([
    ['the contracts, for their place', { part: 'contracts', at: 'contracts' }],
    ['the contracts, for the sheet', { part: 'contracts', at: 'sheet' }],
    ['the sheet', { part: 'sheet', at: 'sheet' }],
  ] as const)('%s: the refusal is not of the new one', async (_, { part, at }) => {
    const stand = open();

    stand.answers[part].push(() => {
      stand.replace();
      refuse(at)?.();
    });

    (part === 'sheet' ? stand.name : stand.title)();
    await stand.persistence.save();

    expect(stand.persistence.hasUnsavedChanges()).toBe(false);
    expect(stand.persistence.status).toBe('saved');
  });
});
