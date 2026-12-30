// @vitest-environment node
// Autosave while a bend is dragged goes through the write queue and loses nothing. A drag is a series of
// setEdgeWaypoints commands of one gesture, over the real store, persistence and repository.
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Persistence } from '@/common/types/editor/persistence';
import type { EditorStore } from '@/common/types/editor/store';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import type { Project } from '@/common/types/storage/projects/project';
import { createEditorStore, MERGE_WINDOW_MS } from '@/editor/core/store';
import { AUTOSAVE_DELAY_MS, createPersistence } from '@/editor/persistence';
import { ProjectOpError } from '@/features/editor/screen/errors';
import { serializeSchema } from '@/storage/serialization';
import {
  createProject,
  createSchema,
  loadSchema,
  openProject,
  saveSchema,
} from '@/storage/projects';
import { unwrap } from '@/storage/testing/results';
import { mustParseSchema, readFixture } from '@tests/format/support';
import type { RawRecord } from '@/common/types/shared/raw-record';
import { advanceTime } from '@/storage/testing/tasks';
import { CLOCK_1, createBackend, leftoverTempDirs, SchemaWriteGate, type Backend } from './support';

interface Point extends Record<string, unknown> {
  x: number;
  y: number;
}

const FIXTURE = readFixture('good', 'edge-waypoints.schema.json');
const EDGE = 'e_1';
const FIRST_BEND: Point = { x: 200, y: 0 };
const LAST_BEND: Point = { x: 0.1 + 0.2, y: 1e-7 };

/** The bends after step i of dragging the middle handle; P(0) is what the file has. */
function pointsAt(i: number): Point[] {
  return [FIRST_BEND, { x: 200 + 10 * i, y: -150.5 + i }, LAST_BEND];
}

const opened: Backend[] = [];

afterEach(async () => {
  vi.useRealTimers();
  await Promise.all(opened.splice(0).map((backend) => backend.cleanup()));
});

afterAll(() => {
  expect(leftoverTempDirs()).toEqual([]);
});

beforeEach(() => {
  // Only the autosave timers are fake: the input and output of the disk and the queues run in real time
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
});

/** Waits in real time, because a disk does not answer at once, but not for ever. */
async function until(condition: () => boolean, what: string): Promise<void> {
  const deadline = Date.now() + 5000;

  while (!condition()) {
    if (Date.now() > deadline) {
      throw new Error(`timed out waiting for: ${what}`);
    }

    await new Promise<void>((resolve) => setImmediate(resolve));
  }
}

interface World {
  backend: Backend;
  gate: SchemaWriteGate;
  project: Project;
  schemaId: string;
  schemaPath: string;
  store: EditorStore;
  persistence: Persistence;
  clock: { time: number };
  /** A pause longer than the merge window of edits, then setEdgeWaypoints of the same gesture. */
  drag(points: Point[], gesture?: string): void;
  raw(): Promise<string>;
}

async function setup(name: 'memory' | 'disk'): Promise<World> {
  let gate!: SchemaWriteGate;
  const backend = await createBackend(name, (inner) => {
    gate = new SchemaWriteGate(inner);

    return gate;
  });

  opened.push(backend);
  const root = gate.join(backend.root, 'projects');
  let project = unwrap(await createProject(gate, { root, name: 'Chat' }, CLOCK_1));
  const created = unwrap(await createSchema({ adapter: gate, project }, 'Sheet', CLOCK_1));
  // The schema file of the project gets bends and unknown fields in its `layout.edges` entry
  const seeded: SchemaFile = { ...mustParseSchema(FIXTURE), id: created.schema.id };

  project = unwrap(await saveSchema({ adapter: gate, project: created.project }, seeded, CLOCK_1));
  const schemaPath = gate.join(project.dir, project.manifest.schemas[0]!.file);
  const loaded = unwrap(await loadSchema(gate, project, seeded.id));

  const clock = { time: 1_000_000 };
  const store = createEditorStore(loaded, { now: () => clock.time });
  const persistence = createPersistence({
    store,
    // A refusal of the repository becomes a write error, as in the editor session
    saveSchema: async (schema) => {
      const result = await saveSchema({ adapter: gate, project }, schema, CLOCK_1);

      if (!result.ok) {
        throw new ProjectOpError(result.error);
      }

      project = result.value;
    },
    // The contracts document is not opened in these scenarios, so there is nothing to write
    saveContracts: () => Promise.resolve(),
    isAutosaveOn: () => true,
  });

  gate.watch(schemaPath);
  gate.attempts = [];
  gate.done = [];
  gate.maxActive = 0;

  return {
    backend,
    gate,
    get project() {
      return project;
    },
    schemaId: seeded.id,
    schemaPath,
    store,
    persistence,
    clock,
    drag(points, gesture = 'g1') {
      clock.time += MERGE_WINDOW_MS * 3;
      const result = store
        .getState()
        .dispatch({ type: 'setEdgeWaypoints', id: EDGE, waypoints: points }, { gesture });

      expect(result).toEqual({ ok: true });
    },
    raw: () => backend.readRaw(schemaPath),
  };
}

