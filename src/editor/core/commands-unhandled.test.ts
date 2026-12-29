import { produce } from 'immer';
import { describe, expect, it } from 'vitest';
import type { ContractCommand } from '../../common/types/editor/contract-commands';
import type { SchemaCommand } from '../../common/types/editor/schema-commands';
import { emptyContractsFile } from '../../model/contracts';
import { blankSchema } from '../../model/fixtures';
import './contract-commands';
import { applyCommand, applyContractCommand } from './commands';

const schema = blankSchema({
  id: 'sch_1',
  name: 'S',
  nodes: [
    { id: 'a', type: 'client', name: 'A' },
    { id: 'b', type: 'service', name: 'B' },
  ],
  edges: [{ id: 'web', type: 'http', from: { node: 'a' }, to: { node: 'b' } }],
  layout: {
    nodes: { a: { x: 0, y: 0 }, b: { x: 100, y: 0 } },
    edges: { web: { waypoints: [] } },
  },
});

// a list of one name reads as that name when used as a key
describe('a command whose type is not a string', () => {
  it.each([
    ['a list with the name of a command', ['removeNodes']],
    ['a number', 7],
  ])('is unhandled by the schema when the type is %s', (_title, type) => {
    const command = { type, ids: ['a'] } as unknown as SchemaCommand;

    const run = () => produce(schema, (draft) => applyCommand(draft, command));

    expect(run).toThrow('Unhandled command');
  });

  it.each([
    ['a list with the name of a command', ['addContract']],
    ['a number', 7],
  ])('is unhandled by the contracts when the type is %s', (_title, type) => {
    const contract = { id: 'c1', form: 'http', method: 'GET', path: '/x' };
    const command = { type, edgeId: 'web', contract } as unknown as ContractCommand;

    const run = () =>
      produce(emptyContractsFile('sch_1'), (draft) => {
        applyContractCommand(draft, schema, command);
      });

    expect(run).toThrow('Unhandled command');
  });
});
