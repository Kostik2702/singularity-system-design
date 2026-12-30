// @vitest-environment node
// Random store commands with reserved, prototype and ordinary ids against a Map model: an id must not break undo and
// redo, damage built-in objects or slip past the reservation. Fixed seeds.
import { describe, expect, it } from 'vitest';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import type { EditorCommand } from '@/common/types/editor/editor-command';
import { createEditorStore, MERGE_WINDOW_MS } from '@/editor/core/store';

const RESERVED = new Set(['__proto__', 'constructor', 'prototype']);
const IDS = [
  ...Object.getOwnPropertyNames(Object.prototype),
  'Constructor',
  'ord1',
  'ord2',
  'ord3',
  '',
  ' constructor',
];

function prng(seed: number) {
  let state = seed >>> 0;

  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;

    return state / 2 ** 32;
  };
}

interface Ref {
  nodes: Map<string, { name: string; props?: unknown }>;
  edges: Map<string, { from: string; to: string; props?: unknown }>;
  lineSpans: Map<string, [number, number]>;
  lineEnds: Map<string, string>;
}

function cloneRef(ref: Ref): Ref {
  return structuredClone(ref);
}

function norm(ref: Ref) {
  return JSON.stringify({
    nodes: [...ref.nodes].sort(),
    edges: [...ref.edges].sort(),
    ln: [...ref.lineSpans].sort(),
    le: [...ref.lineEnds].sort(),
  });
}

function withProps(record: object, props: unknown) {
  if (props === undefined) {
    return record;
  }

  return { ...record, props };
}

function fromSchema(schema: SchemaFile) {
  return JSON.stringify({
    nodes: schema.nodes.map((node) => [node.id, withProps({ name: node.name }, node.props)]).sort(),
    edges: schema.edges
      .map((edge) => [edge.id, withProps({ from: edge.from.node, to: edge.to.node }, edge.props)])
      .sort(),
    ln: Object.entries(schema.layout.nodes)
      .map(([nodeId, value]) => [nodeId, [value.x, value.y]])
      .sort(),
    le: Object.entries(schema.layout.edges)
      .map(([edgeId, value]) => [edgeId, JSON.stringify(value.waypoints)])
      .sort(),
  });
}

function ownKeysOfMembers() {
  const members = [
    Object.prototype.toString,
    Object.prototype.hasOwnProperty,
    Object.prototype.valueOf,
  ];

  return members.map((member) => Reflect.ownKeys(member).join());
}

interface Session {
  store: ReturnType<typeof createEditorStore>;
  random: () => number;
  pick: <Item>(items: readonly Item[]) => Item;
  clock: { now: number };
  current: Ref;
  undoStack: Ref[];
  redoStack: Ref[];
}

interface Attempt {
  command: EditorCommand;
  apply: ((reference: Ref) => void) | null; // `null` means a refusal is expected
}

interface Draw {
  id: string;
  step: number;
}

function startSchema(): SchemaFile {
  return {
    formatVersion: 1,
    id: 's',
    kind: 'architecture',
    name: 'S',
    nodes: [
      { id: 'a', type: 'client', name: 'a' },
      { id: 'b', type: 'client', name: 'b' },
    ],
    edges: [],
    layout: { nodes: { a: { x: 0, y: 0 }, b: { x: 1, y: 1 } }, edges: {} },
  };
}

function startRef(): Ref {
  return {
    nodes: new Map([
      ['a', { name: 'a' }],
      ['b', { name: 'b' }],
    ]),
    edges: new Map(),
    lineSpans: new Map([
      ['a', [0, 0]],
      ['b', [1, 1]],
    ]),
    lineEnds: new Map(),
  };
}

function startSession(seed: number): Session {
  const random = prng(seed);
  const clock = { now: 1_000_000 };

  return {
    store: createEditorStore(startSchema(), { now: () => clock.now }),
    random,
    pick: <Item>(items: readonly Item[]): Item => items[Math.floor(random() * items.length)]!,
    clock,
    current: startRef(),
    undoStack: [],
    redoStack: [],
  };
}

function isFreeId(id: string, { nodes, edges }: Ref): boolean {
  if (id === '' || RESERVED.has(id)) {
    return false;
  }

  return !nodes.has(id) && !edges.has(id);
}

function addNodeAttempt({ current }: Session, { id, step }: Draw): Attempt {
  const command: EditorCommand = {
    type: 'addNode',
    args: { id, type: 'service', name: 'N', position: { x: step, y: step } },
  };
  const apply = (reference: Ref) => {
    reference.nodes.set(id, { name: 'N' });
    reference.lineSpans.set(id, [step, step]);
  };

  return { command, apply: isFreeId(id, current) ? apply : null };
}