function bendsIn(text: string, id = EDGE): unknown {
  return ((JSON.parse(text) as RawRecord).layout as { edges: Record<string, RawRecord> }).edges[id]!
    .waypoints;
}

/** All but the bends of edge e_1, which autosaves must carry through without loss. */
function withoutDraggedBends(text: string): unknown {
  const doc = JSON.parse(text) as RawRecord;
  const edges = (doc.layout as { edges: Record<string, RawRecord> }).edges;
  const rest = { ...edges[EDGE]! };

  delete rest.waypoints;

  return { ...doc, layout: { ...(doc.layout as RawRecord), edges: { ...edges, [EDGE]: rest } } };
}

async function holdFirstWrite(world: World) {
  world.gate.isHolding = true;

  world.drag(pointsAt(1));
  await advanceTime(AUTOSAVE_DELAY_MS);
  await until(() => world.gate.attempts.length === 1, 'write 1 reached the storage');
}

async function moveWhileWriting(world: World) {
  world.drag(pointsAt(2));
  await advanceTime(500);
  world.drag(pointsAt(3));
  // The timer fires while write 1 is in flight: it repeats when that one ends
  await advanceTime(AUTOSAVE_DELAY_MS);
}

async function moveDuringSecondWrite(world: World) {
  world.drag(pointsAt(4));
  world.drag(pointsAt(5));
  await advanceTime(AUTOSAVE_DELAY_MS);
}

async function releaseUntilAttempt(world: World, attempt: number) {
  const label =
    attempt === 2 ? 'write 2 (repeat) reached the storage' : 'write 3 reached the storage';

  world.gate.releaseNext();
  await until(() => world.gate.attempts.length === attempt, label);
}

