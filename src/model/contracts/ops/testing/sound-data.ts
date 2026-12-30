import { produceWithPatches } from 'immer';
import { expect } from 'vitest';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type { SchemaGraph } from '@/common/types/model/contracts/selection';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import { seededRandom } from '@/model/fixtures-random';
import { syncContractCounts } from '@/model/contracts/counts';
import {
  isNamed,
  queueGroupOf,
  queueMembers,
  queueMessages,
  hasSameContent,
} from '@/model/contracts/queue';
import { type Case, generate } from './random-documents';
import { type Step, createStep, KINDS } from './random-steps';
import { pick } from './random';
import { applyStep, expectUndoExact, expectInScope } from './step-scope';

/** The data of a message without ids of the parts and without own keys, written here and not taken from the model. */
function dataOf(value: unknown, { isInArray = false } = {}): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => dataOf(item, { isInArray: true }));
  }

  if (typeof value !== 'object' || value === null) {
    return value;
  }

  return Object.fromEntries(
    Object.entries(value)
      .filter(([key, item]) => item !== undefined && !(isInArray && key === 'id'))
      .sort(([leftKey], [rightKey]) => (leftKey < rightKey ? -1 : 1))
      .map(([key, item]) => [key, dataOf(item)]),
  );
}

const OWN = new Set(['id', 'form', 'direction', 'responsibility', 'channel', 'name']);

function sharedData(raw: Record<string, unknown>) {
  return JSON.stringify(
    dataOf(Object.fromEntries(Object.entries(raw).filter(([key]) => !OWN.has(key)))),
  );
}

/** Part ids of the copies of a group that differ from each other: the generator must produce such groups. */
function groupsWithOtherIds(graph: SchemaGraph, doc: ContractsFile): number {
  let count = 0;

  for (const id of queueIds(graph)) {
    const members = queueMembers(graph, doc, id);

    for (const group of queueMessages(graph, doc, id)) {
      const texts = new Set(
        group.copies.map((copy) =>
          JSON.stringify(
            members.find(
              (member) =>
                member.copy.edgeId === copy.edgeId && member.copy.contractId === copy.contractId,
            )!.raw['payload'] ?? null,
          ),
        ),
      );

      if (texts.size > 1) {
        count += 1;
      }
    }
  }

  return count;
}

function queueIds(graph: SchemaGraph) {
  return graph.nodes.filter((node) => node.type === 'queue').map((node) => node.id);
}

/** Every copy is in exactly one group; the copies of a group have one key and equal shared content. */
function expectGroupsSound(graph: SchemaGraph, doc: ContractsFile) {
  for (const id of queueIds(graph)) {
    const members = queueMembers(graph, doc, id);
    const groups = queueMessages(graph, doc, id);
    const seen = groups.flatMap((group) =>
      group.copies.map((copy) => `${copy.edgeId}/${copy.contractId}`),
    );

    expect(seen.length).toBe(new Set(seen).size);
    expect([...seen].sort()).toEqual(
      members.map((member) => `${member.copy.edgeId}/${member.copy.contractId}`).sort(),
    );

    for (const group of groups) {
      const ms = group.copies.map((copy) =>
        members.find(
          (member) =>
            member.copy.edgeId === copy.edgeId && member.copy.contractId === copy.contractId,
        )!,
      );

      for (const member of ms) {
        expect([member.channel, member.name]).toEqual([group.key.channel, group.key.name]);
        expect(hasSameContent(member.raw, ms[0]!.raw)).toBe(true);
        // Equal data without part ids, checked by a comparison that is not the model's
        expect(sharedData(member.raw)).toBe(sharedData(ms[0]!.raw));
      }

      // A message without a name is in no group with others
      if (!isNamed(group.key.name)) {
        expect(group.copies).toHaveLength(1);
      }
    }
  }
}

interface Tally {
  done: number;
  reachedGroups: number;
  unnamed: number;
  groupEdits: number;
  scopeDeep: number;
  otherIds: number;
}

function allGroups(graph: SchemaGraph, doc: ContractsFile) {
  return queueIds(graph).flatMap((id) => queueMessages(graph, doc, id));
}

/** Every edge the step names had its length compared and every contract of it passed the per-contract check. */
function expectNamedEdgesCompared(step: Step, doc: ContractsFile, compared: number) {
  if (step.target === undefined) {
    return;
  }

  // The edges of the group come on top
  let least = 0;

  for (const id of new Set([...step.edgeIds, step.target.edgeId])) {
    least += 1 + (doc.edges[id]?.length ?? 0);
  }

  expect(compared, `${step.name}: per-contract checks`).toBeGreaterThanOrEqual(least);
}