function addEdgeAttempt({ current, pick }: Session, { id }: Draw): Attempt {
  const nodeIds = [...current.nodes.keys()];
  const from = pick(nodeIds);
  const to = pick(nodeIds);
  const command: EditorCommand = { type: 'addEdge', args: { id, type: 'http', from, to } };
  const apply = (reference: Ref) => {
    reference.edges.set(id, { from, to });
    reference.lineEnds.set(id, '[]');
  };

  return { command, apply: isFreeId(id, current) ? apply : null };
}

function moveAttempt({ current }: Session, { id, step }: Draw): Attempt {
  const command: EditorCommand = {
    type: 'moveNodes',
    moves: [{ id, x: step + 100, y: step + 200 }],
  };
  const apply = (reference: Ref) => {
    reference.lineSpans.set(id, [step + 100, step + 200]);
  };

  return { command, apply: current.nodes.has(id) ? apply : null };
}

function removeNode(reference: Ref, id: string): void {
  reference.nodes.delete(id);
  reference.lineSpans.delete(id);

  const attached = [...reference.edges].filter(([, edge]) => edge.from === id || edge.to === id);

  for (const [eid] of attached) {
    reference.edges.delete(eid);
    reference.lineEnds.delete(eid);
  }
}

function removeAttempt({ current }: Session, { id }: Draw): Attempt {
  const command: EditorCommand = { type: 'removeNodes', ids: [id] };

  return {
    command,
    apply: current.nodes.has(id) ? (reference) => removeNode(reference, id) : null,
  };
}

function waypointsAttempt({ current }: Session, { id, step }: Draw): Attempt {
  const waypoints = [{ x: step, y: 1 }];
  const command: EditorCommand = { type: 'setEdgeWaypoints', id, waypoints };
  const apply = (reference: Ref) => {
    reference.lineEnds.set(id, JSON.stringify(waypoints));
  };

  return { command, apply: current.edges.has(id) ? apply : null };
}

function propsAttempt({ current }: Session, { id, step }: Draw): Attempt {
  const props = { constructor: step, [id === '' ? 'k' : id]: step };
  const command: EditorCommand = { type: 'updateNode', id, patch: { props } };
  const apply = (reference: Ref) => {
    reference.nodes.get(id)!.props = props;
  };

  return { command, apply: current.nodes.has(id) ? apply : null };
}

const ATTEMPTS = [
  addNodeAttempt,
  addEdgeAttempt,
  moveAttempt,
  removeAttempt,
  waypointsAttempt,
  propsAttempt,
];

function undoStep(session: Session): void {
  if (session.undoStack.length > 0) {
    session.redoStack.push(session.current);
    session.current = session.undoStack.pop()!;
  }

  session.store.getState().undo();
}

function redoStep(session: Session): void {
  if (session.redoStack.length > 0) {
    session.undoStack.push(session.current);
    session.current = session.redoStack.pop()!;
  }

  session.store.getState().redo();
}

function expectOutcome(session: Session, { command, apply }: Attempt): void {
  const result = session.store.getState().dispatch(command);

  if (apply === null) {
    expect(result.ok, `${JSON.stringify(command)} должна быть отклонена`).toBe(false);

    if (!result.ok) {
      expect(['invalid_id', 'not_found', 'duplicate_id'].includes(result.error.code)).toBe(true);
    }

    return;
  }

  expect(result.ok, `${JSON.stringify(command)} должна пройти`).toBe(true);
  session.undoStack.push(session.current);
  session.redoStack.length = 0;
  session.current = cloneRef(session.current);
  apply(session.current);
}

function playStep(session: Session, step: number): void {
  session.clock.now += MERGE_WINDOW_MS + 5;
  const ratio = session.random();

  if (ratio < 0.15) {
    undoStep(session);

    return;
  }

  if (ratio < 0.25) {
    redoStep(session);

    return;
  }

  const id = session.pick(IDS);
  const attempt = session.pick(ATTEMPTS);

  expectOutcome(session, attempt(session, { id, step }));
}

describe('SSD-190: случайные команды с id из Object.prototype против модели на Map', () => {
  for (let seed = 1; seed <= 40; seed++) {
    it(`зерно ${seed}`, () => {
      const session = startSession(seed);
      const protoBefore = Object.getOwnPropertyNames(Object.prototype).join();
      const savesBefore = ownKeysOfMembers();

      for (let step = 0; step < 60; step++) {
        playStep(session, step);

        // A command that changes nothing may make no history step, so only the model is compared
        expect(fromSchema(session.store.getState().schema), `зерно ${seed}, шаг ${step}`).toBe(
          norm(session.current),
        );
      }

      expect(Object.getOwnPropertyNames(Object.prototype).join()).toBe(protoBefore);
      expect(ownKeysOfMembers()).toEqual(savesBefore);
    });
  }
});
