import type {
  AsideMarks,
  AsideSource,
  ContractsWriteOptions,
  ContractsWritePlace,
} from '@/common/types/storage/projects/contracts/contracts';
import type { ProjectResult } from '@/common/types/storage/projects/project';
import type { ProjectInStorage } from '@/common/types/storage/projects/project-place';
import { SCHEMA_OWNER } from '@/common/constants/storage/schema-owner';
import { timestamp } from '@/storage/projects/manifest/manifest';
import { contractsFileOf, keysOf, nameToRestore, ownerTitle } from './sweep';
import { writeCopy } from './sweep/aside-copy';

/** The copy of a contracts file, by the rules of `writeCopy`. */
export function writeAside(
  at: ProjectInStorage,
  source: AsideSource,
  options: ContractsWriteOptions | undefined,
): Promise<ProjectResult<string>> {
  const reuse = options?.reuseAside ?? null;

  return writeCopy(at, source, { madeAt: timestamp(options), reuse });
}

/** `ForeignFileOwner` of the bytes copied from `place`; nothing for a file of this schema, readable or not. */
export function otherFile(
  place: ContractsWritePlace,
  schemaId: string,
  bytes: Uint8Array,
): AsideMarks {
  const { schemaId: ownerId } = keysOf(bytes);

  if (ownerId === schemaId) {
    return {};
  }

  const entry = place.live.find((candidate) => candidate.id === ownerId);

  if (entry === undefined) {
    return { other: SCHEMA_OWNER.unknown };
  }

  const file = nameToRestore(contractsFileOf(entry.file), place.file);

  return { other: { owner: ownerTitle(entry), file } };
}
