import type {
  ConflictingContractsBlock,
  ContractsBlock,
  ContractsCorruptReason,
  CorruptContractsBlock,
} from '../../../common/types/editor/store';
import type { BlockedTexts } from '../../../common/types/features/contracts/blocked-panel';
import type { Translate } from '../../../common/types/features/contracts/translate';
import { CONTRACTS_CORRUPT_REASON } from '../../../common/constants/editor/contracts-corrupt-reason';
import { CONTRACTS_READ_FAILURE } from '../../../common/constants/editor/contracts-read-failure';
import { DOC_PART } from '../../../common/constants/model/doc-part';
import { PATH_SENTINEL } from './with-path';

/** Переведённая причина повреждения; без причины - undefined. Корень файла - текст без скобок. */
function corruptReasonText(
  reason: ContractsCorruptReason | undefined,
  t: Translate,
): string | undefined {
  if (reason === undefined) {
    return undefined;
  }

  if (reason.kind === CONTRACTS_CORRUPT_REASON.json) {
    return t('blocked.detail.json', { line: reason.line });
  }

  return reason.at === ''
    ? t('blocked.detail.shapeRoot')
    : t('blocked.detail.shape', { at: reason.at });
}

function addConflictTexts(
  texts: BlockedTexts,
  block: ConflictingContractsBlock,
  ownerName: string | undefined,
): void {
  texts.params['owner'] = ownerName ?? block.ownerId;

  if (block.clash === DOC_PART.contracts && block.ownerFile !== undefined) {
    // общий файл контрактов: свои тексты, в них имя файла схемы-двойника без папки
    texts.params['file'] = block.ownerFile.split('/').pop();
    texts.key = 'blocked.conflict.textContracts';
    texts.titleKey = 'blocked.conflict.titleContracts';
  }
}

function addForeignTexts(texts: BlockedTexts, ownerName: string | undefined): void {
  // id человеку ничего не говорит, а название в project.json может быть и пустым
  const owner = ownerName?.trim();

  if (owner) {
    texts.params['owner'] = owner;
  } else {
    texts.key = 'blocked.foreign.textNoOwner';
  }
}

function addCorruptTexts(texts: BlockedTexts, block: CorruptContractsBlock, t: Translate): void {
  const detail = corruptReasonText(block.reason, t);

  if (detail === undefined) {
    texts.key = 'blocked.corrupt.textNoDetail';
  } else {
    texts.params['detail'] = detail;
  }
}

export function blockTexts(
  block: ContractsBlock,
  ownerName: string | undefined,
  t: Translate,
): BlockedTexts {
  const texts: BlockedTexts = {
    key: `blocked.${block.code}.text`,
    titleKey: `blocked.${block.code}.title`,
    params: { path: PATH_SENTINEL },
  };

  if (block.code === CONTRACTS_READ_FAILURE.missing) {
    texts.params['count'] = block.expected;
  }

  if (block.code === CONTRACTS_READ_FAILURE.conflict) {
    addConflictTexts(texts, block, ownerName);
  }

  if (block.code === CONTRACTS_READ_FAILURE.foreign) {
    addForeignTexts(texts, ownerName);
  }

  if (block.code === CONTRACTS_READ_FAILURE.corrupt) {
    addCorruptTexts(texts, block, t);
  }

  return texts;
}
