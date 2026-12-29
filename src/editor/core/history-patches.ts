import type { Patch } from 'immer';

/**
 * A run of position replacements of nodes, kept as `[id, x, y]` rows; `null` = that coordinate was
 * not part of the run. Moving 500 nodes is 1000 Immer patches of ~130 bytes each in the history;
 * as rows it is a fifth of that. A run only ever holds consecutive patches, so replaying the
 * entry applies the same changes in the same order.
 */
export interface PositionRun {
  positions: readonly (readonly [id: string, x: number | null, y: number | null])[];
}

/** What a history entry stores in place of a patch list. */
export type HistoryPatch = Patch | PositionRun;

/** A `replace` of one coordinate of a node's layout entry, or null for any other patch. */
function coordinate(patch: Patch): { id: string; axis: 'x' | 'y'; value: number } | null {
  const { op, path, value } = patch;

  if (op !== 'replace' || typeof value !== 'number' || path.length !== 4) {
    return null;
  }

  const [section, group, id, axis] = path;

  if (section !== 'layout' || group !== 'nodes' || typeof id !== 'string') {
    return null;
  }

  if (axis !== 'x' && axis !== 'y') {
    return null;
  }

  return { id, axis, value };
}

/** Packs the position replacements of `patches`; every other patch is kept as it is, in its place. */
export function packPatches(patches: readonly Patch[]): HistoryPatch[] {
  const packed: HistoryPatch[] = [];
  let rows: [string, number | null, number | null][] | null = null;

  for (let i = 0; i < patches.length; i++) {
    const patch = patches[i]!;
    const at = coordinate(patch);

    if (at === null) {
      rows = null;
      packed.push(patch);
      continue;
    }

    if (rows === null) {
      rows = [];
      packed.push({ positions: rows });
    }

    const next = patches[i + 1];
    const after = next === undefined ? null : coordinate(next);

    if (at.axis === 'x' && after !== null && after.axis === 'y' && after.id === at.id) {
      rows.push([at.id, at.value, after.value]);
      i++;
    } else {
      rows.push([at.id, at.axis === 'x' ? at.value : null, at.axis === 'y' ? at.value : null]);
    }
  }

  return packed;
}

/** The patches `packPatches` was made from. */
export function unpackPatches(packed: readonly HistoryPatch[]): Patch[] {
  const patches: Patch[] = [];

  for (const item of packed) {
    if (!('positions' in item)) {
      patches.push(item);
      continue;
    }

    for (const [id, x, y] of item.positions) {
      if (x !== null) {
        patches.push({ op: 'replace', path: ['layout', 'nodes', id, 'x'], value: x });
      }

      if (y !== null) {
        patches.push({ op: 'replace', path: ['layout', 'nodes', id, 'y'], value: y });
      }
    }
  }

  return patches;
}
