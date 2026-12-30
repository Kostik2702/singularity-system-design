// @vitest-environment node
// SSD-175: автосохранение во время перетаскивания излома связи идёт через очередь записи проекта (SSD-147)
// и ничего не теряет. Холста с ручками ещё нет (SSD-174): «перетаскивание» — серия команд
// setEdgeWaypoints с одним gesture. Настоящие createEditorStore + createPersistence + saveSchema/loadSchema
// на хранилище в памяти и на диске; запись схемы удерживает и роняет по команде теста (SchemaWriteGate), таймеры
// автосохранения фальшивые. Ожидания написаны руками: какие состояния ушли на диск и в каком порядке.
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Persistence } from '@/common/types/editor/persistence';
import type { EditorStore } from '@/common/types/editor/store';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import type { Project } from '@/common/types/storage/project';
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
import { CLOCK_1, createBackend, leftoverTempDirs, SchemaWriteGate, type Backend } from './support';

type Point = { x: number; y: number };
type Doc = Record<string, unknown>;

const FIXTURE = readFixture('good', 'edge-waypoints.schema.json');
const EDGE = 'e_1';
const W0: Point = { x: 200, y: 0 };
const W2: Point = { x: 0.1 + 0.2, y: 1e-7 };
/** Состояние излома после i-го шага перетаскивания средней ручки; P(0) — как в файле. */
const P = (i: number): Point[] => [W0, { x: 200 + 10 * i, y: -150.5 + i }, W2];

const opened: Backend[] = [];

afterEach(async () => {
  vi.useRealTimers();
  await Promise.all(opened.splice(0).map((b) => b.cleanup()));
});
afterAll(() => {
  expect(leftoverTempDirs()).toEqual([]);
});

beforeEach(() => {
  // только таймеры автосохранения: ввод-вывод диска и очереди идут в настоящем времени
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
});

/** Ждёт условия настоящим временем (диск отвечает не сразу); не бесконечно. */
async function until(condition: () => boolean, what: string): Promise<void> {
  const deadline = Date.now() + 5000;

  while (!condition()) {
    if (Date.now() > deadline) {
      throw new Error(`timed out waiting for: ${what}`);
    }

    await new Promise<void>((resolve) => setImmediate(resolve));
  }
}

const tick = (ms: number) => vi.advanceTimersByTimeAsync(ms);

interface World {
  b: Backend;
  gate: SchemaWriteGate;
  project: Project;
  schemaId: string;
  schemaPath: string;
  store: EditorStore;
  persistence: Persistence;
  clock: { t: number };
  /** Один шаг перетаскивания: пауза дольше окна слияния правок, затем setEdgeWaypoints того же жеста. */
  drag(points: Point[], gesture?: string): void;
  /** Текст файла схемы, прочитанный прямо из хранилища, мимо продукта. */
  raw(): Promise<string>;
}

async function setup(name: 'memory' | 'disk'): Promise<World> {
  let gate!: SchemaWriteGate;
  const b = await createBackend(name, (inner) => (gate = new SchemaWriteGate(inner)));

  opened.push(b);
  const root = gate.join(b.root, 'projects');
  let project = unwrap(await createProject(gate, { root, name: 'Chat' }, CLOCK_1));
  const created = unwrap(await createSchema({ adapter: gate, project }, 'Sheet', CLOCK_1));
  // файл с изломами и незнакомыми полями записи layout.edges кладём на место схемы проекта
  const seeded: SchemaFile = { ...mustParseSchema(FIXTURE), id: created.schema.id };

  project = unwrap(await saveSchema({ adapter: gate, project: created.project }, seeded, CLOCK_1));
  const schemaPath = gate.join(project.dir, project.manifest.schemas[0]!.file);
  const loaded = unwrap(await loadSchema(gate, project, seeded.id));

  const clock = { t: 1_000_000 };
  const store = createEditorStore(loaded, { now: () => clock.t });
  const persistence = createPersistence({
    store,
    // как в use-editor-session: отказ репозитория становится ошибкой записи
    saveSchema: async (schema) => {
      const result = await saveSchema({ adapter: gate, project }, schema, CLOCK_1);

      if (!result.ok) {
        throw new ProjectOpError(result.error);
      }

      project = result.value;
    },
    // документ контрактов в этих сценариях не открывается (фаза unloaded): писать нечего, запись не вызывается
    saveContracts: () => Promise.resolve(),
    isAutosaveOn: () => true,
  });

  gate.watch(schemaPath);
  gate.attempts = [];
  gate.done = [];
  gate.maxActive = 0;

  return {
    b,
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
      clock.t += MERGE_WINDOW_MS * 3;
      const result = store
        .getState()
        .dispatch({ type: 'setEdgeWaypoints', id: EDGE, waypoints: points }, { gesture });

      expect(result).toEqual({ ok: true });
    },
    raw: () => b.readRaw(schemaPath),
  };
}

