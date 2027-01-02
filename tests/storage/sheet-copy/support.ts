// One window over a project on a storage whose files are put and read past the application. The window keeps what the
// storage told it of the sheet and hands it to the next save, as the session does.
import { isDeepStrictEqual } from 'node:util';
import { expect } from 'vitest';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import type { Project, SaveSchemaOptions } from '@/common/types/storage/projects/project';
import type {
  KnownSheet,
  SheetCopy,
  SheetSaveResult,
} from '@/common/types/storage/projects/schema/sheet';
import { loadSchema, renameSchema, saveSchema } from '@/storage/projects';
import { unwrap } from '@/storage/testing/results';
import {
  type Content,
  type Files,
  OWN_FILE_B,
  SCHEMA_A,
  SCHEMA_B,
  SHEET_FILE_A,
  bytesOf,
} from '@tests/storage/contracts/delete-schema-owner/documents';
import {
  type Kind,
  type World,
  createWorld,
} from '@tests/storage/contracts/delete-schema-owner/world';

export const STAMP = '20270102T084300Z';
export const FIRST_COPY = `a.${STAMP}.bak.json`;
export const SECOND_COPY = `a.${STAMP}-2.bak.json`;
export const at = { now: () => new Date('2027-01-02T08:43:00.000Z') };

/** Three nodes, one of them a note, and two edges: enough for every difference of the tables. */
export function sheetDoc() {
  return {
    formatVersion: 1,
    id: 'sch_a',
    kind: 'architecture',
    name: 'Schema sch_a',
    nodes: [
      { id: 'n_1', type: 'service', name: 'Orders' },
      { id: 'n_2', type: 'service', name: 'Billing' },
      { id: 'n_3', type: 'note', name: 'Remember' },
    ] as object[],
    edges: [
      { id: 'e_1', type: 'sync', from: { node: 'n_1' }, to: { node: 'n_2' } },
      { id: 'e_2', type: 'sync', from: { node: 'n_2' }, to: { node: 'n_1' } },
    ] as object[],
    layout: {
      nodes: { n_1: { x: 40, y: 80 }, n_2: { x: 400, y: 120 }, n_3: { x: 0, y: 500 } } as Record<
        string,
        object
      >,
      edges: { e_1: { waypoints: [{ x: 220, y: 80 }] }, e_2: { waypoints: [] } } as Record<
        string,
        object
      >,
    },
  };
}

export type SheetDoc = ReturnType<typeof sheetDoc>;

export function toText(doc: object): string {
  return `${JSON.stringify(doc, null, 2)}\n`;
}

/** The file the schema is opened with, changed by `change`. */
export function changedSheet(change: (doc: SheetDoc) => void): string {
  const doc = sheetDoc();

  change(doc);

  return toText(doc);
}

export const OPENED = toText(sheetDoc());

/** The file of another program: a node moved, one added and an unknown field, under a BOM and with CRLF. */
function foreignSheet(added: readonly string[]): string {
  const text = changedSheet((doc) => {
    doc.layout.nodes.n_1 = { x: 999, y: 80 };
    Object.assign(doc, { 'x-team': 'core' });

    for (const id of added) {
      doc.nodes.push({ id, type: 'service', name: `Theirs ${id}` });
    }
  });

  return `\uFEFF${text.replace(/\n/g, '\r\n')}`;
}

export const FOREIGN = foreignSheet(['n_f']);
export const SECOND_FOREIGN = foreignSheet(['n_f', 'n_f2']);
export const THIRD_FOREIGN = foreignSheet(['n_f3']);
/** As many bytes as in `FOREIGN`, and one digit is another. */
export const FOREIGN_OF_SAME_LENGTH = FOREIGN.replace('"x": 999', '"x": 998');

/** Bytes as a string that keeps every one of them. */
export function raw(content: Content): string {
  return Buffer.from(bytesOf(content)).toString('latin1');
}

