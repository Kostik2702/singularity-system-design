import type { Patch } from 'immer';
import type { HistoryPatch, NodeCoordinate } from '../../common/types/editor/history-patches';

/** A `replace` of one coordinate of a node's layout entry, or null for any other patch. */
function coordinate(patch: Patch): NodeCoordinate | null {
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

    const y = pairedY(at, patches[i + 1]);

    if (y !== null) {
      rows.push([at.id, at.value, y]);
      i++;
    } else {
      rows.push([at.id, at.axis === 'x' ? at.value : null, at.axis === 'y' ? at.value : null]);
    }
  }

  return packed;
}

/** The value of `next` when it is the `y` of the node whose `x` is `at` (the two make one row), or null. */
function pairedY(at: NodeCoordinate, next: Patch | undefined): number | null {
  if (at.axis !== 'x' || next === undefined) {
    return null;
  }

  const after = coordinate(next);

  return after?.axis === 'y' && after.id === at.id ? after.value : null;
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
