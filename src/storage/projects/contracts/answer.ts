import type {
  ContractsBase,
  ContractsSaveResult,
  ContractsWriteFailure,
  ContractsWriteValue,
} from '@/common/types/storage/projects/contracts/contracts';
import type { ContractsSaving } from '@/common/types/storage/projects/contracts/write';

/** The answer of the whole call: the last copy it made, and what the window knows from now on. */
export function answerOf(
  saving: ContractsSaving,
  result: ContractsSaveResult,
): ContractsSaveResult {
  const last = saving.copies[saving.copies.length - 1];
  const copy: Omit<ContractsWriteValue, 'project'> = { aside: last?.path ?? null, ...last?.why };
  const base = baseAfter(saving, result);
  const answer: ContractsSaveResult = result.ok
    ? { ...result, value: { project: result.value.project, ...copy } }
    : failureWith(result, copy);

  if (base) {
    answer.base = base;
  }

  return answer;
}

function failureWith(
  { error, isWritten, isRepeated }: ContractsWriteFailure,
  copy: Omit<ContractsWriteValue, 'project'>,
): ContractsWriteFailure {
  const failure: ContractsWriteFailure = { ok: false, error, isWritten, ...copy };

  if (isRepeated) {
    failure.isRepeated = isRepeated;
  }

  return failure;
}

function baseAfter(
  saving: ContractsSaving,
  result: ContractsSaveResult,
): ContractsBase | undefined {
  const isLanded = result.ok || result.isWritten;

  if (isLanded && saving.written) {
    return saving.written;
  }

  if (!saving.hasCalledWrite) {
    return saving.recognized;
  }

  // Not confirmed: the file may hold what was there or what was sent
  const known = saving.recognized ?? saving.base;

  return { ...known, attempted: saving.doc };
}