/**
 * Copies that were one message are still one message after an edit of shared content, a name or a block; unless the
 * name became blank: a message without a name is in no group, each copy stands alone.
 */
function expectGroupsKept(
  graph: SchemaGraph,
  groupsBefore: ReturnType<typeof allGroups>,
  next: ContractsFile,
) {
  const where = new Map<string, number>();

  allGroups(graph, next).forEach((group, i) =>
    group.copies.forEach((copy) => where.set(`${copy.edgeId}/${copy.contractId}`, i)),
  );

  for (const before of groupsBefore) {
    const homes = new Set(
      before.copies.map((copy) => where.get(`${copy.edgeId}/${copy.contractId}`)),
    );
    const hasName = isNamed(
      queueMembers(graph, next, before.key.queueId).find(
        (member) => member.copy.contractId === before.copies[0]!.contractId,
      )!.name,
    );

    expect(homes.size).toBe(hasName ? 1 : before.copies.length);
  }
}

/** After any operation the reconciliation makes the index of the schema equal to the document. */
function expectIndexSynced(schema: SchemaFile, next: ContractsFile, edgeIds: string[]) {
  const synced = produceWithPatches(schema, (draft) => syncContractCounts(draft, next))[0];

  for (const schemaEdge of synced.edges) {
    const count = (next.edges[schemaEdge.id] ?? []).length;

    expect(schemaEdge.contractCount ?? 0).toBe(count);
  }

  const scoped = produceWithPatches(schema, (draft) => syncContractCounts(draft, next, edgeIds))[0];

  for (const id of edgeIds) {
    expect(scoped.edges.find((schemaEdge) => schemaEdge.id === id)!.contractCount ?? 0).toBe(
      (next.edges[id] ?? []).length,
    );
  }
}

function isEditOfGroup(graph: SchemaGraph, doc: ContractsFile, { target }: Step): boolean {
  if (target === undefined) {
    return false;
  }

  const group = queueGroupOf(graph, doc, { edgeId: target.edgeId, contractId: target.contractId });

  return (group?.copies.length ?? 0) > 1;
}

/** Applies one step of a sequence, checks everything that has to hold after it and returns the new document. */
function expectSoundStep(
  testCase: Case,
  { doc, step }: { doc: ContractsFile; step: Step },
  tally: Tally,
): ContractsFile {
  const graph = testCase.graph;
  const schema: SchemaFile = {
    formatVersion: 1,
    id: 'sch_p',
    kind: 'architecture',
    name: 'p',
    ...graph,
    layout: { nodes: {}, edges: {} },
  };
  const groupsBefore = allGroups(graph, doc);
  const change = applyStep(doc, step.run);
  const next = change.after;

  expectUndoExact(change);
  // Counted at the call: the step has a target AND the loop of per-contract comparisons made at least one
  const compared = expectInScope(testCase, change, step);

  expectNamedEdgesCompared(step, doc, compared);
  expectGroupsSound(graph, next);

  if (step.name === 'setContractValue' || step.name.endsWith('Part')) {
    expectGroupsKept(graph, groupsBefore, next);
  }

  expectIndexSynced(schema, next, step.edgeIds);
  tally.scopeDeep += step.target !== undefined && compared >= 1 ? 1 : 0;
  tally.otherIds += groupsWithOtherIds(graph, doc);
  tally.reachedGroups += groupsBefore.filter((group) => group.copies.length > 1).length;
  tally.unnamed += groupsBefore.filter((group) => !isNamed(group.key.name)).length;
  tally.groupEdits += isEditOfGroup(graph, doc, step) ? 1 : 0;
  tally.done += 1;

  return next;
}

export function expectSoundSequence(seed: number): Tally {
  const testCase = generate(seed);
  const random = seededRandom(seed * 31);
  const tally = { done: 0, reachedGroups: 0, unnamed: 0, groupEdits: 0, scopeDeep: 0, otherIds: 0 };
  let doc = testCase.doc;
  let guard = 0;

  while (tally.done < 500 && guard++ < 5000) {
    const step = createStep({ kind: pick(random, KINDS), testCase, doc, random });

    if (step !== null) {
      doc = expectSoundStep(testCase, { doc, step }, tally);
    }
  }

  return tally;
}
