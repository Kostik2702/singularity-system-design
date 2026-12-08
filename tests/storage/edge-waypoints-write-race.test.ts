// @vitest-environment node
// SSD-175: автосохранение изломов связи сверх базового набора — смена жеста, отмена во время записи, отказ записи
// project.json, отклонённая команда, отказ повторной записи, чтение проекта во время записи.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createEditorStore, MERGE_WINDOW_MS } from '../../src/editor/core/store';
import { AUTOSAVE_DELAY_MS, createPersistence } from '../../src/editor/persistence';
import type { StorageAdapter, StorageEntry } from '../../src/storage/adapter';
import { StorageError } from '../../src/storage/errors';
import { serializeSchema } from '../../src/storage/serialization';
import { createProject, createSchema, loadSchema, saveSchema } from '../../src/storage/projects';
import type { ProjectResult } from '../../src/storage/projects';
import { mustParseSchema, readFixture } from '../format/support';
import { CLOCK_1, createBackend, type Backend } from './support';

type Pt = { x: number; y: number };
const FIXTURE = readFixture('good', 'edge-waypoints.schema.json');
const EDGE = 'e_1';
const P = (i: number): Pt[] => [
  { x: 200, y: 0 },
  { x: 200 + 10 * i, y: -150.5 + i },
  { x: 0.1 + 0.2, y: 1e-7 },
];
const must = <T>(r: ProjectResult<T>): T => {
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  return r.value;
};

class Gate implements StorageAdapter {
  schemaAttempts: string[] = [];
  manifestAttempts = 0;
  active = 0;
  maxActive = 0;
  holding = false;
  failSchema = 0;
  failManifest = 0;
  waiting: { go: () => void; no: () => void }[] = [];
  schemaPath = '';
  constructor(private inner: StorageAdapter) {}
  readText(p: string) {
    return this.inner.readText(p);
  }
  async writeText(p: string, t: string) {
    this.active += 1;
    this.maxActive = Math.max(this.maxActive, this.active);
    try {
      if (p === this.schemaPath) {
        this.schemaAttempts.push(t);
        if (this.failSchema > 0) {
          this.failSchema -= 1;
          throw new StorageError('io', 'inj schema', { path: p });
        }
        if (this.holding)
          await new Promise<void>((go, no) =>
            this.waiting.push({
              go,
              no: () => no(new StorageError('io', 'inj held', { path: p })),
            }),
          );
      } else if (p.endsWith('project.json')) {
        this.manifestAttempts += 1;
        if (this.failManifest > 0) {
          this.failManifest -= 1;
          throw new StorageError('io', 'inj manifest', { path: p });
        }
      }
      await this.inner.writeText(p, t);
    } finally {
      this.active -= 1;
    }
  }
  writeBytes(p: string, b: Uint8Array) {
    return this.inner.writeBytes(p, b);
  }
  exists(p: string) {
    return this.inner.exists(p);
  }
  list(d: string): Promise<StorageEntry[]> {
    return this.inner.list(d);
  }
  mkdir(d: string) {
    return this.inner.mkdir(d);
  }
  remove(p: string) {
    return this.inner.remove(p);
  }
  join(...parts: string[]) {
    return this.inner.join(...parts);
  }
  release(fail = false) {
    const w = this.waiting.shift();
    if (!w) throw new Error('nothing held');
    if (fail) w.no();
    else w.go();
  }
}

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
    if (Date.now() > end) throw new Error(`timeout: ${what}`);
    await new Promise<void>((r) => setImmediate(r));
  }
}
const bends = (t: string, id = EDGE) =>
  (JSON.parse(t) as { layout: { edges: Record<string, { waypoints: unknown }> } }).layout.edges[id]!
    .waypoints;

