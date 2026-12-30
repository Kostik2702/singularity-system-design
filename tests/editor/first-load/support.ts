// The first schema X of a project is read slowly while the user already works: the screen without React over a disk
// where any read or write may be kept. Expectations come from the required behaviour, never from the code under test.
import { expect, vi } from 'vitest';
import type { EditorCommand } from '@/common/types/editor/editor-command';
import { createProjectSession } from '@/features/editor/screen/project-session';
import { StorageError } from '@/storage/errors';
import { createSchema, deleteSchema, openProject } from '@/storage/projects';
import {
  DIR,
  TempDisk,
  CONTRACTS_PATH_X,
  CONTRACTS_PATH_Y,
  arrive,
  calm,
  folder,
  ok,
  putProject,
} from '@tests/editor/reopen/support';
import type { Held } from '@tests/editor/reopen/support';
import type { ProjectSession } from '@/common/types/features/editor/session/project-session';

export { DIR, CONTRACTS_PATH_X, CONTRACTS_PATH_Y, arrive, calm, folder, ok };
export type { Held };

export function refused() {
  return new StorageError('io', 'refused by the test');
}

/**
 * `hold` of the parent stops a call before it reads, so a late answer would carry the file of that later moment and
 * hide that the open schema was replaced. `late` reads the text at once and keeps the answer.
 */
export class LateDisk extends TempDisk {
  private readonly kept: { ends: string; hit: () => void; gate: Promise<void> }[] = [];

  late(ends: string): Held {
    let hasHit = false;
    let release = () => {};
    let reject: (error: Error) => void = () => {};
    const gate = new Promise<void>((resolve, no) => {
      release = resolve;
      reject = no;
    });

    gate.catch(() => undefined);

    this.kept.push({
      ends,
      hit: () => {
        hasHit = true;
      },
      gate,
    });

    return { reached: () => hasHit, release, fail: () => reject(refused()) };
  }

  override async readText(path: string): Promise<string> {
    const at = this.kept.findIndex((key) => path.endsWith(key.ends));

    if (at < 0) {
      return super.readText(path);
    }

    const [kept] = this.kept.splice(at, 1);
    const text = await super.readText(path);

    kept!.hit();
    await kept!.gate;

    return text;
  }

  readsOf(ends: string): number {
    return this.log.filter((call) => call.op === 'readText' && call.path.endsWith(ends)).length;
  }
}

/** What the user sees of a state: the open schema, "Opening the diagram…" and the notice. */
export interface Seen {
  open: string | null;
  isLoading: boolean;
  notice: string | null;
}

function noticeOf(session: ProjectSession): string | null {
  const { notice, session: open } = session.getSnapshot();
  // The edges at a note are told by a bar of their own, kept with the opened schema
  const count = open?.opened?.noteEdgesDropped ?? 0;

  const noticeWords = () => {
    if (notice === null) {
      return null;
    }

    if (notice.kind === 'load') {
      return `load ${notice.name}`;
    }

    return notice.kind;
  };

  const told = [count > 0 ? `dropped ${count}` : null, noticeWords()].filter((one) => one !== null);

  return told.length === 0 ? null : told.join(' + ');
}

export interface WorldOptions {
  autosave?: boolean;
  /** `XY` by default. */
  schemas?: 'none' | 'X' | 'XY' | 'XYW';
  /** Changes the files before the project is opened. */
  prepare?: (disk: LateDisk) => Promise<void>;
  /** Called instead of nothing when the user has left. */
  onLeave?: () => void;
  shouldStart?: boolean;
}

/** The schemas of the project that this world does without. */
function goneSchemas(schemas: NonNullable<WorldOptions['schemas']>) {
  if (schemas === 'X') {
    return [CONTRACTS_PATH_Y];
  }

  if (schemas === 'none') {
    return [CONTRACTS_PATH_Y, CONTRACTS_PATH_X];
  }

  return [];
}

async function addThirdSchema(disk: LateDisk) {
  const project = ok(await openProject(disk.inner, DIR));
  const made = ok(await createSchema({ adapter: disk.inner, project }, 'W'));

  return made.project.manifest.schemas.at(-1);
}

async function deleteGone(disk: LateDisk, schemas: NonNullable<WorldOptions['schemas']>) {
  for (const gone of goneSchemas(schemas)) {
    ok(
      await deleteSchema(
        { adapter: disk.inner, project: ok(await openProject(disk.inner, DIR)) },
        gone.id,
      ),
    );
  }
}