const bendsIn = (text: string, id = EDGE): unknown =>
  ((JSON.parse(text) as Doc).layout as { edges: Record<string, Doc> }).edges[id]!.waypoints;

/** Всё, что в файле не изломы связи e_1: должно пройти через автосохранения без потерь. */
function withoutDraggedBends(text: string): unknown {
  const doc = JSON.parse(text) as Doc;
  const edges = (doc.layout as { edges: Record<string, Doc> }).edges;
  const rest = { ...edges[EDGE]! };

  delete rest.waypoints;

  return { ...doc, layout: { ...(doc.layout as Doc), edges: { ...edges, [EDGE]: rest } } };
}

describe.each(['memory', 'disk'] as const)(
  'перетаскивание излома и автосохранение (%s)',
  (backend) => {
    it('исходный файл: записи схемы на диске нет до первой правки, байты как в эталоне', async () => {
      const w = await setup(backend);

      expect(await w.raw()).toBe(serializeSchema(w.store.getState().schema));
      expect(bendsIn(await w.raw())).toEqual(P(0));
      await tick(AUTOSAVE_DELAY_MS * 5);
      expect(w.gate.attempts).toEqual([]);
      expect(w.persistence.status).toBe('saved');
    });

    it('автосохранение срабатывает посреди жеста дважды: записи идут по одной, в порядке, последняя = итог жеста', async () => {
      const w = await setup(backend);
      const original = await w.raw();

      w.gate.holding = true;

      w.drag(P(1));
      await tick(AUTOSAVE_DELAY_MS);
      await until(() => w.gate.attempts.length === 1, 'write 1 reached the storage');
      expect(w.persistence.status).toBe('saving');
      expect(bendsIn(w.gate.attempts[0]!)).toEqual(P(1));
      // удержанная запись ещё не на диске
      expect(await w.raw()).toBe(original);

      w.drag(P(2));
      await tick(500);
      w.drag(P(3));
      await tick(AUTOSAVE_DELAY_MS); // таймер сработал, пока идёт запись 1: повтор по окончании
      expect(w.gate.attempts).toHaveLength(1);
      expect(w.gate.held()).toBe(1);

      w.gate.releaseNext();
      await until(() => w.gate.attempts.length === 2, 'write 2 (repeat) reached the storage');
      expect(bendsIn(w.gate.attempts[1]!)).toEqual(P(3));
      // запись 1 закончилась и лежит на диске, запись 2 ещё нет
      expect(bendsIn(await w.raw())).toEqual(P(1));

      w.drag(P(4));
      w.drag(P(5));
      await tick(AUTOSAVE_DELAY_MS);
      expect(w.gate.attempts).toHaveLength(2);

      w.gate.releaseNext();
      await until(() => w.gate.attempts.length === 3, 'write 3 reached the storage');
      expect(bendsIn(w.gate.attempts[2]!)).toEqual(P(5));
      expect(bendsIn(await w.raw())).toEqual(P(3));
      expect(w.persistence.status).toBe('saving');

      w.gate.releaseNext();
      await until(() => w.persistence.status === 'saved', 'saved');

      // ни одна запись не потеряна, не обогнана более старой, не шла параллельно с другой
      expect(w.gate.schemaWrites().map((t) => bendsIn(t))).toEqual([P(1), P(3), P(5)]);
      expect(w.gate.maxActive).toBe(1);
      const finalText = await w.raw();

      expect(bendsIn(finalText)).toEqual(P(5));
      expect(finalText).toBe(serializeSchema(w.store.getState().schema));
      expect(w.store.getState().isDirty).toBe(false);
      expect(w.persistence.hasUnsavedChanges()).toBe(false);
      expect(w.persistence.lastError).toBeNull();
      await tick(AUTOSAVE_DELAY_MS * 10);
      expect(w.gate.attempts).toHaveLength(3);

      // всё остальное в файле, включая незнакомые поля записи связи и соседних связей, прошло без потерь
      expect(withoutDraggedBends(finalText)).toEqual(withoutDraggedBends(original));

      for (const id of ['e_2', 'e_3', 'e_4']) {
        expect(bendsIn(finalText, id)).toEqual(bendsIn(original, id));
      }
    });

    it('перезапуск: новая загрузка из того же хранилища показывает итоговые изломы и те же байты', async () => {
      const w = await setup(backend);

      w.drag(P(1));
      await tick(AUTOSAVE_DELAY_MS);
      await until(() => w.persistence.status === 'saved', 'first autosave');
      w.drag(P(2));
      w.drag(P(3));
      await tick(AUTOSAVE_DELAY_MS);
      await until(() => w.persistence.status === 'saved', 'second autosave');
      w.persistence.dispose();

      const reopened = unwrap(await openProject(w.gate, w.project.dir));
      const schema = unwrap(await loadSchema(w.gate, reopened, w.schemaId));

      expect(schema.layout.edges[EDGE]?.waypoints).toEqual(P(3));
      expect(schema).toEqual(w.store.getState().schema);
      expect(serializeSchema(schema)).toBe(await w.raw());
      // незнакомые поля записи пережили запись и чтение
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
      const w = await setup(backend);
      const original = await w.raw();

      w.drag(P(1));
      await tick(AUTOSAVE_DELAY_MS);
      await until(() => w.persistence.status === 'saved', 'autosave mid-gesture');
      w.drag(P(2));
      await tick(AUTOSAVE_DELAY_MS);
      await until(() => w.persistence.status === 'saved', 'autosave at the end');
      expect(bendsIn(await w.raw())).toEqual(P(2));

      w.store.getState().undo();
      expect(w.store.getState().schema.layout.edges[EDGE]?.waypoints).toEqual(P(0));
      expect(w.store.getState().canUndo).toBe(false);
      expect(w.persistence.status).toBe('dirty');
      await tick(AUTOSAVE_DELAY_MS);
      await until(() => w.persistence.status === 'saved', 'autosave of the undo');
      expect(await w.raw()).toBe(original);
    });

    it('жест окончен, пока пишется первая запись: на диск уходит итог, а не «сохранено» для старого', async () => {
      const w = await setup(backend);

      w.gate.holding = true;
      w.drag(P(1));
      await tick(AUTOSAVE_DELAY_MS);
      await until(() => w.gate.attempts.length === 1, 'write 1 reached the storage');
      w.drag(P(2)); // последний шаг жеста, «отпускание»

      w.gate.releaseNext();
      await until(
        () => w.persistence.status === 'dirty',
        'write 1 ended, the end of the drag is not on disk',
      );
      expect(bendsIn(await w.raw())).toEqual(P(1));
      // нельзя считать итог сохранённым: на диске P(1), в памяти P(2)
      expect(w.store.getState().isDirty).toBe(true);
      expect(w.persistence.hasUnsavedChanges()).toBe(true);
      expect(w.gate.attempts).toHaveLength(1);

      await tick(AUTOSAVE_DELAY_MS);
      await until(() => w.gate.attempts.length === 2, 'write 2 reached the storage');
      expect(bendsIn(w.gate.attempts[1]!)).toEqual(P(2));
      w.gate.releaseNext();
      await until(() => w.persistence.status === 'saved', 'saved');
      expect(w.gate.schemaWrites().map((t) => bendsIn(t))).toEqual([P(1), P(2)]);
      expect(bendsIn(await w.raw())).toEqual(P(2));
      expect(w.gate.maxActive).toBe(1);
    });

    it('save() посреди жеста при идущей записи не открывает вторую: ждёт и пишет итог один раз', async () => {
      const w = await setup(backend);

      w.gate.holding = true;
      w.drag(P(1));
      await tick(AUTOSAVE_DELAY_MS);
      await until(() => w.gate.attempts.length === 1, 'write 1 reached the storage');
      w.drag(P(2));

      let finished = false;
      const saving = w.persistence.save().then(() => {
        finished = true;
      });

      await tick(0);
      expect(w.gate.attempts).toHaveLength(1);
      expect(finished).toBe(false);

      w.gate.releaseNext();
      await until(() => w.gate.attempts.length === 2, 'write 2 reached the storage');
      expect(bendsIn(w.gate.attempts[1]!)).toEqual(P(2));
      expect(finished).toBe(false);
      w.gate.releaseNext();
      await saving;
      expect(w.persistence.status).toBe('saved');
      expect(bendsIn(await w.raw())).toEqual(P(2));
      // таймер правки P(2) ничего не пишет второй раз
      await tick(AUTOSAVE_DELAY_MS * 10);
      expect(w.gate.attempts).toHaveLength(2);
      expect(w.gate.maxActive).toBe(1);
    });

    it('окно закрывают посреди перетаскивания: close() доводит запись до итога жеста', async () => {
      const w = await setup(backend);

      w.gate.holding = true;
      w.drag(P(1));
      await tick(AUTOSAVE_DELAY_MS);
      await until(() => w.gate.attempts.length === 1, 'write 1 reached the storage');
      w.drag(P(2));
      w.drag(P(3));

      const closing = w.persistence.close();

      w.gate.releaseNext();
      await until(() => w.gate.attempts.length === 2, 'final write reached the storage');
      expect(bendsIn(w.gate.attempts[1]!)).toEqual(P(3));
      w.gate.releaseNext();
      expect(await closing).toEqual({ ok: true });
      expect(bendsIn(await w.raw())).toEqual(P(3));
      expect(w.gate.maxActive).toBe(1);
    });

    it('очередь проекта: две записи подряд без persistence идут по одной, последняя побеждает', async () => {
      const w = await setup(backend);
      const base = w.store.getState().schema;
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

      w.gate.holding = true;
      const first = saveSchema({ adapter: w.gate, project: w.project }, at(P(1)), CLOCK_1);
      const second = saveSchema({ adapter: w.gate, project: w.project }, at(P(2)), CLOCK_1);

      await until(() => w.gate.attempts.length === 1, 'first write reached the storage');
      await tick(0);
      // вторая ждёт: к хранилищу ещё не дошла
      expect(w.gate.attempts).toHaveLength(1);
      w.gate.releaseNext();
      await until(() => w.gate.attempts.length === 2, 'second write reached the storage');
      w.gate.releaseNext();
      unwrap(await first);
      unwrap(await second);
      expect(w.gate.schemaWrites().map((t) => bendsIn(t))).toEqual([P(1), P(2)]);
      expect(w.gate.maxActive).toBe(1);
      expect(bendsIn(await w.raw())).toEqual(P(2));
    });
  },
);

