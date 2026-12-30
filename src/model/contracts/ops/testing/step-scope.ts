import { applyPatches, produceWithPatches, type Patch } from 'immer';
import { expect } from 'vitest';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type { SchemaGraph } from '@/common/types/model/contracts/selection';
import { toOrderedFileText } from '@/model/fixtures-contracts';
import { queueGroupOf } from '@/model/contracts/queue';
import type { Case } from './random-documents';
import type { Step } from './random-steps';

interface Change {
  before: ContractsFile;
  after: ContractsFile;
  inverse: Patch[];
  patches: Patch[];
}

export function applyStep(before: ContractsFile, run: Step['run']): Change {
  const [after, patches, inverse] = produceWithPatches(before, run);

  return { before, after, patches, inverse };
}

/** The key of an edge that goes with its last contract comes back at the end, so that case is compared in file order */
export function expectUndoExact({ before, after, inverse, patches }: Change) {
  const back = applyPatches(after, inverse);

  expect(toOrderedFileText(back)).toBe(toOrderedFileText(before));

  if (Object.keys(after.edges).length >= Object.keys(before.edges).length) {
    expect(JSON.stringify(back)).toBe(JSON.stringify(before));
  }

  expect(JSON.stringify(applyPatches(before, patches))).toBe(JSON.stringify(after));
}

/** `edge/contract` of the target and of the copies of its group, as they were before the edit. */
function membersOfTarget(graph: SchemaGraph, before: ContractsFile, { target }: Step) {
  if (target === undefined) {
    return new Set<string>();
  }

  const group = queueGroupOf(graph, before, {
    edgeId: target.edgeId,
    contractId: target.contractId,
  });

  return new Set([
    `${target.edgeId}/${target.contractId}`,
    ...(group?.copies ?? []).map((copy) => `${copy.edgeId}/${copy.contractId}`),
  ]);
}

function expectPatchesInside(patches: Patch[], allowed: Set<string>, step: Step) {
  for (const patch of patches) {
    expect(patch.path[0], `${step.name}: ${JSON.stringify(patch.path)}`).toBe('edges');
    expect(
      allowed.has(patch.path[1] as string),
      `${step.name}: ${JSON.stringify(patch.path)}`,
    ).toBe(true);
  }
}

function expectRestUntouched({ before, after }: Change, allowed: Set<string>) {
  const { edges: beforeEdges, ...beforeRest } = before;
  const { edges: afterEdges, ...afterRest } = after;

  expect(afterRest).toEqual(beforeRest);

  for (const id of new Set([...Object.keys(beforeEdges), ...Object.keys(afterEdges)])) {
    if (!allowed.has(id)) {
      expect(afterEdges[id]).toBe(beforeEdges[id]);
    }
  }
}

/** Compares the contracts outside `members` on the allowed edges; returns how many checks it made. */
function expectOthersKept(
  { before, after }: Change,
  allowed: Set<string>,
  members: Set<string>,
): number {
  let compared = 0;

  for (const id of allowed) {
    const was = (before.edges[id] ?? []) as { id?: string }[];
    const now = (after.edges[id] ?? []) as unknown[];

    expect(now).toHaveLength(was.length);
    compared += 1;

    was.forEach((raw, i) => {
      compared += 1;

      if (!members.has(`${id}/${raw.id}`)) {
        expect(now[i]).toEqual(raw);
      }
    });
  }

  return compared;
}

/**
 * What an operation may touch: the edges it names, and for an edit of a queue message the edges of the group found
 * BEFORE the edit. Returns the number of per-contract checks of the target's edges: a length per edge, an exemption or
 * a comparison per contract (0 when the step has no target or the loop did not run).
 */
export function expectInScope(testCase: Case, change: Change, step: Step): number {
  const members = membersOfTarget(testCase.graph, change.before, step);
  const allowed = new Set([
    ...step.edgeIds,
    ...[...members].map((member) => member.split('/')[0]!),
  ]);

  expectPatchesInside(change.patches, allowed, step);
  expectRestUntouched(change, allowed);

  if (step.target === undefined) {
    return 0;
  }

  return expectOthersKept(change, allowed, members);
}
