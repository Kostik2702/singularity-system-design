// @vitest-environment node
// The actions of a random run and what the run remembers: all chance is drawn from the seed before the run.
import type { ContractsBase } from '@/common/types/storage/projects/contracts/contracts';
import type { FileTexts } from '@/storage/testing/file-texts';
import { FIRST_DAY } from '@/storage/testing/clock';
import type { RawEntry, Window, World } from '@tests/storage/stale-project/support';

export const SEED = 20261225;

export const WINDOW_ACTIONS = ['create', 'save', 'rename', 'delete', 'contracts'] as const;
export const MORE_WINDOW_ACTIONS = [...WINDOW_ACTIONS, 'start over', 'reopen'] as const;
export const OUTSIDE = [
  'move',
  'swap',
  'swap, contracts stay',
  'drop the entry',
  'drop the entry and the files',
  'return the entry',
  'return the entry and the files',
  'reorder',
  'drop the file',
] as const;
/** What lies in the files is not what the entries say */
export const INSIDE = [
  'swap the schema files',
  'swap the entries',
  'move, a newer format',
  'change the id inside',
  'raise the version',
  'damage the file',
  'forbid the reading',
  'put it right',
] as const;
/** The name, the date of creation and the unknown keys of project.json are written anew, the entries stay */
export const ROOT = 'change the root';

export type WindowKind = (typeof MORE_WINDOW_ACTIONS)[number];
export type Kind = WindowKind | (typeof OUTSIDE)[number] | (typeof INSIDE)[number] | typeof ROOT;
/**
 * Everything random of an action is drawn before the run, so a run without some of its actions is still the same run.
 */
export interface Action {
  kind: Kind;
  who: number;
  /** Which schema, by the place in the list of the actor. */
  which: number;
  other: number;
  name: string;
  /**
   * What another program does inside the operation: right before its first write, or at its second read of
   * project.json.
   */
  mid?: { act: Action; when: 'before' | 'after' };
}
const NAMES = ['x', 'x', 'x', 'y'];

export function draw(random: () => number, kinds: readonly Kind[], windows: number): Action {
  const pick = (count: number) => Math.floor(random() * count);

  return {
    kind: kinds[pick(kinds.length)]!,
    who: pick(windows),
    which: pick(1000),
    other: pick(1000),
    name: NAMES[pick(NAMES.length)]!,
  };
}

export interface Stats {
  done: Map<string, number>;
  refused: Map<string, number>;
  namesakes: number;
  lost: number;
  /** Operations that ended well after a repeat. */
  repeats: number;
  codes: Map<string, number>;
  /** Operations that ended well in a window whose root was not the one on the disk. */
  staleRoots: number;
}
/** The root the other program left last, kept by the test itself: without `updatedAt` and the entries. */
export interface Theirs {
  root: Record<string, unknown>;
}
const UNKNOWN = ['team', 'gone', 'constructor', 'Name', '\u00e9'];
const VALUES = [null, 0, '', 'text', [1], { deep: 1 }, false];

/** A whole new root by the numbers of the action: a key that is not chosen is taken away. */
export function newRoot({ which, other }: Action): Record<string, unknown> {
  return {
    formatVersion: 1,
    id: 'prj_1',
    name: ['Chat', '', 'Proj', 'Имя'][which % 4],
    createdAt: other % 2 === 0 ? FIRST_DAY : '2025-05-05T00:00:00.000Z',
    ...Object.fromEntries(
      UNKNOWN.filter((_key, i) => (which >> (i + 2)) & 1).map((key, i) => [
        key,
        VALUES[(other + i) % VALUES.length],
      ]),
    ),
  };
}

/** The keys of a root and their values, whatever their order. */
export function flat(manifest: Record<string, unknown>): string {
  return JSON.stringify(
    Object.entries(manifest)
      .filter(([key]) => key !== 'schemas')
      .sort(([leftKey], [rightKey]) => (leftKey < rightKey ? -1 : 1)),
  );
}

export function addCount(map: Map<string, number>, key: string) {
  return map.set(key, (map.get(key) ?? 0) + 1);
}

export interface Did {
  kind: WindowKind;
  target: string | undefined;
  ok: boolean;
  mark: string;
  name: string;
  /** Another program was there in the middle: `before` is what it left. */
  isMidway?: boolean;
  // The contracts were written beside a schema file that is gone
  isLost?: boolean;
}

export interface Run {
  world: World;
  ones: readonly Window[];
  bases: Map<string, ContractsBase>[];
  removed: { entry: RawEntry; files: FileTexts }[];
  theirs: Theirs;
  /** The number of the last file or id another program made up. */
  fresh: number;
  stats: Stats | undefined;
}
