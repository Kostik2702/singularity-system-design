// @vitest-environment node
// SSD-175: автосохранение во время перетаскивания излома связи идёт через очередь записи проекта (SSD-147)
// и ничего не теряет. Холста с ручками ещё нет (SSD-174): «перетаскивание» — серия команд
// setEdgeWaypoints с одним gesture. Настоящие createEditorStore + createPersistence + saveSchema/loadSchema
// на хранилище в памяти и на диске; запись схемы удерживает и роняет по команде теста (GateAdapter), таймеры
// автосохранения фальшивые. Ожидания написаны руками: какие состояния ушли на диск и в каком порядке.
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createEditorStore, MERGE_WINDOW_MS, type EditorStore } from '../../src/editor/core/store';
import {
  AUTOSAVE_DELAY_MS,
  createPersistence,
  type Persistence,
} from '../../src/editor/persistence';
import { ProjectOpError } from '../../src/features/editor/screen/errors';
import type { SchemaFile } from '../../src/model';
import type { StorageAdapter, StorageEntry } from '../../src/storage/adapter';
import { StorageError } from '../../src/storage/errors';
import { serializeSchema } from '../../src/storage/serialization';
import {
  createProject,
  createSchema,
  loadSchema,
  openProject,
  saveSchema,
} from '../../src/storage/projects';
import type { Project, ProjectResult } from '../../src/storage/projects';
import { mustParseSchema, readFixture } from '../format/support';
import { CLOCK_1, createBackend, leftoverTempDirs, type Backend } from './support';

type Point = { x: number; y: number };
type Doc = Record<string, unknown>;

const FIXTURE = readFixture('good', 'edge-waypoints.schema.json');
const EDGE = 'e_1';
const W0: Point = { x: 200, y: 0 };
const W2: Point = { x: 0.1 + 0.2, y: 1e-7 };
/** Состояние излома после i-го шага перетаскивания средней ручки; P(0) — как в файле. */
const P = (i: number): Point[] => [W0, { x: 200 + 10 * i, y: -150.5 + i }, W2];

function must<T>(result: ProjectResult<T>): T {
  if (!result.ok) throw new Error(`expected ok, got ${JSON.stringify(result.error)}`);
  return result.value;
}

/** Обёртка над хранилищем: считает попытки записи схемы, удерживает их, роняет, следит за параллельностью. */
class GateAdapter implements StorageAdapter {
  /** Попытки записи одного файла (в том числе неудачные), с текстом на входе. */
  attempts: string[] = [];
  /** Записи любых файлов, дошедшие до конца успешно: путь и текст. */
  done: { path: string; text: string }[] = [];
  maxActive = 0;
  private active = 0;
  private watched = '';
  private holding = false;
  private failures = 0;
  private waiting: { release: () => void; fail: () => void }[] = [];

  constructor(private readonly inner: StorageAdapter) {}

  watch(path: string): void {
    this.watched = path;
  }

  /** Каждая следующая запись файла ждёт `releaseNext`. */
  hold(): void {
    this.holding = true;
  }

  /** Ближайшая запись файла падает сразу, без обращения к внутреннему хранилищу (прежнее содержимое цело). */
  failNext(): void {
    this.failures += 1;
  }

  /** Отпускает самую раннюю удержанную запись; `fail` — она падает, а не пишется. */
  releaseNext(fail = false): void {
    const next = this.waiting.shift();
    if (next === undefined) throw new Error('no held write to release');
    if (fail) next.fail();
    else next.release();
  }

  held(): number {
    return this.waiting.length;
  }

  readText(p: string): Promise<string> {
    return this.inner.readText(p);
  }

