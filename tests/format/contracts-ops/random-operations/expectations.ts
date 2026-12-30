// What must hold after every step of the property run.
import { produce, type Patch } from 'immer';
import { expect } from 'vitest';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import { queueEndOf, queueMessages, QUEUE_OWN_KEYS, syncContractCounts } from '@/model/contracts';
import type { RawRecord } from '@/common/types/shared/raw-record';
import type { ContractAddress } from '@/common/types/editor/contract-commands';
import { getList, byId } from '@tests/format/contracts-ops/op-runs';
import {
  payGraph,
  QUEUES,
  type Stats,
  type World,
  type Target,
  type Step,
  type Group,
  type Result,
} from './builders';

function isCopyOf(copy: ContractAddress, { edgeId, contractId }: ContractAddress): boolean {
  return copy.edgeId === edgeId && copy.contractId === contractId;
}

export function groupHolding(doc: ContractsFile, target: ContractAddress): Group | undefined {
  const groups = QUEUES.flatMap((queue) => queueMessages(payGraph, doc, queue));

  return groups.find((group) => group.copies.some((copy) => isCopyOf(copy, target)));
}

function copySet(group: { copies: readonly ContractAddress[] }): string[] {
  return group.copies.map((copy) => `${copy.edgeId}/${copy.contractId}`);
}

function isSharedEdit({ kind }: Step): boolean {
  return kind === 'set' || kind.endsWith('Part');
}

/** The edges and the contracts a step may change: the target, plus its group for a shared edit. */
function scopeOf(step: Step, before: Group | undefined) {
  const { edgeId, contractId } = step.target;
  const edges = new Set<string>([String(step.args['edgeId'])]);
  const copies = new Set<string>([`${edgeId}/${contractId}`]);

  if (before && isSharedEdit(step)) {
    for (const copy of before.copies) {
      edges.add(copy.edgeId);
      copies.add(`${copy.edgeId}/${copy.contractId}`);
    }
  }

  return { edges, copies };
}

function expectPatchesWithin(result: Result, allowed: Set<string>, kind: string): void {
  for (const point of result.patches.concat(result.inverse)) {
    expect(point.path[0]).toBe('edges');
    expect(
      allowed.has(String(point.path[1])),
      `patch ${JSON.stringify(point.path)} of ${kind} outside ${[...allowed]}`,
    ).toBe(true);
  }
}

function expectOtherEdgesKept(doc: ContractsFile, next: ContractsFile, allowed: Set<string>): void {
  for (const id of new Set([...Object.keys(doc.edges), ...Object.keys(next.edges)])) {
    if (!allowed.has(id)) {
      expect(JSON.stringify(next.edges[id])).toBe(JSON.stringify(doc.edges[id]));
    }
  }
}

function expectOtherContractsKept(
  world: World,
  next: ContractsFile,
  scope: ReturnType<typeof scopeOf>,
): void {
  const contracts = [...scope.edges].flatMap((edgeId) =>
    (getList(world.doc, edgeId) ?? []).map((contract) => ({ edgeId, contract })),
  );

  for (const { edgeId, contract } of contracts) {
    const key = `${edgeId}/${String(contract['id'])}`;

    if (!scope.copies.has(key)) {
      expect(byId(next, edgeId, String(contract['id'])), `untouched ${key}`).toEqual(contract);
    }
  }
}

// Patches only inside the step's scope; nothing outside the target and its group moves
interface Played {
  step: Step;
  result: Result;
  before: Group | undefined;
}

export function expectInScope(world: World, { step, result, before }: Played): void {
  const scope = scopeOf(step, before);

  expectPatchesWithin(result, scope.edges, step.kind);
  expectOtherEdgesKept(world.doc, result.next, scope.edges);

  if (isSharedEdit(step)) {
    expectOtherContractsKept(world, result.next, scope);
    world.stats.scopeChecked++;
  }
}

