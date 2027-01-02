// @vitest-environment node
// The export takes the last entry of a key written twice and leaves the file alone.
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import { runExport } from '@/features/export/export-files';
import { initI18n } from '@/i18n';
import {
  CONTRACTS_PATH_X,
  SCHEMA_X,
  SCHEMA_Z,
  cleanUp,
  createRoom,
  latin,
  seenOf,
} from '@tests/editor/contracts-outside/support';
import type { Room } from '@tests/editor/contracts-outside/support';
import { NodeFsAdapter } from '@tests/storage/node-fs-adapter';
import { TWICE } from './files';

const LABELS = { nodes: 'Nodes', edges: 'Edges', notes: 'Notes', schemas: 'Schemas', fields: {} };
const FOLDER = 'out';

beforeAll(() => initI18n('en'));
afterEach(cleanUp);

/** Markdown of the project, `schemaId` being the open diagram. */
async function exportAll(room: Room, schemaId: string): Promise<string> {
  const { project } = await room.world.open();
  const open = room.open();

  const written = await runExport({
    storage: room.calls.wrap(new NodeFsAdapter(), room.dir),
    project,
    schema: room.editor().schema,
    scope: schemaId === SCHEMA_X.id ? 'currentDiagram' : 'wholeProject',
    format: 'markdown',
    folder: room.world.path(FOLDER),
    labels: LABELS,
    language: 'en',
    renderer: {
      png: () => Promise.reject(new Error('no pictures here')),
      svg: () => Promise.reject(new Error('no pictures here')),
    },
    readContracts: () => open.contracts.readForExport(),
  });

  const texts = await Promise.all(
    written.map((path) => room.world.get(path.slice(room.dir.length + 1))),
  );

  return texts.join('\n');
}

it.each([
  ['the open diagram', SCHEMA_X.id],
  ['the whole project, another diagram is open', SCHEMA_Z.id],
])('%s: the last entry, one read, nothing written', async (_what, openId) => {
  const room = await createRoom({ file: TWICE });

  if (openId !== SCHEMA_X.id) {
    room.session.select(openId);
    await vi.waitFor(() => expect(room.open().schemaId).toBe(openId));
  }

  room.calls.log = [];
  const text = await exportAll(room, openId);

  expect(text).toContain('/c1');
  expect(text).not.toContain('/lost');
  expect(room.onContractsPath().filter((call) => call.includes('x.contracts'))).toEqual([
    `readText ${CONTRACTS_PATH_X}`,
  ]);
  expect(await room.disk()).toBe(latin(TWICE));
  expect(await seenOf(room)).toEqual({ copies: [], bars: [], named: [] });
});
