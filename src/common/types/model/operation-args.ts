export interface AddNodeArgs {
  id: string;
  type: string;
  name: string;
  position: { x: number; y: number };
}

/** Absent key = leave as is. `description: ''` (after trim) removes the description. `props` replaces the whole object. */
export interface NodePatch {
  name?: string;
  description?: string;
  type?: string;
  props?: Record<string, unknown>;
}

export interface NodeMove {
  id: string;
  x: number;
  y: number;
}

export interface AddEdgeArgs {
  id: string;
  type: string;
  from: string;
  to: string;
}

/** `name` / `description` empty after trim remove the key. `props` replaces the whole object. */
export interface EdgePatch {
  type?: string;
  name?: string;
  description?: string;
  props?: Record<string, unknown>;
}
