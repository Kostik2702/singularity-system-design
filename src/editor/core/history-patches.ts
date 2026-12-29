import type { Patch } from 'immer';
import type { HistoryPatch, NodeCoordinate } from '@/common/types/editor/history-patches';

/** `['layout', 'nodes', id, axis]` */
const COORDINATE_PATH_LENGTH = 4;

function coordinate(patch: Patch): NodeCoordinate | null {
  const { op, path, value } = patch;

  if (op !== 'replace' || typeof value !== 'number' || path.length !== COORDINATE_PATH_LENGTH) {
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

export function packPatches(patches: readonly Patch[]): HistoryPatch[] {
  const packed: HistoryPatch[] = [];
  let rows: [string, number | null, number | null][] | null = null;

  for (const patch of patches) {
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

    const last = rows.at(-1);

    // only an `x` leaves a row without its `y`, so such a last row was made by the patch just
    // before
    if (at.axis === 'y' && last?.[0] === at.id && last[2] === null) {
      last[2] = at.value;
    } else {
      rows.push([at.id, at.axis === 'x' ? at.value : null, at.axis === 'y' ? at.value : null]);
    }
  }

  return packed;
}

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
