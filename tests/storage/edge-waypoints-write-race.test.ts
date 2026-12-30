// @vitest-environment node
// SSD-175: автосохранение изломов связи сверх базового набора — смена жеста, отмена во время записи, отказ записи
// project.json, отклонённая команда, отказ повторной записи, чтение проекта во время записи.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createEditorStore, MERGE_WINDOW_MS } from '@/editor/core/store';
import { AUTOSAVE_DELAY_MS, createPersistence } from '@/editor/persistence';
import { serializeSchema } from '@/storage/serialization';
import { createProject, createSchema, loadSchema, saveSchema } from '@/storage/projects';
import { unwrap } from '@/storage/testing/results';
import { mustParseSchema, readFixture } from '@tests/format/support';
import { CLOCK_1, createBackend, SchemaWriteGate, type Backend } from './support';

type Pt = { x: number; y: number };
const FIXTURE = readFixture('good', 'edge-waypoints.schema.json');
const EDGE = 'e_1';
const P = (i: number): Pt[] => [
  { x: 200, y: 0 },
  { x: 200 + 10 * i, y: -150.5 + i },
  { x: 0.1 + 0.2, y: 1e-7 },
];
const opened: Backend[] = [];

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
});
afterEach(async () => {
  vi.useRealTimers();
  await Promise.all(opened.splice(0).map((b) => b.cleanup()));
});
const tick = (ms: number) => vi.advanceTimersByTimeAsync(ms);

async function until(c: () => boolean, what: string) {
  const end = Date.now() + 5000;

  while (!c()) {
    if (Date.now() > end) {
      throw new Error(`timeout: ${what}`);
    }

    await new Promise<void>((r) => setImmediate(r));
  }
}

const bends = (t: string, id = EDGE) =>
  (JSON.parse(t) as { layout: { edges: Record<string, { waypoints: unknown }> } }).layout.edges[id]!
    .waypoints;

async function setup(name: 'memory' | 'disk') {
  let gate!: SchemaWriteGate;
  const b = await createBackend(name, (inner) => (gate = new SchemaWriteGate(inner)));

  opened.push(b);
  const root = gate.join(b.root, 'projects');
  let project = unwrap(await createProject(gate, { root, name: 'P' }, CLOCK_1));
  const created = unwrap(await createSchema({ adapter: gate, project }, 'S', CLOCK_1));
  const seeded = { ...mustParseSchema(FIXTURE), id: created.schema.id };

  project = unwrap(await saveSchema({ adapter: gate, project: created.project }, seeded, CLOCK_1));
  const schemaPath = gate.join(project.dir, project.manifest.schemas[0]!.file);
  const loaded = unwrap(await loadSchema(gate, project, seeded.id));
  const clock = { t: 1_000_000 };
  const store = createEditorStore(loaded, { now: () => clock.t });
  const persistence = createPersistence({
    store,
    saveSchema: async (schema) => {
      const r = await saveSchema({ adapter: gate, project }, schema, CLOCK_1);

      if (!r.ok) {
        throw new Error(`save failed: ${r.error.code}`);
      }

      project = r.value;
    },
    // документ контрактов в этих сценариях не открывается (фаза unloaded): писать нечего, запись не вызывается
    saveContracts: () => Promise.resolve(),
    isAutosaveOn: () => true,
  });

  gate.watch(schemaPath);
  gate.attempts = [];
  gate.maxActive = 0;
  const drag = (points: Pt[], gesture = 'g1') => {
    clock.t += MERGE_WINDOW_MS * 3;

    return store
      .getState()
      .dispatch({ type: 'setEdgeWaypoints', id: EDGE, waypoints: points }, { gesture });
  };

  return {
    b,
    gate,
    store,
    persistence,
    drag,
    schemaPath,
    seeded,
    raw: () => b.readRaw(schemaPath),
    get project() {
      return project;
    },
  };
}

