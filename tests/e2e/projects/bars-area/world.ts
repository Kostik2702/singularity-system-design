/// <reference lib="dom" />
// The project folder behind the bars: how many there are, what the schemas and files hold.
import type { Language } from '@/common/types/i18n/languages';
import type { SchemaListEntry } from '@tests/e2e/shared/types';

export const DIR = '/home/user/Documents/singularity-system-design/shop';
export const SETTINGS = '/home/user/.config/com.singularity.systemdesign/settings.json';
export const SMALL = { width: 960, height: 600 };
/** Everything is prepared in a window where every bar fits, before the change too. */
export const ROOMY = { width: 1280, height: 1900 };
export const WIDE = 'W'.repeat(120);

export const WORDS: Record<Language, { dismiss: string; over: string }> = {
  en: { dismiss: 'Dismiss', over: 'Start over' },
  ru: { dismiss: 'Закрыть', over: 'Начать заново' },
  uk: { dismiss: 'Закрити', over: 'Почати заново' },
};

export interface World {
  /** How many yellow bars about a shared file, the first `long` of them with two names of 120 wide letters. */
  bars: number;
  long?: number;
  /** The name of the first schema, the one that opens. */
  openName?: string;
  nodeNames?: [string, string];
  /** The second node of this schema stands beyond the limit of the sheet: one more yellow bar. */
  beyond?: number;
  isDamaged?: boolean;
  /** The first schema of the list cannot be read: no schema is open. */
  isUnreadable?: boolean;
  hasNoContracts?: boolean;
  language?: Language;
  /** The name of the schema file of the first schema, without the extension. */
  fileName?: string;
  folder?: string;
}

export function dirOf(world: World): string {
  return world.folder ? DIR.replace(/[^/]+$/, world.folder) : DIR;
}

function shownName(world: World, i: number): string {
  if (i === 0 && world.openName) {
    return world.openName;
  }

  if (i < (world.long ?? 0)) {
    return WIDE;
  }

  return `Kept ${i}`;
}

function diagramText(world: World, { i, name }: { i: number; name: string }): string {
  const [from, to] = world.nodeNames ?? ['Client', 'Billing'];
  const x = world.beyond === i ? 8200 : 420;

  return JSON.stringify({
    formatVersion: 1,
    id: `b${i}`,
    kind: 'architecture',
    name,
    nodes: [
      { id: 'n_1', type: 'client', name: from },
      { id: 'n_2', type: 'service', name: to },
    ],
    edges: [
      {
        id: 'e_1',
        type: 'http',
        from: { node: 'n_1' },
        to: { node: 'n_2' },
        contractCount: i === 0 && world.hasNoContracts ? 0 : 1,
      },
    ],
    layout: {
      nodes: { n_1: { x: x - 360, y: 60 }, n_2: { x, y: 60 } },
      edges: { e_1: { waypoints: [] } },
    },
  });
}

function contractsText(world: World, i: number): string {
  if (i === 0 && world.isDamaged) {
    return '{"formatVersion": 1, "edges": [oops';
  }

  return JSON.stringify({
    formatVersion: 1,
    schemaId: `b${i}`,
    edges: {
      e_1: [{ id: 'c_1', form: 'http', method: 'GET', path: '/x' }],
    },
  });
}

export function folderOf(world: World) {
  const schemas: SchemaListEntry[] = [];
  const files: Record<string, string> = {};

  for (let i = 0; i < world.bars; i += 1) {
    const stem = i === 0 && world.fileName ? world.fileName : `f${i}`;
    const file = `schemas/${stem}.json`;
    const isLong = i < (world.long ?? 0);

    const name = shownName(world, i);

    schemas.push(
      { id: `a${i}`, name: isLong ? WIDE : `Gone ${i}`, file },
      { id: `b${i}`, name, file },
    );

    files[`${dirOf(world)}/${file}`] = diagramText(world, { i, name });

    if (i === 0 && world.hasNoContracts) {
      continue;
    }

    files[`${dirOf(world)}/schemas/${stem}.contracts.json`] = contractsText(world, i);
  }

  if (world.isUnreadable) {
    schemas.unshift({ id: 'bad', name: 'Bad', file: 'schemas/bad.json' });
    files[`${dirOf(world)}/schemas/bad.json`] = '{';
  }

  return { files, schemas };
}

export function manifestOf(schemas: SchemaListEntry[]): string {
  return JSON.stringify({
    formatVersion: 1,
    id: 'prj_1',
    name: 'Shop',
    createdAt: '2026-06-01T00:00:00.000Z',
    updatedAt: '2026-06-02T00:00:00.000Z',
    schemas,
  });
}