describe.each(['memory', 'disk'] as const)(
  'перетаскивание излома и автосохранение (%s)',
  (backend) => {
    it('исходный файл: записи схемы на диске нет до первой правки, байты как в эталоне', async () => {
      const world = await setup(backend);

      expect(await world.raw()).toBe(serializeSchema(world.store.getState().schema));
      expect(bendsIn(await world.raw())).toEqual(pointsAt(0));
      await advanceTime(AUTOSAVE_DELAY_MS * 5);
      expect(world.gate.attempts).toEqual([]);
      expect(world.persistence.status).toBe('saved');
    });

    it('автосохранение срабатывает посреди жеста дважды: записи идут по одной, в порядке, последняя = итог жеста', async () => {
      const world = await setup(backend);

      await holdFirstWrite(world);
      await moveWhileWriting(world);
      await releaseUntilAttempt(world, 2);
      await moveDuringSecondWrite(world);
      await releaseUntilAttempt(world, 3);
      world.gate.releaseNext();
      await until(() => world.persistence.status === 'saved', 'saved');

      // No write was lost, overtaken by an older one or run beside another
      expect(world.gate.schemaWrites().map((text) => bendsIn(text))).toEqual([
        pointsAt(1),
        pointsAt(3),
        pointsAt(5),
      ]);
      expect(world.gate.maxActive).toBe(1);
      const finalText = await world.raw();

      expect(bendsIn(finalText)).toEqual(pointsAt(5));
      expect(finalText).toBe(serializeSchema(world.store.getState().schema));
      expect(world.store.getState().isDirty).toBe(false);
      expect(world.persistence.hasUnsavedChanges()).toBe(false);
      expect(world.persistence.lastError).toBeNull();
      await advanceTime(AUTOSAVE_DELAY_MS * 10);
      expect(world.gate.attempts).toHaveLength(3);
    });

    it('автосохранение посреди жеста дважды: пока запись удержана, следующая ждёт, на диске прежний файл', async () => {
      const world = await setup(backend);
      const original = await world.raw();

      await holdFirstWrite(world);
      expect(world.persistence.status).toBe('saving');
      expect(bendsIn(world.gate.attempts[0]!)).toEqual(pointsAt(1));
      // The held write is not on the disk yet
      expect(await world.raw()).toBe(original);

      await moveWhileWriting(world);
      expect([world.gate.attempts.length, world.gate.held()]).toEqual([1, 1]);

      await releaseUntilAttempt(world, 2);
      expect(bendsIn(world.gate.attempts[1]!)).toEqual(pointsAt(3));
      // Write 1 is on the disk, write 2 is not yet
      expect(bendsIn(await world.raw())).toEqual(pointsAt(1));

      await moveDuringSecondWrite(world);
      expect(world.gate.attempts).toHaveLength(2);

      await releaseUntilAttempt(world, 3);
      expect(bendsIn(world.gate.attempts[2]!)).toEqual(pointsAt(5));
      expect(bendsIn(await world.raw())).toEqual(pointsAt(3));
      expect(world.persistence.status).toBe('saving');
    });

    it('автосохранение посреди жеста дважды: остальное в файле, включая незнакомые поля, цело', async () => {
      const world = await setup(backend);
      const original = await world.raw();

      await holdFirstWrite(world);
      await moveWhileWriting(world);
      await releaseUntilAttempt(world, 2);
      await moveDuringSecondWrite(world);
      await releaseUntilAttempt(world, 3);
      world.gate.releaseNext();
      await until(() => world.persistence.status === 'saved', 'saved');
      const finalText = await world.raw();

      // Everything else in the file, unknown fields of the edge entry and of the other edges included
      expect(withoutDraggedBends(finalText)).toEqual(withoutDraggedBends(original));

      for (const id of ['e_2', 'e_3', 'e_4']) {
        expect(bendsIn(finalText, id)).toEqual(bendsIn(original, id));
      }
    });

    it('перезапуск: новая загрузка из того же хранилища показывает итоговые изломы и те же байты', async () => {
      const world = await setup(backend);

      world.drag(pointsAt(1));
      await advanceTime(AUTOSAVE_DELAY_MS);
      await until(() => world.persistence.status === 'saved', 'first autosave');
      world.drag(pointsAt(2));
      world.drag(pointsAt(3));
      await advanceTime(AUTOSAVE_DELAY_MS);
      await until(() => world.persistence.status === 'saved', 'second autosave');
      world.persistence.dispose();

      const reopened = unwrap(await openProject(world.gate, world.project.dir));
      const schema = unwrap(await loadSchema(world.gate, reopened, world.schemaId));

      expect(schema.layout.edges[EDGE]?.waypoints).toEqual(pointsAt(3));
      expect(schema).toEqual(world.store.getState().schema);
      expect(serializeSchema(schema)).toBe(await world.raw());
      // Unknown fields of the entry survived the write and the read
      expect(schema.layout.edges[EDGE]).toMatchObject({
        'x-style': 'dashed',
        'x-meta': { color: '#336699', dash: true },
        '😀': expect.any(String),
      });
      expect(schema.layout.edges.e_2).toEqual({
        waypoints: [],
        'x-style': 'kept although there are no bends',
      });
    });

    it('жест остаётся одним шагом истории: один отмен возвращает файл побайтно к исходному', async () => {
      const world = await setup(backend);
      const original = await world.raw();

      world.drag(pointsAt(1));
      await advanceTime(AUTOSAVE_DELAY_MS);
      await until(() => world.persistence.status === 'saved', 'autosave mid-gesture');
      world.drag(pointsAt(2));
      await advanceTime(AUTOSAVE_DELAY_MS);
      await until(() => world.persistence.status === 'saved', 'autosave at the end');
      expect(bendsIn(await world.raw())).toEqual(pointsAt(2));

      world.store.getState().undo();
      expect(world.store.getState().schema.layout.edges[EDGE]?.waypoints).toEqual(pointsAt(0));
      expect(world.store.getState().canUndo).toBe(false);
      expect(world.persistence.status).toBe('dirty');
      await advanceTime(AUTOSAVE_DELAY_MS);
      await until(() => world.persistence.status === 'saved', 'autosave of the undo');
      expect(await world.raw()).toBe(original);
    });

    it('жест окончен, пока пишется первая запись: на диск уходит итог, а не «сохранено» для старого', async () => {
      const world = await setup(backend);

      world.gate.isHolding = true;
      world.drag(pointsAt(1));
      await advanceTime(AUTOSAVE_DELAY_MS);
      await until(() => world.gate.attempts.length === 1, 'write 1 reached the storage');
      world.drag(pointsAt(2)); // The last step of the gesture, the release

      world.gate.releaseNext();
      await until(
        () => world.persistence.status === 'dirty',
        'write 1 ended, the end of the drag is not on disk',
      );
      expect(bendsIn(await world.raw())).toEqual(pointsAt(1));
      // The result must not count as saved: the disk holds P(1), memory holds P(2)
      expect(world.store.getState().isDirty).toBe(true);
      expect(world.persistence.hasUnsavedChanges()).toBe(true);
      expect(world.gate.attempts).toHaveLength(1);

      await advanceTime(AUTOSAVE_DELAY_MS);
      await until(() => world.gate.attempts.length === 2, 'write 2 reached the storage');
      expect(bendsIn(world.gate.attempts[1]!)).toEqual(pointsAt(2));
      world.gate.releaseNext();
      await until(() => world.persistence.status === 'saved', 'saved');
      expect(world.gate.schemaWrites().map((text) => bendsIn(text))).toEqual([
        pointsAt(1),
        pointsAt(2),
      ]);
      expect(bendsIn(await world.raw())).toEqual(pointsAt(2));
      expect(world.gate.maxActive).toBe(1);
    });

    it('save() посреди жеста при идущей записи не открывает вторую: ждёт и пишет итог один раз', async () => {
      const world = await setup(backend);

      world.gate.isHolding = true;
      world.drag(pointsAt(1));
      await advanceTime(AUTOSAVE_DELAY_MS);
      await until(() => world.gate.attempts.length === 1, 'write 1 reached the storage');
      world.drag(pointsAt(2));

      let isFinished = false;
      const saving = world.persistence.save().then(() => {
        isFinished = true;
      });

      await advanceTime(0);
      expect(world.gate.attempts).toHaveLength(1);
      expect(isFinished).toBe(false);

      world.gate.releaseNext();
      await until(() => world.gate.attempts.length === 2, 'write 2 reached the storage');
      expect(bendsIn(world.gate.attempts[1]!)).toEqual(pointsAt(2));
      expect(isFinished).toBe(false);
      world.gate.releaseNext();
      await saving;
      expect(world.persistence.status).toBe('saved');
      expect(bendsIn(await world.raw())).toEqual(pointsAt(2));
      // The timer of the edit P(2) writes nothing a second time
      await advanceTime(AUTOSAVE_DELAY_MS * 10);
      expect(world.gate.attempts).toHaveLength(2);
      expect(world.gate.maxActive).toBe(1);
    });

    it('окно закрывают посреди перетаскивания: close() доводит запись до итога жеста', async () => {
      const world = await setup(backend);

      world.gate.isHolding = true;
      world.drag(pointsAt(1));
      await advanceTime(AUTOSAVE_DELAY_MS);
      await until(() => world.gate.attempts.length === 1, 'write 1 reached the storage');
      world.drag(pointsAt(2));
      world.drag(pointsAt(3));

      const closing = world.persistence.close();

      world.gate.releaseNext();
      await until(() => world.gate.attempts.length === 2, 'final write reached the storage');
      expect(bendsIn(world.gate.attempts[1]!)).toEqual(pointsAt(3));
      world.gate.releaseNext();
      expect(await closing).toEqual({ ok: true });
      expect(bendsIn(await world.raw())).toEqual(pointsAt(3));
      expect(world.gate.maxActive).toBe(1);
    });

    it('очередь проекта: две записи подряд без persistence идут по одной, последняя побеждает', async () => {
      const world = await setup(backend);
      const base = world.store.getState().schema;
      const at = (points: Point[]): SchemaFile => ({
        ...base,
        layout: {
          ...base.layout,
          edges: {
            ...base.layout.edges,
            [EDGE]: { ...base.layout.edges[EDGE]!, waypoints: points },
          },
        },
      });

      world.gate.isHolding = true;
      const first = saveSchema(
        { adapter: world.gate, project: world.project },
        at(pointsAt(1)),
        CLOCK_1,
      );
      const second = saveSchema(
        { adapter: world.gate, project: world.project },
        at(pointsAt(2)),
        CLOCK_1,
      );

      await until(() => world.gate.attempts.length === 1, 'first write reached the storage');
      await advanceTime(0);
      // The second one waits: it has not reached the storage yet
      expect(world.gate.attempts).toHaveLength(1);
      world.gate.releaseNext();
      await until(() => world.gate.attempts.length === 2, 'second write reached the storage');
      world.gate.releaseNext();
      unwrap(await first);
      unwrap(await second);
      expect(world.gate.schemaWrites().map((text) => bendsIn(text))).toEqual([
        pointsAt(1),
        pointsAt(2),
      ]);
      expect(world.gate.maxActive).toBe(1);
      expect(bendsIn(await world.raw())).toEqual(pointsAt(2));
    });
  },
);