/** A message without the keys a copy keeps to itself, name and channel included in what is left. */
function sharedContent(doc: ContractsFile, { edgeId, contractId }: ContractAddress): string {
  const raw = { ...getList(doc, edgeId).find((contract) => contract['id'] === contractId)! };
  const ownKeys = QUEUE_OWN_KEYS.filter((key) => key !== 'name' && key !== 'channel');

  for (const key of ownKeys) {
    delete raw[key];
  }

  return JSON.stringify(
    Object.keys(raw)
      .sort()
      .map((key) => [key, raw[key]]),
  );
}

function isThroughQueue(edge: (typeof payGraph.edges)[number], queue: string): boolean {
  const queueEnd = queueEndOf(payGraph, edge as never);

  if (queueEnd === null) {
    return false;
  }

  return (queueEnd === 'from' ? edge.from.node : edge.to.node) === queue;
}

function messageCount(doc: ContractsFile, queue: string): number {
  const contracts = payGraph.edges
    .filter((edge) => isThroughQueue(edge, queue))
    .flatMap((edge) => (doc.edges[edge.id] ?? []) as RawRecord[]);

  return contracts.filter(
    (contract) => contract['form'] === 'async' && contract['direction'] !== undefined,
  ).length;
}

// Every copy in exactly one group; copies equal outside QUEUE_OWN_KEYS
export function expectGroups(next: ContractsFile, stats: Stats): void {
  for (const queue of QUEUES) {
    const groups = queueMessages(payGraph, next, queue);
    const seen = copySet({ copies: groups.flatMap((group) => group.copies) });

    for (const group of groups) {
      const strippedFirst = sharedContent(next, group.copies[0]!);

      stats.maxGroup = Math.max(stats.maxGroup, group.copies.length);

      for (const copy of group.copies) {
        expect(sharedContent(next, copy)).toBe(strippedFirst);
      }
    }

    expect(new Set(seen).size).toBe(seen.length);
    expect(seen.length).toBe(messageCount(next, queue));
  }
}

function isClearingName({ kind, args }: Step): boolean {
  const part = (args['path'] as unknown[])[0];

  return kind === 'set' && String(part) === 'name' && String(args['value'] ?? '').trim() === '';
}

function isOwnKeyEdit({ kind, args }: Step): boolean {
  const part = (args['path'] as unknown[])[0];

  return kind === 'set' && ['direction', 'responsibility'].includes(String(part));
}

// Clearing the name of a group writes '' to every copy, and they fall apart into singles
function expectFallenApart(next: ContractsFile, before: Group): void {
  const all = QUEUES.flatMap((queue) => queueMessages(payGraph, next, queue));

  for (const id of copySet(before)) {
    const [edgeId, cid] = id.split('/');
    const holding = all.filter((group) => copySet(group).includes(id));

    expect(String(byId(next, edgeId!, cid!)['name']).trim()).toBe('');
    expect(holding.map((group) => group.copies.length)).toEqual([1]);
  }
}

function expectStillTogether(next: ContractsFile, before: Group, target: Target): void {
  const after = groupHolding(next, target);

  for (const id of copySet(before)) {
    expect(copySet(after!)).toContain(id);
  }
}

// A shared edit never splits the group the copy was in
export function expectNoSplit(world: World, { step, result, before }: Played): void {
  const { next } = result;

  if (!before || before.copies.length <= 1 || !isSharedEdit(step)) {
    return;
  }

  if (isClearingName(step)) {
    world.stats.blankSplit++;
    expectFallenApart(next, before);
  } else if (!isOwnKeyEdit(step)) {
    world.stats.splitChecked++;
    expectStillTogether(next, before, step.target);
  }
}

// Index equals the document after the step, by full sync and by the scope of the patches
export function expectIndexInSync(schema: SchemaFile, result: Result): SchemaFile {
  const touched = result.patches
    .concat(result.inverse)
    .map((patch: Patch) => String(patch.path[1]));
  const scoped = produce(schema, (draft) =>
    syncContractCounts(draft, result.next, [...new Set(touched)]),
  );
  const full = produce(schema, (draft) => syncContractCounts(draft, result.next));

  expect(scoped).toEqual(full);

  for (const edge of full.edges) {
    expect(edge.contractCount ?? 0).toBe((result.next.edges[edge.id] ?? []).length);
  }

  return full;
}
