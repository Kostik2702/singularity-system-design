/** The kinds of schema commands: the `type` of every `SchemaCommand`. */
export const SCHEMA_COMMAND = {
  addNode: 'addNode',
  updateNode: 'updateNode',
  moveNodes: 'moveNodes',
  removeNodes: 'removeNodes',
  addEdge: 'addEdge',
  updateEdge: 'updateEdge',
  removeEdges: 'removeEdges',
  removeSelection: 'removeSelection',
  renameSchema: 'renameSchema',
  setEdgeWaypoints: 'setEdgeWaypoints',
} as const;
