/**
 * The part of the contracts storage that the operations on schemas and the writes of `project.json` need: the naming
 * of the files of a schema, whose a file is, and the removal of the files of a deleted schema. It stays in the first
 * load; reading and writing a contracts file (`../contracts`) is loaded with the first entry into the contracts view
 * (NFR-07).
 */

export { removeFilesOfDeleted } from './deletion';
export { freeFileFor, nextFreeFile } from './free-file';
export { fileByOwnId, freeSchemaStem, heldBySchema, namedByOwnId } from './held-names';
export {
  CONTRACTS_SUFFIX,
  SCHEMA_EXTENSION,
  asideName,
  contractsFileOf,
  isAsideTailKey,
  isReservedContractsName,
  nameToRestore,
  ownerTitle,
  pathKey,
} from './names';
export {
  keysOf,
  namesSchema,
  otherFileIn,
  ownerOfCandidate,
  removeIfOwnedBy,
  schemaFileOwner,
  schemaOwnerOf,
  stillHolds,
} from './owners';
