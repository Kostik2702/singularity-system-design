import type { SchemaFile } from '@/common/types/model/schema/schema';
import type { KnownSheet } from '@/common/types/storage/projects/schema/sheet';
import { createScriptedStorage } from '@/storage/testing/scripted-storage';
import { unwrap } from '@/storage/testing/results';
import { SECOND_DAY, THIRD_DAY, clockAt } from '@/storage/testing/clock';
import { createSchema, saveSchema } from '@/storage/projects/index';
import { serializeSchema } from '@/storage/serialization';
import { setup } from '@/storage/projects/testing/project-room';

export const SCHEMAS = '/projects/chat-app/schemas';
export const SHEET = `${SCHEMAS}/alpha.json`;
export const MANIFEST = '/projects/chat-app/project.json';
export const COPY = `${SCHEMAS}/alpha.20261218T102030Z.bak.json`;

/** A project with one open schema of two nodes, its sheet written by this window. */
export async function openedSheet() {
  const { storage, project } = await setup(createScriptedStorage());
  const created = unwrap(
    await createSchema({ adapter: storage, project }, 'Alpha', clockAt(SECOND_DAY)),
  );
  const schema: SchemaFile = {
    ...created.schema,
    nodes: [
      { id: 'n_ui', type: 'client', name: 'Chat UI' },
      { id: 'n_api', type: 'service', name: 'API' },
    ],
    layout: { nodes: { n_ui: { x: 72, y: 268 }, n_api: { x: 300, y: 268 } }, edges: {} },
  };
  const text = serializeSchema(schema);

  await storage.writeText(SHEET, text);
  const known: KnownSheet = { confirmed: text, attempted: null };

  return { storage, project: created.project, schema, text, known };
}

export type SheetRoom = Awaited<ReturnType<typeof openedSheet>>;

/** The schema as the window holds it after an edit. */
export function edited({ schema }: SheetRoom, x = 100): SchemaFile {
  return {
    ...schema,
    layout: { nodes: { ...schema.layout.nodes, n_ui: { x, y: 268 } }, edges: {} },
  };
}

/** The file of another program: one node moved, an unknown field, BOM and CRLF. */
export function foreignText({ schema }: SheetRoom, x = 500): string {
  const data = {
    ...schema,
    'x-team': 'core',
    layout: { nodes: { ...schema.layout.nodes, n_api: { x, y: 1 } }, edges: {} },
  };

  return `\uFEFF${JSON.stringify(data, null, 2).replace(/\n/g, '\r\n')}`;
}

export function save(room: SheetRoom, known: KnownSheet = room.known, schema = edited(room)) {
  return saveSchema({ adapter: room.storage, project: room.project }, schema, {
    ...clockAt(THIRD_DAY),
    now: () => new Date('2026-12-18T10:20:30.000Z'),
    known,
  });
}

export async function copiesIn({ storage }: SheetRoom, dir = SCHEMAS): Promise<string[]> {
  const entries = await storage.inner.list(dir);

  return entries.map((entry) => entry.name).filter((name) => /\.bak\.json$/i.test(name));
}