describe.each(['memory', 'disk'] as const)(
  'ошибка записи во время перетаскивания (%s)',
  (backend) => {
    it('упала запись посреди жеста: правки в памяти целы, статус «ошибка», диск не тронут; следующий шаг жеста пишет итог', async () => {
      const world = await setup(backend);
      const original = await world.raw();

      world.gate.failNext();

      world.drag(pointsAt(1));
      await advanceTime(AUTOSAVE_DELAY_MS);
      await until(() => world.persistence.status === 'error', 'error status');
      expect(world.persistence.lastError).toBeInstanceOf(ProjectOpError);
      expect((world.persistence.lastError as ProjectOpError).projectError.code).toBe('io');
      expect(world.store.getState().schema.layout.edges[EDGE]?.waypoints).toEqual(pointsAt(1));
      expect(world.store.getState().isDirty).toBe(true);
      expect(world.persistence.hasUnsavedChanges()).toBe(true);
      expect(await world.raw()).toBe(original);

      // The gesture goes on: the error is shown, steps are accepted, it stays one history entry
      world.drag(pointsAt(2));
      expect(world.persistence.status).toBe('error');
      expect(world.store.getState().schema.layout.edges[EDGE]?.waypoints).toEqual(pointsAt(2));
    });

    it('упала запись посреди жеста: следующий шаг пишет итог, и это одна запись истории', async () => {
      const world = await setup(backend);

      world.gate.failNext();
      world.drag(pointsAt(1));
      await advanceTime(AUTOSAVE_DELAY_MS);
      await until(() => world.persistence.status === 'error', 'error status');
      world.drag(pointsAt(2));
      await advanceTime(AUTOSAVE_DELAY_MS);
      await until(() => world.persistence.status === 'saved', 'recovered');
      expect(world.persistence.lastError).toBeNull();
      expect(bendsIn(await world.raw())).toEqual(pointsAt(2));
      expect(await world.raw()).toBe(serializeSchema(world.store.getState().schema));
      expect(world.gate.attempts).toHaveLength(2);

      world.store.getState().undo();
      expect(world.store.getState().schema.layout.edges[EDGE]?.waypoints).toEqual(pointsAt(0));
      expect(world.store.getState().canUndo).toBe(false);
    });

    it('упала запись, жест уже окончен: повтора само не будет, ошибка остаётся, save() пишет итог', async () => {
      const world = await setup(backend);
      const original = await world.raw();

      world.gate.failNext();
      world.drag(pointsAt(1));
      world.drag(pointsAt(2));
      await advanceTime(AUTOSAVE_DELAY_MS);
      await until(() => world.persistence.status === 'error', 'error status');
      expect(bendsIn(world.gate.attempts[0]!)).toEqual(pointsAt(2));

      await advanceTime(AUTOSAVE_DELAY_MS * 10);
      expect(world.gate.attempts).toHaveLength(1);
      expect(world.persistence.status).toBe('error');
      expect(world.store.getState().schema.layout.edges[EDGE]?.waypoints).toEqual(pointsAt(2));
      expect(await world.raw()).toBe(original);

      await world.persistence.save();
      expect(world.persistence.status).toBe('saved');
      expect(world.persistence.lastError).toBeNull();
      expect(bendsIn(await world.raw())).toEqual(pointsAt(2));
      expect(world.gate.attempts).toHaveLength(2);
    });

    it('первая запись падает, пока таймер правок жеста уже сработал: повтора после ошибки нет, следующий шаг жеста пишет итог', async () => {
      const world = await setup(backend);
      const original = await world.raw();

      world.gate.isHolding = true;
      world.drag(pointsAt(1));
      await advanceTime(AUTOSAVE_DELAY_MS);
      await until(() => world.gate.attempts.length === 1, 'write 1 reached the storage');
      world.drag(pointsAt(2));
      await advanceTime(AUTOSAVE_DELAY_MS); // The timer fired during the write: a repeat is scheduled

      world.gate.releaseNext(true);
      await until(() => world.persistence.status === 'error', 'error status');
      await advanceTime(AUTOSAVE_DELAY_MS * 3);
      // No repeat after a failure; the edit P(2) is whole in memory and not on disk
      expect(world.gate.attempts).toHaveLength(1);
      expect(world.store.getState().schema.layout.edges[EDGE]?.waypoints).toEqual(pointsAt(2));
      expect(await world.raw()).toBe(original);
      expect(world.persistence.hasUnsavedChanges()).toBe(true);

      world.drag(pointsAt(3));
      await advanceTime(AUTOSAVE_DELAY_MS);
      await until(() => world.gate.attempts.length === 2, 'write 2 reached the storage');
      expect(bendsIn(world.gate.attempts[1]!)).toEqual(pointsAt(3));
      world.gate.releaseNext();
      await until(() => world.persistence.status === 'saved', 'saved');
      expect(bendsIn(await world.raw())).toEqual(pointsAt(3));
      expect(world.gate.maxActive).toBe(1);
      // The queue did not stall after the error
      expect(world.gate.schemaWrites().map((text) => bendsIn(text))).toEqual([pointsAt(3)]);
    });

    it('при закрытии окна во время ошибки итог жеста не теряется молча: результат с ошибкой, правка остаётся несохранённой', async () => {
      const world = await setup(backend);

      world.gate.failNext();
      world.drag(pointsAt(1));
      world.drag(pointsAt(2));
      const closed = await world.persistence.close();

      expect(closed.ok).toBe(false);

      if (!closed.ok) {
        expect(closed.error).toBeInstanceOf(ProjectOpError);
      }

      expect(world.persistence.status).toBe('error');
      expect(world.persistence.hasUnsavedChanges()).toBe(true);
      expect(world.store.getState().schema.layout.edges[EDGE]?.waypoints).toEqual(pointsAt(2));
    });

    it('контроль: без отказа та же серия не даёт ошибки и пишет итог', async () => {
      const world = await setup(backend);

      world.drag(pointsAt(1));
      world.drag(pointsAt(2));
      await advanceTime(AUTOSAVE_DELAY_MS);
      await until(() => world.persistence.status === 'saved', 'saved');
      expect(world.persistence.lastError).toBeNull();
      expect(bendsIn(await world.raw())).toEqual(pointsAt(2));
    });
  },
);