async function setup(name: 'memory' | 'disk') {
  let gate!: Gate;
  const b = await createBackend(name, (inner) => (gate = new Gate(inner)));
  opened.push(b);
  const root = gate.join(b.root, 'projects');
  let project = must(await createProject(gate, root, 'P', CLOCK_1));
  const created = must(await createSchema(gate, project, 'S', CLOCK_1));
  const seeded = { ...mustParseSchema(FIXTURE), id: created.schema.id };
  project = must(await saveSchema(gate, created.project, seeded, CLOCK_1));
  const schemaPath = gate.join(project.dir, project.manifest.schemas[0]!.file);
  const loaded = must(await loadSchema(gate, project, seeded.id));
  const clock = { t: 1_000_000 };
  const store = createEditorStore(loaded, { now: () => clock.t });
  const persistence = createPersistence({
    store,
    save: async (schema) => {
      const r = await saveSchema(gate, project, schema, CLOCK_1);
      if (!r.ok) throw new Error(`save failed: ${r.error.code}`);
      project = r.value;
    },
    getAutosave: () => true,
  });
  gate.schemaPath = schemaPath;
  gate.schemaAttempts = [];
  gate.manifestAttempts = 0;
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
      await until(() => w.gate.schemaAttempts.length === 1, 'w1');
      w.drag(P(2), 'g1');
      w.drag(P(3), 'g2'); // новый жест = новый шаг
      await tick(AUTOSAVE_DELAY_MS);
      w.gate.release();
      await until(() => w.gate.schemaAttempts.length === 2, 'w2');
      expect(bends(w.gate.schemaAttempts[1]!)).toEqual(P(3));
      w.gate.release();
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
      await until(() => w.gate.schemaAttempts.length === 1, 'w1');
      w.store.getState().undo();
      expect(w.store.getState().schema.layout.edges[EDGE]?.waypoints).toEqual(P(0));
      w.gate.release();
      await tick(AUTOSAVE_DELAY_MS);
      await until(() => w.gate.schemaAttempts.length === 2, 'w2 (stale disk fix)');
      expect(bends(w.gate.schemaAttempts[1]!)).toEqual(P(0));
      w.gate.release();
      await until(() => w.persistence.status === 'saved', 'saved');
      expect(await w.raw()).toBe(original);
      expect(w.persistence.hasUnsavedChanges()).toBe(false);
    });

    it('отказ записи project.json посреди жеста: изломы в памяти целы, статус error, схема на диске новая, следующий шаг восстанавливает', async () => {
      const w = await setup(backend);
      w.gate.failManifest = 1;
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
      const attempts = w.gate.schemaAttempts.length;
      const bad = [
        w.drag([{ x: Number.NaN, y: 0 }]),
        w.drag([{ x: 1, y: Number.POSITIVE_INFINITY }]),
        w.store
          .getState()
          .dispatch({ type: 'setEdgeWaypoints', id: 'nope', waypoints: [] }, { gesture: 'g1' }),
      ];
      for (const r of bad) expect(r.ok).toBe(false);
      expect(w.store.getState().schema).toBe(before);
      expect(w.store.getState().isDirty).toBe(false);
      await tick(AUTOSAVE_DELAY_MS * 5);
      expect(w.gate.schemaAttempts).toHaveLength(attempts);
      expect(w.persistence.status).toBe('saved');
    });

    it('падает повторная запись (вторая), пока в памяти уже третий шаг: правка цела, следующий шаг пишет итог', async () => {
      const w = await setup(backend);
      w.gate.holding = true;
      w.drag(P(1));
      await tick(AUTOSAVE_DELAY_MS);
      await until(() => w.gate.schemaAttempts.length === 1, 'w1');
      w.drag(P(2));
      await tick(AUTOSAVE_DELAY_MS);
      w.gate.release();
      await until(() => w.gate.schemaAttempts.length === 2, 'w2');
      w.drag(P(3));
      w.gate.release(true); // вторая запись падает
      await until(() => w.persistence.status === 'error', 'error');
      expect(bends(await w.raw())).toEqual(P(1));
      expect(w.store.getState().schema.layout.edges[EDGE]?.waypoints).toEqual(P(3));
      expect(w.persistence.hasUnsavedChanges()).toBe(true);
      w.drag(P(4));
      await tick(AUTOSAVE_DELAY_MS);
      await until(() => w.gate.schemaAttempts.length === 3, 'w3');
      expect(bends(w.gate.schemaAttempts[2]!)).toEqual(P(4));
      w.gate.release();
      await until(() => w.persistence.status === 'saved', 'saved');
      expect(bends(await w.raw())).toEqual(P(4));
      expect(w.gate.maxActive).toBe(1);
    });

    it('чтение проекта во время записи ждёт её и видит итог, а не старое', async () => {
      const w = await setup(backend);
      w.gate.holding = true;
      w.drag(P(1));
      await tick(AUTOSAVE_DELAY_MS);
      await until(() => w.gate.schemaAttempts.length === 1, 'w1');
      let read: Pt[] | null = null;
      const reading = loadSchema(w.gate, w.project, w.seeded.id).then((r) => {
        read = must(r).layout.edges[EDGE]!.waypoints;
      });
      await tick(0);
      await new Promise<void>((r) => setImmediate(r));
      expect(read).toBeNull();
      w.gate.release();
      await reading;
      expect(read).toEqual(P(1));
    });
  },
);