  async writeText(p: string, text: string): Promise<void> {
    this.active += 1;
    this.maxActive = Math.max(this.maxActive, this.active);
    try {
      if (p === this.watched) {
        this.attempts.push(text);
        if (this.failures > 0) {
          this.failures -= 1;
          throw new StorageError('io', `Injected write failure: ${p}`, { path: p });
        }
        if (this.holding) {
          await new Promise<void>((resolve, reject) => {
            this.waiting.push({
              release: resolve,
              fail: () =>
                reject(new StorageError('io', `Injected write failure: ${p}`, { path: p })),
            });
          });
        }
      }
      await this.inner.writeText(p, text);
      this.done.push({ path: p, text });
    } finally {
      this.active -= 1;
    }
  }

  writeBytes(p: string, bytes: Uint8Array): Promise<void> {
    return this.inner.writeBytes(p, bytes);
  }

  exists(p: string): Promise<boolean> {
    return this.inner.exists(p);
  }

  list(dir: string): Promise<StorageEntry[]> {
    return this.inner.list(dir);
  }

  mkdir(dir: string): Promise<void> {
    return this.inner.mkdir(dir);
  }

  remove(p: string): Promise<void> {
    return this.inner.remove(p);
  }

  join(...parts: string[]): string {
    return this.inner.join(...parts);
  }

  /** Сколько записей файла схемы дошло до конца. */
  schemaWrites(): string[] {
    return this.done.filter((w) => w.path === this.watched).map((w) => w.text);
  }
}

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
    if (Date.now() > deadline) throw new Error(`timed out waiting for: ${what}`);
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
}

const tick = (ms: number) => vi.advanceTimersByTimeAsync(ms);

interface World {
  b: Backend;
  gate: GateAdapter;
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
  let gate!: GateAdapter;
  const b = await createBackend(name, (inner) => (gate = new GateAdapter(inner)));
  opened.push(b);
  const root = gate.join(b.root, 'projects');
  let project = must(await createProject(gate, root, 'Chat', CLOCK_1));
  const created = must(await createSchema(gate, project, 'Sheet', CLOCK_1));
  // файл с изломами и незнакомыми полями записи layout.edges кладём на место схемы проекта
  const seeded: SchemaFile = { ...mustParseSchema(FIXTURE), id: created.schema.id };
  project = must(await saveSchema(gate, created.project, seeded, CLOCK_1));
  const schemaPath = gate.join(project.dir, project.manifest.schemas[0]!.file);
  const loaded = must(await loadSchema(gate, project, seeded.id));

  const clock = { t: 1_000_000 };
  const store = createEditorStore(loaded, { now: () => clock.t });
  const persistence = createPersistence({
    store,
    // как в use-editor-session: отказ репозитория становится ошибкой записи
    save: async (schema) => {
      const result = await saveSchema(gate, project, schema, CLOCK_1);
      if (!result.ok) throw new ProjectOpError(result.error);
      project = result.value;
    },
    getAutosave: () => true,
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
      w.gate.hold();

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
      for (const id of ['e_2', 'e_3', 'e_4'])
        expect(bendsIn(finalText, id)).toEqual(bendsIn(original, id));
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

      const reopened = must(await openProject(w.gate, w.project.dir));
      const schema = must(await loadSchema(w.gate, reopened, w.schemaId));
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
      w.gate.hold();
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
      w.gate.hold();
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
      w.gate.hold();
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
      w.gate.hold();
      const first = saveSchema(w.gate, w.project, at(P(1)), CLOCK_1);
      const second = saveSchema(w.gate, w.project, at(P(2)), CLOCK_1);
      await until(() => w.gate.attempts.length === 1, 'first write reached the storage');
      await tick(0);
      // вторая ждёт: к хранилищу ещё не дошла
      expect(w.gate.attempts).toHaveLength(1);
      w.gate.releaseNext();
      await until(() => w.gate.attempts.length === 2, 'second write reached the storage');
      w.gate.releaseNext();
      must(await first);
      must(await second);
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
      w.gate.hold();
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
      if (!closed.ok) expect(closed.error).toBeInstanceOf(ProjectOpError);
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
