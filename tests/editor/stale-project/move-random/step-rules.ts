// What is prepared before a step and judged after it and at the end of the run.
import { vi } from 'vitest';
import { contractsFileOf } from '@/storage/projects';
import { SCHEMA_X, SCHEMA_Z } from '@tests/storage/stale-project/support';
import { docOf } from '@tests/editor/stale-project/move';
import { note } from './counts';
import { last, json, flat } from './documents';
import type { Step } from './draw';
import { judgeLeft, judgeSaved } from './end-rules';
import { noteLag } from './lag-rules';
import { act, erase } from './other-program';
import { isSheetNewer, isSheetOwn, noteOutlived, noteRefusals, noteReturned } from './sheet-rules';
import type { Sheet, Doc, Turn, Run } from './shapes';
import { judgeSheetCopies } from './copy-rules';
import { follow, hand, rest, sheetInWindow, isUnedited, wait, windowFile } from './watch';
import { judgeEvents } from './write-rules';

export async function prepare(run: Run, step: Step, i: number): Promise<Turn> {
  const { meddler, stage } = run;
  const label = `step ${i} (${step.kind})`;

  meddler.arm([], []);
  follow(run);
  run.starts.push(meddler.now());

  if (step.between !== undefined) {
    await meddler.outside(() => act(run, step.between!));
  }

  const from = meddler.events.length;
  const doc = docOf(stage);
  // Nothing of the contracts is unsaved, and this action does not edit them
  const hands = step.hands ?? [];
  const isSettledBefore = stage.open().persistence.hasSettledContracts();
  const isEditingContracts = ['field', 'reverse', 'undo', 'redo'].includes(step.kind);
  const isSettled =
    isSettledBefore &&
    !isEditingContracts &&
    hands.every(({ act: what }) => what === 'sheet' || what === 'save');

  run.isGivenUp = false;
  run.isLacking = false;
  const isClosingSaved = step.kind === 'close' && step.answer === 'save';

  run.isSaving = step.kind === 'save' || isClosingSaved;

  if (!stage.editor().hasUnsavedSchema) {
    run.asked.add(sheetInWindow(run));
  }

  const session = stage.open();
  const isPressed = run.bare !== null && isUnedited(run);

  run.landings.next = step.landing ?? null;
  meddler.arm(
    [
      ...step.mid.map(({ callNumber: at, act: what }) => [at, () => act(run, what)] as const),
      ...hands.map(({ callNumber: at, act: what }) => [at, async () => hand(run, what)] as const),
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
}

export async function judgeRemoved(run: Run, turn: Turn): Promise<string | null> {
  const { label, from } = turn;
  const { meddler, room } = run;
  const isOutside = meddler.events.slice(from).some((event) => event.who === 'outside');

  const fileBefore = isOutside ? undefined : await room.fileOf(SCHEMA_X.id);

  if (fileBefore !== undefined) {
    return `${label}: X is in the project`;
  }

  await vi.advanceTimersByTimeAsync(2500);

  const fileAfter = isOutside ? undefined : await room.fileOf(SCHEMA_X.id);

  if (fileAfter !== undefined) {
    return `${label}: X came back`;
  }

  note(run, 'X removed here');

  return judgeEvents(run, turn);
}

function markByEvents(run: Run, file: string, { from, step }: Turn) {
  for (const event of run.meddler.events.slice(from)) {
    if (event.path !== file) {
      continue;
    }

    if (event.who === 'outside') {
      run.isSheetTheirs = true;
    } else if (event.op === 'writeText' && !event.hasFailed && step.kind !== 'rename X') {
      run.isSheetTheirs = false;
    }
  }
}

function markReplaced(run: Run, file: string, { from, step }: Turn) {
  const before = run.meddler.events.slice(0, from).filter((event) => event.path === file);

  if (step.between === undefined || last(before)?.who !== 'outside') {
    return;
  }

  const isOver = run.meddler.events.slice(from).some((event) => {
    const isWrite = event.who === 'window' && event.op === 'writeText' && !event.hasFailed;

    return isWrite && event.path === file;
  });

  if (!isOver || step.kind === 'rename X') {
    run.isSheetTheirs = true;
  }
}

async function judgeStatus(run: Run, { label }: Turn): Promise<string | null> {
  const { stage } = run;

  note(run, stage.status());
  const { hasUnsavedContracts: isContractsDirty } = stage.editor();

  const isUneditedDoc = docOf(stage) !== null && !isContractsDirty;

  if (isUneditedDoc && !stage.open().persistence.hasSettledContracts()) {
    note(run, 'unedited contracts wait');
  }

  if (stage.status() === 'saving') {
    return `${label}: still saving`;
  }

  if (stage.status() !== 'saved') {
    noteLag(run);

    return null;
  }

  const why = await judgeSaved(run, docOf(stage));

  run.bare = null;

  return why === null ? null : `${label}: ${why}`;
}

export async function judgeAfter(run: Run, turn: Turn): Promise<string | null> {
  const { step, label, from } = turn;

  if (!turn.isEnded) {
    await rest(run);
  }

  if (step.kind === 'rename X') {
    for (const event of run.meddler.events.slice(from)) {
      run.renames.add(event);
    }
  }

  const file = run.room.path(windowFile(run));

  markByEvents(run, file, turn);
  markReplaced(run, file, turn);
  noteRefusals(run, turn);
  noteOutlived(run, turn);
  noteReturned(run, turn);
  run.landings.next = null;
  const wrong = (await judgeEvents(run, turn)) ?? (await judgeSheetCopies(run, turn));

  if (wrong !== null) {
    return `${label}: ${wrong}`;
  }

  if (!turn.isEnded) {
    return judgeStatus(run, turn);
  }

  turn.isOver = true;

  if (step.answer !== 'discard' || step.kind === 'create') {
    return null;
  }

  const half = await judgeLeft(run);

  return half === null ? null : `${label}: ${half}`;
}

async function clearTheWay(run: Run) {
  const { meddler, room } = run;
  // The entry of X over the file of Y: Y came right before the write of project.json
  const entry = (await room.entries()).find((listedEntry) => listedEntry.id === SCHEMA_X.id);
  const sheetFile = entry?.file ?? windowFile(run);
  const there = await room.get(sheetFile).catch(() => null);

  // With no entry the file of another schema is gone round, a newer sheet of X is not
  const isInTheWay = entry === undefined ? isSheetNewer(there) : !isSheetOwn(there);

  if (isInTheWay) {
    await meddler.outside(() => erase(run, sheetFile));
  }

  const windowContractsPath = contractsFileOf(windowFile(run));

  const isThere = await room.has(windowContractsPath);

  if (isThere) {
    const there = await room.get(windowContractsPath);
    const doc = json<Doc & { formatVersion: number }>(there);

    if (doc?.schemaId === SCHEMA_Z.id || doc?.formatVersion === 99) {
      await meddler.outside(() => room.remove(windowContractsPath));
    }
  }
}

async function judgeEnd(run: Run): Promise<string | null> {
  const { room, stage } = run;

  run.isSheetTheirs = false;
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

  note(run, 'to the end');

  return null;
}

// Nobody is in the way any more: one save, and everything is there
export async function finish(run: Run): Promise<string | null> {
  const { meddler, stage } = run;

  meddler.arm([], []);
  await clearTheWay(run);
  stage.retitle('last');
  stage.move(7777);
  const isEnded = await wait(stage.save());

  if (!isEnded) {
    return 'the end: the save does not end';
  }

  if (stage.status() !== 'saved') {
    return `the end: ${stage.status()}, ${stage.error()?.code}`;
  }

  return judgeEnd(run);
}