describe.each(['memory', 'disk'] as const)(
  'ошибка записи во время перетаскивания (%s)',
  (backend) => {
    it('упала запись посреди жеста: правки в памяти целы, статус «ошибка», диск не тронут; следующий шаг жеста пишет итог', async () => {
      const w = await setup(backend);
      const original = await w.raw();

      w.gate.failNext();

      w.drag(P(1));
      await tick(AUTOSAVE_DELAY_MS);
      await until(() => w.persistence.status === 'error', 'error status');
      expect(w.persistence.lastError).toBeInstanceOf(ProjectOpError);
      expect((w.persistence.lastError as ProjectOpError).projectError.code).toBe('io');
      expect(w.store.getState().schema.layout.edges[EDGE]?.waypoints).toEqual(P(1));
      expect(w.store.getState().isDirty).toBe(true);
      expect(w.persistence.hasUnsavedChanges()).toBe(true);
      expect(await w.raw()).toBe(original);

      // жест продолжается: ошибка видна, шаги принимаются, та же запись истории
      w.drag(P(2));
      expect(w.persistence.status).toBe('error');
      expect(w.store.getState().schema.layout.edges[EDGE]?.waypoints).toEqual(P(2));
      await tick(AUTOSAVE_DELAY_MS);
      await until(() => w.persistence.status === 'saved', 'recovered');
      expect(w.persistence.lastError).toBeNull();
      expect(bendsIn(await w.raw())).toEqual(P(2));
      expect(await w.raw()).toBe(serializeSchema(w.store.getState().schema));
      expect(w.gate.attempts).toHaveLength(2);

      w.store.getState().undo();
      expect(w.store.getState().schema.layout.edges[EDGE]?.waypoints).toEqual(P(0));
      expect(w.store.getState().canUndo).toBe(false);
    });

    it('упала запись, жест уже окончен: повтора само не будет, ошибка остаётся, save() пишет итог', async () => {
      const w = await setup(backend);
      const original = await w.raw();

      w.gate.failNext();
      w.drag(P(1));
      w.drag(P(2));
      await tick(AUTOSAVE_DELAY_MS);
      await until(() => w.persistence.status === 'error', 'error status');
      expect(bendsIn(w.gate.attempts[0]!)).toEqual(P(2));

      await tick(AUTOSAVE_DELAY_MS * 10);
      expect(w.gate.attempts).toHaveLength(1);
      expect(w.persistence.status).toBe('error');
      expect(w.store.getState().schema.layout.edges[EDGE]?.waypoints).toEqual(P(2));
      expect(await w.raw()).toBe(original);

      await w.persistence.save();
      expect(w.persistence.status).toBe('saved');
      expect(w.persistence.lastError).toBeNull();
      expect(bendsIn(await w.raw())).toEqual(P(2));
      expect(w.gate.attempts).toHaveLength(2);
    });

    it('первая запись падает, пока таймер правок жеста уже сработал: повтора после ошибки нет, следующий шаг жеста пишет итог', async () => {
      const w = await setup(backend);
      const original = await w.raw();

      w.gate.holding = true;
      w.drag(P(1));
      await tick(AUTOSAVE_DELAY_MS);
      await until(() => w.gate.attempts.length === 1, 'write 1 reached the storage');
      w.drag(P(2));
      await tick(AUTOSAVE_DELAY_MS); // таймер сработал во время записи: повтор запланирован

      w.gate.releaseNext(true);
      await until(() => w.persistence.status === 'error', 'error status');
      await tick(AUTOSAVE_DELAY_MS * 3);
      // повтор после неудачи не идёт; правка P(2) цела в памяти и не на диске
      expect(w.gate.attempts).toHaveLength(1);
      expect(w.store.getState().schema.layout.edges[EDGE]?.waypoints).toEqual(P(2));
      expect(await w.raw()).toBe(original);
      expect(w.persistence.hasUnsavedChanges()).toBe(true);

      w.drag(P(3));
      await tick(AUTOSAVE_DELAY_MS);
      await until(() => w.gate.attempts.length === 2, 'write 2 reached the storage');
      expect(bendsIn(w.gate.attempts[1]!)).toEqual(P(3));
      w.gate.releaseNext();
      await until(() => w.persistence.status === 'saved', 'saved');
      expect(bendsIn(await w.raw())).toEqual(P(3));
      expect(w.gate.maxActive).toBe(1);
      // очередь не встала после ошибки
      expect(w.gate.schemaWrites().map((t) => bendsIn(t))).toEqual([P(3)]);
    });

    it('при закрытии окна во время ошибки итог жеста не теряется молча: результат с ошибкой, правка остаётся несохранённой', async () => {
      const w = await setup(backend);

      w.gate.failNext();
      w.drag(P(1));
      w.drag(P(2));
      const closed = await w.persistence.close();

      expect(closed.ok).toBe(false);

      if (!closed.ok) {
        expect(closed.error).toBeInstanceOf(ProjectOpError);
      }

      expect(w.persistence.status).toBe('error');
      expect(w.persistence.hasUnsavedChanges()).toBe(true);
      expect(w.store.getState().schema.layout.edges[EDGE]?.waypoints).toEqual(P(2));
    });

    it('контроль: без отказа та же серия не даёт ошибки и пишет итог', async () => {
      const w = await setup(backend);

      w.drag(P(1));
      w.drag(P(2));
      await tick(AUTOSAVE_DELAY_MS);
      await until(() => w.persistence.status === 'saved', 'saved');
      expect(w.persistence.lastError).toBeNull();
      expect(bendsIn(await w.raw())).toEqual(P(2));
    });
  },
);
