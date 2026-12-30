import { enablePatches, type Draft } from 'immer';
import { describe, expect, it } from 'vitest';
import type { Contract } from '@/common/types/model/contracts/contract';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import { ModelError } from '@/model/ops/errors';
import { seededRandom } from '@/model/fixtures-random';
import { emptyContractsFile } from '@/model/contracts/file';
import * as ops from './ops';
import { generate, asRecords } from './testing/random-documents';
import { createStep, KINDS, refusedSteps } from './testing/random-steps';
import { expectSoundSequence } from './testing/sound-data';
import { applyStep, expectUndoExact, expectInScope } from './testing/step-scope';

enablePatches();

describe('the reverse patches of every operation restore the document byte for byte', () => {
  const DOCS = 250;

  for (const kind of KINDS) {
    it(`${kind}: ${DOCS} generated documents`, () => {
      let applied = 0;

      for (let seed = 1; seed <= DOCS; seed++) {
        const testCase = generate(seed * 7919);
        const random = seededRandom(seed);
        const step = createStep({ kind, testCase, doc: testCase.doc, random });

        if (step === null) {
          continue;
        }

        const change = applyStep(testCase.doc, step.run);

        expectUndoExact(change);
        expectInScope(testCase, change, step);
        applied += 1;
      }

      // The control: the generator gives the operation something to do in most documents
      expect(applied).toBeGreaterThanOrEqual(DOCS * 0.6);
    });
  }

  it('the borders: an empty document, an edge without contracts, an empty list, an orphan', () => {
    const testCase = generate(1);
    const edgeId = testCase.graph.edges[0]!.id;
    const empty = emptyContractsFile('sch_p');

    for (const doc of [
      empty,
      { ...empty, edges: { [edgeId]: [] } },
      { ...empty, edges: { ghost: [{ id: 'x', form: 'http', method: 'GET', path: '/' }] } },
    ]) {
      const contract = { id: 'n1', form: 'http', method: 'GET', path: '/' } as unknown as Contract;
      const added = applyStep(doc, (draft) =>
        ops.addContract(draft, testCase.graph, { edgeId, contract }),
      );

      expectUndoExact(added);
      const removed = applyStep(added.after, (draft) =>
        ops.removeContract(draft, testCase.graph, { edgeId, contractId: 'n1' }),
      );

      expectUndoExact(removed);
      expect(Object.keys(removed.after.edges)).not.toContain(edgeId);
    }
  });
});

const SCOPE_SHARE = 0.3;

describe('a random sequence of operations keeps the data sound', () => {
  for (const seed of [11, 22, 33, 44]) {
    it(`seed ${seed}: 500 operations`, () => {
      const { done, reachedGroups, unnamed, groupEdits, scopeDeep, otherIds } =
        expectSoundSequence(seed);

      expect(done).toBe(500);
      // The control: the sequence did meet messages that share a queue
      expect(reachedGroups).toBeGreaterThan(50);
      // The controls of the scope check and of the rule for a message without a name: both happened
      expect(unnamed).toBeGreaterThan(20);
      expect(groupEdits).toBeGreaterThan(5);
      // The sequence did meet groups whose copies have other ids of the parts
      expect(otherIds).toBeGreaterThan(20);
      // The control of the early return in expectInScope: steps without a target are legal, but the per-contract
      // check of the target must have run in a real share of the steps
      expect(
        scopeDeep,
        `the per-contract scope check ran in ${scopeDeep} of ${done} steps`,
      ).toBeGreaterThanOrEqual(done * SCOPE_SHARE);
    });
  }

  it('an operation that fails changes nothing (the draft is not half written)', () => {
    let rejected = 0;

    for (let seed = 1; seed <= 200; seed++) {
      const testCase = generate(seed * 104729);
      const random = seededRandom(seed);
      const message = asRecords(Object.values(testCase.doc.edges).flat() as unknown[])[0];
      const edge = testCase.graph.edges.find((schemaEdge) =>
        asRecords(testCase.doc.edges[schemaEdge.id]).some((contract) => contract === message),
      );

      if (message === undefined || edge === undefined) {
        continue;
      }

      const contractId = message['id'] as string;
      const bad = refusedSteps(testCase.graph, { edgeId: edge.id, contractId, random });

      for (const step of bad) {
        const copy = structuredClone(testCase.doc) as Draft<ContractsFile>;
        const before = JSON.stringify(copy);

        expect(() => step.run(copy)).toThrow(ModelError);
        expect(JSON.stringify(copy)).toBe(before);
        rejected += 1;
      }
    }

    expect(rejected).toBeGreaterThan(500);
  });
});
