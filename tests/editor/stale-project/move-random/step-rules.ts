// @vitest-environment node
// What is prepared before a step and judged after it and at the end of the run.
import { vi } from 'vitest';
import { contractsFileOf } from '@/storage/projects';
import { SCHEMA_X, SCHEMA_Z } from '@tests/storage/stale-project/support';
import { docOf } from '@tests/editor/stale-project/move';
import { last, json, flat } from './documents';
import type { Step } from './draw';
import type { Sheet, Doc, Turn } from './shapes';
import type { ActionsPart } from './actions';

export function createStepRules(scope: ActionsPart) {
  const {
    act,
    asked,
    bare,
    erase,
    follow,
    givenUp,
    hand,
    inWindow,
    judgeEvents,
    judgeLeft,
    judgeSaved,
    lacking,
    meddler,
    note,
    renames,
    rest,
    room,
    saving,
    stage,
    starts,
    theirSheet,
    unedited,
    wait,
    windowFile,
  } = scope;

  const prepare = async (step: Step, i: number): Promise<Turn> => {
    const label = `step ${i} (${step.kind})`;

    meddler.now.arm([], []);
    follow();
    starts.push(meddler.now.now());

    if (step.between !== undefined) {
      await meddler.now.outside(() => act(step.between!));
    }

    const from = meddler.now.events.length;
    const doc = docOf(stage);
    // Nothing of the contracts is unsaved, and this action does not edit them
    const hands = step.hands ?? [];
    const isSettledBefore = stage.open().persistence.hasSettledContracts();
    const isEditingContracts = ['field', 'reverse', 'undo', 'redo'].includes(step.kind);
    const isSettled =
      isSettledBefore &&
      !isEditingContracts &&
      hands.every(({ act: what }) => what === 'sheet' || what === 'save');

    givenUp.isSet = false;
    lacking.isSet = false;
    const isClosingSaved = step.kind === 'close' && step.answer === 'save';

    saving.isSet = step.kind === 'save' || isClosingSaved;

    if (!stage.editor().hasUnsavedSchema) {
      asked.add(inWindow());
    }

    const session = stage.open();
    const isPressed = bare.now !== null && unedited();

    meddler.now.arm(
      [
        ...step.mid.map(({ callNumber: at, act: what }) => [at, () => act(what)] as const),
        ...hands.map(({ callNumber: at, act: what }) => [at, async () => hand(what)] as const),
      ] as never,
      step.failures,
    );

    return {
      step,
      i,
      label,
      from,
      doc,
      isSettled,
      session,
      isPressed,
      isEnded: false,
      isGone: false,
    };
  };

  const judgeRemoved = async ({ label, from, isSettled, step }: Turn): Promise<string | null> => {
    const isOutside = meddler.now.events.slice(from).some((event) => event.who === 'outside');

    const fileBefore = isOutside ? undefined : await room.fileOf(SCHEMA_X.id);

    if (fileBefore !== undefined) {
      return `${label}: X is in the project`;
    }

    await vi.advanceTimersByTimeAsync(2500);

    const fileAfter = isOutside ? undefined : await room.fileOf(SCHEMA_X.id);

    if (fileAfter !== undefined) {
      return `${label}: X came back`;
    }

    note('X removed here');

    return judgeEvents(from, isSettled, step.kind);
  };

  const markByEvents = (file: string, { from, step }: Turn) => {
    for (const event of meddler.now.events.slice(from)) {
      if (event.path !== file) {
        continue;
      }

      if (event.who === 'outside') {
        theirSheet.isSet = true;
      } else if (event.op === 'writeText' && !event.hasFailed && step.kind !== 'rename X') {
        theirSheet.isSet = false;
      }
    }
  };

  const markReplaced = (file: string, { from, step }: Turn) => {
    const before = meddler.now.events.slice(0, from).filter((event) => event.path === file);

    if (step.between === undefined || last(before)?.who !== 'outside') {
      return;
    }

    const isOver = meddler.now.events.slice(from).some((event) => {
      const isWrite = event.who === 'window' && event.op === 'writeText' && !event.hasFailed;

      return isWrite && event.path === file;
    });

    if (!isOver || step.kind === 'rename X') {
      theirSheet.isSet = true;
    }
  };

  const judgeStatus = async ({ label }: Turn): Promise<string | null> => {
    note(stage.status());
    const { hasUnsavedContracts: isContractsDirty } = stage.editor();

    const isUneditedDoc = docOf(stage) !== null && !isContractsDirty;

    if (isUneditedDoc && !stage.open().persistence.hasSettledContracts()) {
      note('unedited contracts wait');
    }

    if (stage.status() === 'saving') {
      return `${label}: still saving`;
    }

    if (stage.status() !== 'saved') {
      return null;
    }

    const why = await judgeSaved(docOf(stage));

    bare.now = null;

    return why === null ? null : `${label}: ${why}`;
  };

  const judgeAfter = async (turn: Turn): Promise<string | null> => {
    const { step, label, from, isSettled } = turn;

    if (!turn.isEnded) {
      await rest();
    }

    if (step.kind === 'rename X') {
      for (const event of meddler.now.events.slice(from)) {
        renames.add(event);
      }
    }

    const file = room.path(windowFile());

    markByEvents(file, turn);
    markReplaced(file, turn);
    const wrong = await judgeEvents(from, isSettled, step.kind);

    if (wrong !== null) {
      return `${label}: ${wrong}`;
    }

    if (!turn.isEnded) {
      return judgeStatus(turn);
    }

    turn.isOver = true;

    if (step.answer !== 'discard' || step.kind === 'create') {
      return null;
    }

    const half = await judgeLeft();

    return half === null ? null : `${label}: ${half}`;
  };

  const clearTheWay = async () => {
    // The entry of X over the file of Y: Y came right before the write of project.json
    const sheetFile = (await room.entries()).find(
      (listedEntry) => listedEntry.id === SCHEMA_X.id,
    )?.file;

    if (sheetFile !== undefined) {
      const there = json<Sheet>(await room.get(sheetFile).catch(() => null));

      if (there?.id !== SCHEMA_X.id) {
        await meddler.now.outside(() => erase(sheetFile));
      }
    }

    const windowContractsPath = contractsFileOf(windowFile());

    const isThere = await room.has(windowContractsPath);

    if (isThere) {
      const there = await room.get(windowContractsPath);
      const doc = json<Doc & { formatVersion: number }>(there);

      if (doc?.schemaId === SCHEMA_Z.id || doc?.formatVersion === 99) {
        await meddler.now.outside(() => room.remove(windowContractsPath));
      }
    }
  };

  const judgeEnd = async (): Promise<string | null> => {
    theirSheet.isSet = false;
    const entry = (await room.entries()).find((listedEntry) => listedEntry.id === SCHEMA_X.id);

    if (entry === undefined) {
      return 'the end: X is not in the project';
    }

    const sheet = json<Sheet>(await room.get(entry.file).catch(() => null));

    if (sheet?.id !== SCHEMA_X.id || sheet.layout.nodes.n_1.x !== 7777) {
      return 'the end: no sheet';
    }

    if (sheet.edges[0]!.from.node !== stage.editor().schema.edges[0]!.from.node) {
      return 'the end: the edge';
    }

    const doc = json(await room.get(contractsFileOf(entry.file)).catch(() => null));

    if (flat(doc) !== flat(docOf(stage))) {
      return 'the end: no contracts';
    }

    note('to the end');

    return null;
  };

  // Nobody is in the way any more: one save, and everything is there
  const finish = async (): Promise<string | null> => {
    meddler.now.arm([], []);
    await clearTheWay();
    stage.retitle('last');
    stage.move(7777);
    const isEnded = await wait(stage.save());

    if (!isEnded) {
      return 'the end: the save does not end';
    }

    if (stage.status() !== 'saved') {
      return `the end: ${stage.status()}, ${stage.error()?.code}`;
    }

    return judgeEnd();
  };

  return { ...scope, prepare, judgeRemoved, judgeAfter, finish };
}

export type StepRulesPart = ReturnType<typeof createStepRules>;