export class SheetWindow {
  /** The copies the storage asked to name, one for each save that did. */
  readonly named: SheetCopy[] = [];
  project: Project;
  schema: SchemaFile;
  known: KnownSheet;
  constructor(
    readonly world: World,
    { project, schema, known }: Pick<SheetWindow, 'project' | 'schema' | 'known'>,
  ) {
    this.project = project;
    this.schema = schema;
    this.known = known;
  }
  /** The person moves the second node. */
  edit(): void {
    const { layout } = this.schema;
    const { x = 0, y = 0 } = layout.nodes.n_2 ?? {};

    this.schema = {
      ...this.schema,
      layout: { ...layout, nodes: { ...layout.nodes, n_2: { x: x + 10, y } } },
    };
  }
  async save(options: SaveSchemaOptions = {}): Promise<SheetSaveResult> {
    const place = { adapter: this.world.storage, project: this.project };
    const result = await saveSchema(place, this.schema, { ...at, known: this.known, ...options });

    this.known = result.sheet?.known ?? this.known;

    if (result.sheet?.copy) {
      this.named.push(result.sheet.copy);
    }

    if (result.ok) {
      this.project = result.value;
    }

    return result;
  }
  editAndSave(): Promise<SheetSaveResult> {
    this.edit();

    return this.save();
  }
  saveMissing(): Promise<SheetSaveResult> {
    return this.save({ shouldWriteOnlyMissing: true });
  }
  /** From the list of schemas: the window takes the new name, and its knowledge of the file stays. */
  async rename(name: string) {
    const place = { adapter: this.world.storage, project: this.project };
    const renamed = await renameSchema(place, { schemaId: this.schema.id, name }, at);

    if (renamed.ok) {
      this.project = renamed.value;
      this.schema = { ...this.schema, name };
    }

    return renamed;
  }
}

export interface SheetRoomSetup {
  sheet?: Content;
  kind?: Kind;
  file?: string;
  files?: Files;
}

/** Another window over the same files, which reads the sheet as it lies now. */
export async function openWindow(world: World): Promise<SheetWindow> {
  const project = await world.open();
  const loaded = await loadSchema(world.storage, project, SCHEMA_A[0]);
  const { sheet } = loaded;

  if (!sheet) {
    return expect.fail('the storage did not tell what it read');
  }

  return new SheetWindow(world, { project, schema: unwrap(loaded), known: sheet });
}

/** A project of A and B with A open; the log starts after the opening. */
export async function openSheet({
  sheet = OPENED,
  kind = 'memory',
  file = SHEET_FILE_A,
  files = {},
}: SheetRoomSetup = {}) {
  const world = await createWorld(kind, [[SCHEMA_A[0], `schemas/${file}`], SCHEMA_B], {
    [file]: sheet,
    ...OWN_FILE_B,
    ...files,
  });
  const window = await openWindow(world);

  world.storage.log.length = 0;

  return { world, window };
}

/** The copies of sheets in the folder, by name; those of contracts are not counted. */
export async function copiesIn(world: World): Promise<Record<string, string>> {
  const copies: Record<string, string> = {};

  for (const name of await world.names()) {
    if (/\.bak\.json$/i.test(name) && !name.includes('.contracts.')) {
      copies[name] = raw(await world.storage.inner.readBytes(world.path(name)));
    }
  }

  return copies;
}

export async function rawOf(world: World, name = SHEET_FILE_A): Promise<string> {
  return raw(await world.storage.inner.readBytes(world.path(name)));
}

/** What is on disk and what the window was told, for one comparison. */
export async function outcomeOf(window: SheetWindow, file = SHEET_FILE_A) {
  const { world, schema, named } = window;
  const text = await world.storage.inner.readText(world.path(file));

  return {
    copies: await copiesIn(world),
    isOfWindow: isDeepStrictEqual(JSON.parse(text), JSON.parse(JSON.stringify(schema))),
    named: named.map(({ path }) => path.slice(path.lastIndexOf('/') + 1)),
  };
}

/** One copy of `content`, told once, and the sheet of the window in the file. */
export function oneCopyOf(content: Content, name = FIRST_COPY) {
  return { copies: { [name]: raw(content) }, isOfWindow: true, named: [name] };
}

export const NO_COPY = { copies: {}, isOfWindow: true, named: [] };

/** `save` runs, and `change` is made when its first call of `op` on `path` is about to reach the disk. */
export async function duringCall<Result>(
  world: World,
  { op, path }: { op: 'writeBytes' | 'writeText'; path?: string },
  { save, change }: { save: () => Promise<Result>; change: () => Promise<void> },
): Promise<Result> {
  const held = world.storage.hold(op, (called) => path === undefined || called === path);
  const saving = save();

  await held.reached;
  await change();
  held.release();

  return saving;
}
