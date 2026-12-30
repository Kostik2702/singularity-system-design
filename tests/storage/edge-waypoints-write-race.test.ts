// @vitest-environment node
// Autosave of bends beyond the basic set: a change of gesture, undo during a write, a refused write, a rejected
// command, a read of the project during a write.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createEditorStore, MERGE_WINDOW_MS } from '@/editor/core/store';
import { AUTOSAVE_DELAY_MS, createPersistence } from '@/editor/persistence';
import { serializeSchema } from '@/storage/serialization';
import { createProject, createSchema, loadSchema, saveSchema } from '@/storage/projects';
import { unwrap } from '@/storage/testing/results';
import { mustParseSchema, readFixture } from '@tests/format/support';
import { advanceTime } from '@/storage/testing/tasks';
import { CLOCK_1, createBackend, SchemaWriteGate, type Backend } from './support';

interface Point extends Record<string, unknown> {
  x: number;
  y: number;
}
const FIXTURE = readFixture('good', 'edge-waypoints.schema.json');
const EDGE = 'e_1';

function pointsAt(i: number): Point[] {
  return [
    { x: 200, y: 0 },
    { x: 200 + 10 * i, y: -150.5 + i },
    { x: 0.1 + 0.2, y: 1e-7 },
  ];
}

const opened: Backend[] = [];

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
});

afterEach(async () => {
  vi.useRealTimers();
  await Promise.all(opened.splice(0).map((backend) => backend.cleanup()));
});

async function until(condition: () => boolean, what: string) {
  const end = Date.now() + 5000;

  while (!condition()) {
    if (Date.now() > end) {
      throw new Error(`timeout: ${what}`);
    }

    await new Promise<void>((resolve) => setImmediate(resolve));
  }
}

function bends(text: string, id = EDGE) {
  return (JSON.parse(text) as { layout: { edges: Record<string, { waypoints: unknown }> } }).layout
    .edges[id]!.waypoints;
}

async function setup(name: 'memory' | 'disk') {
  let gate!: SchemaWriteGate;
  const backend = await createBackend(name, (inner) => {
    gate = new SchemaWriteGate(inner);

    return gate;
  });

  opened.push(backend);
  const root = gate.join(backend.root, 'projects');
  let project = unwrap(await createProject(gate, { root, name: 'P' }, CLOCK_1));
  const created = unwrap(await createSchema({ adapter: gate, project }, 'S', CLOCK_1));
  const seeded = { ...mustParseSchema(FIXTURE), id: created.schema.id };

  project = unwrap(await saveSchema({ adapter: gate, project: created.project }, seeded, CLOCK_1));
  const schemaPath = gate.join(project.dir, project.manifest.schemas[0]!.file);
  const loaded = unwrap(await loadSchema(gate, project, seeded.id));
  const clock = { time: 1_000_000 };
  const store = createEditorStore(loaded, { now: () => clock.time });
  const persistence = createPersistence({
    store,
    saveSchema: async (schema) => {
      const result = await saveSchema({ adapter: gate, project }, schema, CLOCK_1);

      if (!result.ok) {
        throw new Error(`save failed: ${result.error.code}`);
      }

      project = result.value;
    },
    // the contracts document is not opened in these scenarios, so there is nothing to write
    saveContracts: () => Promise.resolve(),
    isAutosaveOn: () => true,
  });

  gate.watch(schemaPath);
  gate.attempts = [];
  gate.maxActive = 0;
  const drag = (points: Point[], gesture = 'g1') => {
    clock.time += MERGE_WINDOW_MS * 3;

    return store
      .getState()
      .dispatch({ type: 'setEdgeWaypoints', id: EDGE, waypoints: points }, { gesture });
  };

  return {
    b: backend,
    gate,
    store,
    persistence,
    drag,
    schemaPath,
    seeded,
    raw: () => backend.readRaw(schemaPath),
    get project() {
      return project;
    },
  };
}

