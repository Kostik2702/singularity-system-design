/** The kinds of contract commands: the `type` of every `ContractCommand`. */
export const CONTRACT_COMMAND = {
  addContract: 'addContract',
  setContractValue: 'setContractValue',
  removeContract: 'removeContract',
  duplicateContract: 'duplicateContract',
  moveContract: 'moveContract',
  addContractPart: 'addContractPart',
  removeContractPart: 'removeContractPart',
  moveContractPart: 'moveContractPart',
  joinQueueMessage: 'joinQueueMessage',
  attachQueueMessage: 'attachQueueMessage',
} as const;
