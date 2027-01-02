/**
 * Naming, ownership and removal of schema files stay in the first load; reading and writing a
 * contracts file (`../contracts`) comes with the first entry into the contracts view.
 */

export { removeFilesOfDeleted } from './deletion';
export { freeFileFor, nextFreeFile } from './free-file';
export { fileByOwnId, freeSchemaStem, heldBySchema, isNamedByOwnId } from './held-names';
export {
  CONTRACTS_SUFFIX,
  SCHEMA_EXTENSION,
  contractsFileOf,
  isAsideTailKey,
  isReservedContractsName,
  nameToRestore,
  ownerTitle,
  pathKey,
} from './names';
export {
  keysOf,
  hasSchemaId,
  otherFileIn,
  ownerOfCandidate,
  readCandidate,
  removeIfOwnedBy,
  schemaFileOwner,
  schemaOwnerOf,
  stillHolds,
} from './owners';
