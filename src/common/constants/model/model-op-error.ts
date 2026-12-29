/** The codes with which an operation of the model refuses. */
export const MODEL_OP_ERROR = {
  emptyName: 'empty_name',
  unknownNode: 'unknown_node',
  duplicateId: 'duplicate_id',
  notFound: 'not_found',
  invalidPosition: 'invalid_position',
  invalidId: 'invalid_id',
  noteEdge: 'note_edge',
  duplicateEdge: 'duplicate_edge',
  contractNotFound: 'contract_not_found',
  partNotFound: 'part_not_found',
  invalidPath: 'invalid_path',
  contractsUnavailable: 'contracts_unavailable',
  loopEdge: 'loop_edge',
  unknownForm: 'unknown_form',
} as const;
