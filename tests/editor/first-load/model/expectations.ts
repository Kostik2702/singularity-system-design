// The start of a run, its settling and what is expected at the end.
import { expect } from 'vitest';
import { CONTRACTS_PATH_X, calm } from '@tests/editor/first-load/support';
import { letGo } from './reads';
import { met, pointer, type Model, pick, say, now } from './screen-model';

export function startSession(model: Model) {
  if (!model.settings.autosave) {
    met.autosaveOff += 1;
  }

  model.session.start();

  if (model.isStrict) {
    met.strictMode += 1;
    model.session.dispose();
    model.session.start();
  }
}

export function endFirstRead(model: Model, isDue: boolean) {
  const at = model.parked.findIndex((kept) => kept.what === 'first read');
  const isUnderQuestion = now(model).leaveQuestion !== null && model.random() < 0.5;

  if (at >= 0 && (isDue || isUnderQuestion)) {
    letGo(model, at, model.random() < 0.75);
  }
}

export function releaseSome(model: Model) {
  const others = model.parked
    .map((kept, i) => [kept.what, i] as const)
    .filter(([what]) => what !== 'first read');

  if (others.length > 0 && model.random() < 0.5) {
    letGo(model, others[pick(model, others.length)]![1], model.random() < 0.85);
  }
}

/** Nothing is kept or refused any more: everything begun is brought to its end. */
export async function settle(model: Model) {
  if (model.isPressed) {
    pointer('pointerup');
  }

  for (let i = 0; i < 30; i += 1) {
    while (model.parked.length > 0) {
      letGo(model, pick(model, model.parked.length), model.random() < 0.85);
    }

    if (now(model).leaveQuestion !== null) {
      model.session.answerLeave('cancel');
    }

    await calm(8);

    if (model.parked.length === 0 && model.pending.size === 0 && !now(model).isBusy) {
      break;
    }
  }

  await calm(20);
}

export function expectAllEnded(model: Model) {
  const { pending, parked, problems } = model;
  const { isBusy, isLoading } = now(model);

  expect(problems[0], problems[0]).toBeUndefined();
  expect(
    { pending: pending.size, isBusy, isLoading, parked: parked.length },
    say(model, 'something never ended'),
  ).toEqual({ pending: 0, isBusy: false, isLoading: false, parked: 0 });
}

export function expectDeletedGone(model: Model) {
  // A deletion that was carried out stays carried out
  const listedDeleted = now(model).project.manifest.schemas.filter((listedEntry) =>
    model.removed.has(listedEntry.id),
  );

  expect(listedDeleted, say(model, 'a deleted schema is still in the list')).toEqual([]);
}

export function expectFirstSchemaRead(model: Model) {
  // X that was read opens when nothing else ever did and it is still in the list
  const isNeverOpened = !model.hasEverOpened && model.leftCount === 0;

  if (isNeverOpened && !model.removed.has(CONTRACTS_PATH_X.id)) {
    expect(model.xRead.isFailed, say(model, 'X was read and nothing is open')).toBe(true);
  }

  // X is read by itself once; more only for an opening of it asked by the user, well or not
  const reads = model.disk.readsOf('/x.json');

  if (reads > model.starts) {
    met.readAgain += 1;
  }

  expect(reads, say(model, 'the reads of X')).toBe(
    model.starts + model.xByUser + model.xFailedForUser,
  );
}

/** Every edit is in the window, or on the disk, or was given up. */
export async function expectEditsKept(model: Model) {
  const current = now(model).session;

  if (model.leftCount > 0) {
    model.session.dispose();
  }

  await calm(20);

  for (const { name, of } of model.edits) {
    if (model.removed.has(of.schemaId)) {
      continue;
    }

    if (of === current) {
      const isShown = of.store.getState().schema.nodes.some((node) => node.name === name);

      expect(isShown, say(model, `the edit ${name} is gone from the open ${of.schemaId}`)).toBe(
        true,
      );

      if (model.leftCount === 0) {
        continue;
      }
    }

    const entry = now(model).project.manifest.schemas.find(
      (listedEntry) => listedEntry.id === of.schemaId,
    );
    const savedNodes = entry === undefined ? [] : await model.files.nodes(entry.file);
    const isKept = savedNodes.includes(name) || model.discarded.has(of);

    expect(isKept, say(model, `the edit ${name} of ${of.schemaId} is gone`)).toBe(true);
  }
}