/** The project is open and X is being read; `x` ends that read. */
export async function readingX({
  autosave = true,
  schemas = 'XY',
  prepare,
  onLeave: left,
  shouldStart = true,
}: WorldOptions = {}) {
  const disk = new LateDisk();

  await putProject(disk.inner, DIR);
  const world = { id: '', file: '' };

  if (schemas === 'XYW') {
    Object.assign(world, await addThirdSchema(disk));
  }

  await deleteGone(disk, schemas);
  await prepare?.(disk);

  const initial = ok(await openProject(disk, DIR));
  const settings = { autosave };
  const onLeave = vi.fn(left ?? (() => undefined));
  const session = createProjectSession({
    storage: disk,
    initial,
    isAutosaveOn: () => settings.autosave,
    onLeave,
  });

  const now = (): Seen => ({
    open: session.getSnapshot().session?.schemaId ?? null,
    isLoading: session.getSnapshot().isLoading,
    notice: noticeOf(session),
  });
  /** Every state from the start on, one per notification. */
  const states: Seen[] = [now()];
  /** The schemas in the order they were opened, one entry for each opening. */
  const openings: string[] = [];
  /** Whether an action of the user was under way at each of them. */
  const openedBusy: boolean[] = [];
  let key = 0;

  session.subscribe(() => {
    states.push(now());
    const current = session.getSnapshot().session;

    if (current !== null && current.key !== key) {
      key = current.key;
      openings.push(current.schemaId);
      openedBusy.push(session.getSnapshot().isBusy);
    }
  });

  disk.log.length = 0;
  const heldX = disk.late('/x.json');

  if (shouldStart && initial.manifest.schemas.length > 0) {
    session.start();
    await arrive(heldX, 'the first read of X');
    expect(now()).toEqual({ open: null, isLoading: true, notice: null });
  }

  const files = folder(disk.inner, DIR);
  const store = () => session.getSnapshot().session!.store.getState();
  const names = () => store().schema.nodes.map((node) => node.name);

  return {
    disk,
    session,
    settings,
    onLeave,
    files,
    heldX,
    world,
    now,
    states,
    openings,
    openedBusy,
    names,
    schemas: () => session.getSnapshot().project.manifest.schemas.map((entry) => entry.name),
    fileOf: (id: string) =>
      session.getSnapshot().project.manifest.schemas.find((entry) => entry.id === id)!.file,
    /** The read of X ends well and everything that was free to run has run. */
    xEnds: async () => {
      heldX.release();
      await calm();
    },
    xFails: async () => {
      heldX.fail();
      await calm();
    },
    choose: async (id: string) => {
      session.select(id);
      await calm();
    },
    addServiceNode: (name = 'N') =>
      expect(
        store().dispatch({
          type: 'addNode',
          args: { id: `n_${name}`, type: 'service', name, position: { x: 900, y: 0 } },
        } as EditorCommand),
      ).toMatchObject({ ok: true }),
    undo: () => store().undo(),
    save: () => session.getSnapshot().session!.persistence.saveAll(),
    unsaved: () => session.getSnapshot().session!.persistence.hasUnsavedChanges(),
  };
}

export type World = Awaited<ReturnType<typeof readingX>>;

/** Over the whole run the wait for the first schema ends once and never comes back. */
export function expectOneWait(states: Seen[]): void {
  const ended = states.findIndex((seen) => !seen.isLoading);

  if (ended >= 0) {
    expect(
      states.slice(ended).filter((seen) => seen.isLoading),
      'the wait came back',
    ).toEqual([]);
  }
}

/** The file of X gets a note and `edges` edges at it: what an old file edited by hand may hold. */
export function noteEdges(edges: number) {
  return async (disk: LateDisk) => {
    const path = disk.inner.join(DIR, CONTRACTS_PATH_X.file);
    const schema = JSON.parse(await disk.inner.readText(path)) as {
      nodes: object[];
      edges: object[];
      layout: { nodes: Record<string, object> };
    };

    schema.nodes.push({ id: 'n_note', type: 'note', name: 'T' });
    schema.layout.nodes.n_note = { x: 600, y: 0 };

    for (let i = 0; i < edges; i += 1) {
      schema.edges.push({
        id: `e_n${i}`,
        type: 'http',
        from: { node: 'n_1' },
        to: { node: 'n_note' },
      });
    }

    await disk.inner.writeText(path, JSON.stringify(schema));
  };
}