describe.each(['memory', 'disk'] as const)(
  'SSD-175: запись изломов в крайних сценариях (%s)',
  (backend) => {
    it('два жеста подряд, запись первого ещё идёт: итог второго на диске, порядок записей не нарушен, два шага истории', async () => {
      const world = await setup(backend);
      const original = await world.raw();

      world.gate.isHolding = true;
      world.drag(pointsAt(1), 'g1');
      await advanceTime(AUTOSAVE_DELAY_MS);
      await until(() => world.gate.attempts.length === 1, 'w1');
      world.drag(pointsAt(2), 'g1');
      world.drag(pointsAt(3), 'g2'); // a new gesture is a new history step
      await advanceTime(AUTOSAVE_DELAY_MS);
      world.gate.releaseNext();
      await until(() => world.gate.attempts.length === 2, 'w2');
      expect(bends(world.gate.attempts[1]!)).toEqual(pointsAt(3));
      world.gate.releaseNext();
      await until(() => world.persistence.status === 'saved', 'saved');
      expect(bends(await world.raw())).toEqual(pointsAt(3));
      expect(world.gate.maxActive).toBe(1);
      world.gate.isHolding = false;
      world.store.getState().undo();
      expect(world.store.getState().schema.layout.edges[EDGE]?.waypoints).toEqual(pointsAt(2));
      expect(world.store.getState().canUndo).toBe(true);
      world.store.getState().undo();
      expect(world.store.getState().schema.layout.edges[EDGE]?.waypoints).toEqual(pointsAt(0));
      expect(world.store.getState().canUndo).toBe(false);
      await advanceTime(AUTOSAVE_DELAY_MS);
      await until(() => world.persistence.status === 'saved', 'saved after undo');
      expect(await world.raw()).toBe(original);
    });

    it('отмена посреди записи (хранилище выглядит чистым): на диск всё равно уходит состояние до жеста', async () => {
      const world = await setup(backend);
      const original = await world.raw();

      world.gate.isHolding = true;
      world.drag(pointsAt(1));
      await advanceTime(AUTOSAVE_DELAY_MS);
      await until(() => world.gate.attempts.length === 1, 'w1');
      world.store.getState().undo();
      expect(world.store.getState().schema.layout.edges[EDGE]?.waypoints).toEqual(pointsAt(0));
      world.gate.releaseNext();
      await advanceTime(AUTOSAVE_DELAY_MS);
      await until(() => world.gate.attempts.length === 2, 'w2 (stale disk fix)');
      expect(bends(world.gate.attempts[1]!)).toEqual(pointsAt(0));
      world.gate.releaseNext();
      await until(() => world.persistence.status === 'saved', 'saved');
      expect(await world.raw()).toBe(original);
      expect(world.persistence.hasUnsavedChanges()).toBe(false);
    });

    it('отказ записи project.json посреди жеста: изломы в памяти целы, статус error, схема на диске новая, следующий шаг восстанавливает', async () => {
      const world = await setup(backend);

      world.gate.failOn('writeText', { match: (path) => path.endsWith('project.json') });
      world.drag(pointsAt(1));
      await advanceTime(AUTOSAVE_DELAY_MS);
      await until(() => world.persistence.status === 'error', 'error');
      expect(world.store.getState().schema.layout.edges[EDGE]?.waypoints).toEqual(pointsAt(1));
      expect(world.persistence.hasUnsavedChanges()).toBe(true);
      expect(bends(await world.raw())).toEqual(pointsAt(1)); // the schema was written before the manifest write failed
      world.drag(pointsAt(2));
      await advanceTime(AUTOSAVE_DELAY_MS);
      await until(() => world.persistence.status === 'saved', 'recovered');
      expect(bends(await world.raw())).toEqual(pointsAt(2));
      expect(await world.raw()).toBe(serializeSchema(world.store.getState().schema));
      expect(world.persistence.lastError).toBeNull();
    });

    it('отклонённая команда (NaN, бесконечность, нет связи) посреди жеста: ничего не меняется и ничего не пишется', async () => {
      const world = await setup(backend);

      world.drag(pointsAt(1));
      await advanceTime(AUTOSAVE_DELAY_MS);
      await until(() => world.persistence.status === 'saved', 'saved');
      const before = world.store.getState().schema;
      const attempts = world.gate.attempts.length;
      const bad = [
        world.drag([{ x: Number.NaN, y: 0 }]),
        world.drag([{ x: 1, y: Number.POSITIVE_INFINITY }]),
        world.store
          .getState()
          .dispatch({ type: 'setEdgeWaypoints', id: 'nope', waypoints: [] }, { gesture: 'g1' }),
      ];

      for (const result of bad) {
        expect(result.ok).toBe(false);
      }

      expect(world.store.getState().schema).toBe(before);
      expect(world.store.getState().isDirty).toBe(false);
      await advanceTime(AUTOSAVE_DELAY_MS * 5);
      expect(world.gate.attempts).toHaveLength(attempts);
      expect(world.persistence.status).toBe('saved');
    });

    it('падает повторная запись (вторая), пока в памяти уже третий шаг: правка цела, следующий шаг пишет итог', async () => {
      const world = await setup(backend);

      world.gate.isHolding = true;
      world.drag(pointsAt(1));
      await advanceTime(AUTOSAVE_DELAY_MS);
      await until(() => world.gate.attempts.length === 1, 'w1');
      world.drag(pointsAt(2));
      await advanceTime(AUTOSAVE_DELAY_MS);
      world.gate.releaseNext();
      await until(() => world.gate.attempts.length === 2, 'w2');
      world.drag(pointsAt(3));
      world.gate.releaseNext(true); // the second write fails
      await until(() => world.persistence.status === 'error', 'error');
      expect(bends(await world.raw())).toEqual(pointsAt(1));
      expect(world.store.getState().schema.layout.edges[EDGE]?.waypoints).toEqual(pointsAt(3));
      expect(world.persistence.hasUnsavedChanges()).toBe(true);
      world.drag(pointsAt(4));
      await advanceTime(AUTOSAVE_DELAY_MS);
      await until(() => world.gate.attempts.length === 3, 'w3');
      expect(bends(world.gate.attempts[2]!)).toEqual(pointsAt(4));
      world.gate.releaseNext();
      await until(() => world.persistence.status === 'saved', 'saved');
      expect(bends(await world.raw())).toEqual(pointsAt(4));
      expect(world.gate.maxActive).toBe(1);
    });

    it('чтение проекта во время записи ждёт её и видит итог, а не старое', async () => {
      const world = await setup(backend);

      world.gate.isHolding = true;
      world.drag(pointsAt(1));
      await advanceTime(AUTOSAVE_DELAY_MS);
      await until(() => world.gate.attempts.length === 1, 'w1');
      let read: Point[] | null = null;
      const reading = loadSchema(world.gate, world.project, world.seeded.id).then((result) => {
        read = unwrap(result).layout.edges[EDGE]!.waypoints;
      });

      await advanceTime(0);
      await new Promise<void>((resolve) => setImmediate(resolve));
      expect(read).toBeNull();
      world.gate.releaseNext();
      await reading;
      expect(read).toEqual(pointsAt(1));
    });
  },
);