describe.each(['memory', 'disk'] as const)(
  'SSD-175: запись изломов в крайних сценариях (%s)',
  (backend) => {
    it('два жеста подряд, запись первого ещё идёт: итог второго на диске, порядок записей не нарушен, два шага истории', async () => {
      const w = await setup(backend);
      const original = await w.raw();

      w.gate.holding = true;
      w.drag(P(1), 'g1');
      await tick(AUTOSAVE_DELAY_MS);
      await until(() => w.gate.attempts.length === 1, 'w1');
      w.drag(P(2), 'g1');
      w.drag(P(3), 'g2'); // новый жест = новый шаг
      await tick(AUTOSAVE_DELAY_MS);
      w.gate.releaseNext();
      await until(() => w.gate.attempts.length === 2, 'w2');
      expect(bends(w.gate.attempts[1]!)).toEqual(P(3));
      w.gate.releaseNext();
      await until(() => w.persistence.status === 'saved', 'saved');
      expect(bends(await w.raw())).toEqual(P(3));
      expect(w.gate.maxActive).toBe(1);
      w.gate.holding = false;
      w.store.getState().undo();
      expect(w.store.getState().schema.layout.edges[EDGE]?.waypoints).toEqual(P(2));
      expect(w.store.getState().canUndo).toBe(true);
      w.store.getState().undo();
      expect(w.store.getState().schema.layout.edges[EDGE]?.waypoints).toEqual(P(0));
      expect(w.store.getState().canUndo).toBe(false);
      await tick(AUTOSAVE_DELAY_MS);
      await until(() => w.persistence.status === 'saved', 'saved after undo');
      expect(await w.raw()).toBe(original);
    });

    it('отмена посреди записи (хранилище выглядит чистым): на диск всё равно уходит состояние до жеста', async () => {
      const w = await setup(backend);
      const original = await w.raw();

      w.gate.holding = true;
      w.drag(P(1));
      await tick(AUTOSAVE_DELAY_MS);
      await until(() => w.gate.attempts.length === 1, 'w1');
      w.store.getState().undo();
      expect(w.store.getState().schema.layout.edges[EDGE]?.waypoints).toEqual(P(0));
      w.gate.releaseNext();
      await tick(AUTOSAVE_DELAY_MS);
      await until(() => w.gate.attempts.length === 2, 'w2 (stale disk fix)');
      expect(bends(w.gate.attempts[1]!)).toEqual(P(0));
      w.gate.releaseNext();
      await until(() => w.persistence.status === 'saved', 'saved');
      expect(await w.raw()).toBe(original);
      expect(w.persistence.hasUnsavedChanges()).toBe(false);
    });

    it('отказ записи project.json посреди жеста: изломы в памяти целы, статус error, схема на диске новая, следующий шаг восстанавливает', async () => {
      const w = await setup(backend);

      w.gate.failOn('writeText', { match: (p) => p.endsWith('project.json') });
      w.drag(P(1));
      await tick(AUTOSAVE_DELAY_MS);
      await until(() => w.persistence.status === 'error', 'error');
      expect(w.store.getState().schema.layout.edges[EDGE]?.waypoints).toEqual(P(1));
      expect(w.persistence.hasUnsavedChanges()).toBe(true);
      expect(bends(await w.raw())).toEqual(P(1)); // схема записана до отказа манифеста
      w.drag(P(2));
      await tick(AUTOSAVE_DELAY_MS);
      await until(() => w.persistence.status === 'saved', 'recovered');
      expect(bends(await w.raw())).toEqual(P(2));
      expect(await w.raw()).toBe(serializeSchema(w.store.getState().schema));
      expect(w.persistence.lastError).toBeNull();
    });

    it('отклонённая команда (NaN, бесконечность, нет связи) посреди жеста: ничего не меняется и ничего не пишется', async () => {
      const w = await setup(backend);

      w.drag(P(1));
      await tick(AUTOSAVE_DELAY_MS);
      await until(() => w.persistence.status === 'saved', 'saved');
      const before = w.store.getState().schema;
      const attempts = w.gate.attempts.length;
      const bad = [
        w.drag([{ x: Number.NaN, y: 0 }]),
        w.drag([{ x: 1, y: Number.POSITIVE_INFINITY }]),
        w.store
          .getState()
          .dispatch({ type: 'setEdgeWaypoints', id: 'nope', waypoints: [] }, { gesture: 'g1' }),
      ];

      for (const r of bad) {
        expect(r.ok).toBe(false);
      }

      expect(w.store.getState().schema).toBe(before);
      expect(w.store.getState().isDirty).toBe(false);
      await tick(AUTOSAVE_DELAY_MS * 5);
      expect(w.gate.attempts).toHaveLength(attempts);
      expect(w.persistence.status).toBe('saved');
    });

    it('падает повторная запись (вторая), пока в памяти уже третий шаг: правка цела, следующий шаг пишет итог', async () => {
      const w = await setup(backend);

      w.gate.holding = true;
      w.drag(P(1));
      await tick(AUTOSAVE_DELAY_MS);
      await until(() => w.gate.attempts.length === 1, 'w1');
      w.drag(P(2));
      await tick(AUTOSAVE_DELAY_MS);
      w.gate.releaseNext();
      await until(() => w.gate.attempts.length === 2, 'w2');
      w.drag(P(3));
      w.gate.releaseNext(true); // вторая запись падает
      await until(() => w.persistence.status === 'error', 'error');
      expect(bends(await w.raw())).toEqual(P(1));
      expect(w.store.getState().schema.layout.edges[EDGE]?.waypoints).toEqual(P(3));
      expect(w.persistence.hasUnsavedChanges()).toBe(true);
      w.drag(P(4));
      await tick(AUTOSAVE_DELAY_MS);
      await until(() => w.gate.attempts.length === 3, 'w3');
      expect(bends(w.gate.attempts[2]!)).toEqual(P(4));
      w.gate.releaseNext();
      await until(() => w.persistence.status === 'saved', 'saved');
      expect(bends(await w.raw())).toEqual(P(4));
      expect(w.gate.maxActive).toBe(1);
    });

    it('чтение проекта во время записи ждёт её и видит итог, а не старое', async () => {
      const w = await setup(backend);

      w.gate.holding = true;
      w.drag(P(1));
      await tick(AUTOSAVE_DELAY_MS);
      await until(() => w.gate.attempts.length === 1, 'w1');
      let read: Pt[] | null = null;
      const reading = loadSchema(w.gate, w.project, w.seeded.id).then((r) => {
        read = unwrap(r).layout.edges[EDGE]!.waypoints;
      });

      await tick(0);
      await new Promise<void>((r) => setImmediate(r));
      expect(read).toBeNull();
      w.gate.releaseNext();
      await reading;
      expect(read).toEqual(P(1));
    });
  },
);
