import { useState, type ReactNode } from 'react';
import type { TFunction } from 'i18next';
import type { ContractsCorruptReason } from '../../common/types/editor/store';
import type {
  BlockCode,
  BlockedPanelActions,
  BlockedPanelProps,
} from '../../common/types/features/contracts/blocked-panel';
import type { Translate } from '../../common/types/features/contracts/translate';
import { START_OVER_COPY } from '../../common/constants/features/start-over-copy';
import { I18N_NAMESPACE } from '../../common/constants/i18n/i18n-namespace';
import { CONTRACTS_CORRUPT_REASON } from '../../common/constants/editor/contracts-corrupt-reason';
import { CONTRACTS_READ_FAILURE } from '../../common/constants/editor/contracts-read-failure';
import { DOC_PART } from '../../common/constants/model/doc-part';
import { PROJECT_ERROR_PHASE } from '../../common/constants/features/project-error-phase';
import { projectErrorText } from '../app-context';
import { Button } from '../../ui/components/button';
import { Dialog, DialogClose } from '../../ui/components/dialog';
import { Notice } from '../../ui/components/notice';

/** Кнопки панели по причине (ux.md §2.5): у `conflict` и `newer_version` нет «Начать заново». */
export const BLOCK_ACTIONS: Readonly<Record<BlockCode, BlockedPanelActions>> = {
  missing: { retry: true, startOver: START_OVER_COPY.plain },
  corrupt: { retry: true, startOver: START_OVER_COPY.copy },
  foreign: { retry: false, startOver: START_OVER_COPY.copy },
  newer_version: { retry: false, startOver: null },
  io: { retry: true, startOver: null },
  conflict: { retry: false, startOver: null },
};

const SENTINEL = '\u0001';

/** Путь в тексте - моно, переносится в любом месте и выделяется для копирования. */
function withPath(text: string, path: string): ReactNode {
  const parts = text.split(SENTINEL);

  return parts.map((part, i) => (
    <span key={i}>
      {part}
      {i < parts.length - 1 ? (
        <code className="font-mono break-all text-text select-text">{path}</code>
      ) : null}
    </span>
  ));
}

/** Тексты ошибок проекта лежат в основном пространстве, а не в `contracts`. */
const mainT = (t: Translate): TFunction =>
  ((key: string, options?: Record<string, unknown>) =>
    t(key, { ...options, ns: I18N_NAMESPACE.translation })) as unknown as TFunction;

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

export function BlockedPanel({
  block,
  schemaName,
  ownerName,
  retrying,
  startFailed,
  startRefusal,
  t,
  onRetry,
  onStartOver,
  onExit,
}: BlockedPanelProps) {
  const [confirm, setConfirm] = useState(false);
  const actions = BLOCK_ACTIONS[block.code];
  const params: Record<string, unknown> = { path: SENTINEL };
  let key = `blocked.${block.code}.text`;
  let titleKey = `blocked.${block.code}.title`;

  if (block.code === CONTRACTS_READ_FAILURE.missing) {
    params['count'] = block.expected;
  }

  if (block.code === CONTRACTS_READ_FAILURE.conflict) {
    params['owner'] = ownerName ?? block.ownerId;
  }

  if (block.code === CONTRACTS_READ_FAILURE.foreign) {
    // id человеку ничего не говорит, а название в project.json может быть и пустым
    const owner = ownerName?.trim();

    if (owner) {
      params['owner'] = owner;
    } else {
      key = 'blocked.foreign.textNoOwner';
    }
  }

  if (
    block.code === CONTRACTS_READ_FAILURE.conflict &&
    block.clash === DOC_PART.contracts &&
    block.ownerFile !== undefined
  ) {
    // общий файл контрактов: свои тексты, в них имя файла схемы-двойника без папки
    params['file'] = block.ownerFile.split('/').pop();
    key = 'blocked.conflict.textContracts';
    titleKey = 'blocked.conflict.titleContracts';
  }

  if (block.code === CONTRACTS_READ_FAILURE.corrupt) {
    const detail = corruptReasonText(block.reason, t);

    if (detail === undefined) {
      key = 'blocked.corrupt.textNoDetail';
    } else {
      params['detail'] = detail;
    }
  }

  const body = withPath(t(key, params), block.path);

  return (
    <Notice
      view="panel"
      tone={block.code === CONTRACTS_READ_FAILURE.newerVersion ? 'warning' : 'danger'}
      title={
        <h2 data-focus="panel" tabIndex={-1} className="text-body font-semibold outline-none">
          {t(titleKey)}
        </h2>
      }
      actions={
        <>
          {actions.retry ? (
            <Button
              data-focus="retry"
              aria-disabled={retrying || undefined}
              onClick={() => {
                if (!retrying) {
                  onRetry();
                }
              }}
            >
              {retrying ? t('blocked.retrying') : t('blocked.retry')}
            </Button>
          ) : null}
          {actions.startOver === null ? null : (
            <Dialog
              open={confirm}
              onOpenChange={(next) => {
                if (!retrying) {
                  setConfirm(next);
                }
              }}
              trigger={
                <Button
                  variant="danger"
                  data-focus="startOver"
                  aria-disabled={retrying || undefined}
                >
                  {t('blocked.startOver')}
                </Button>
              }
              title={t('startOver.title')}
              description={t(
                actions.startOver === START_OVER_COPY.copy
                  ? 'startOver.textBackup'
                  : 'startOver.textMissing',
                { schema: schemaName },
              )}
              actions={
                <>
                  <DialogClose asChild>
                    <Button>{t('common.cancel', { ns: I18N_NAMESPACE.translation })}</Button>
                  </DialogClose>
                  <Button
                    variant="danger"
                    onClick={() => {
                      setConfirm(false);
                      void onStartOver();
                    }}
                  >
                    {t('startOver.confirm')}
                  </Button>
                </>
              }
            />
          )}
          <Button variant="quiet" onClick={onExit}>
            {t('backToSchema')}
          </Button>
        </>
      }
      className="w-full"
    >
      <div data-testid="contracts-block-text" className="flex flex-col gap-2">
        <p className="m-0">{body}</p>
        {block.code === CONTRACTS_READ_FAILURE.newerVersion ? null : (
          <p className="m-0">{t('blocked.unchanged')}</p>
        )}
        {startFailed ? (
          <Notice view="inline" tone="danger">
            {startRefusal != null
              ? withPath(
                  // пропажу схемы и один стёртый файл листа здесь называют одними словами (G-29)
                  projectErrorText(
                    mainT(t),
                    {
                      ...startRefusal,
                      path: SENTINEL,
                      ...(startRefusal.schemaLost && { removed: true }),
                    },
                    startRefusal.reading ? PROJECT_ERROR_PHASE.read : PROJECT_ERROR_PHASE.write,
                  ),
                  startRefusal.path,
                )
              : withPath(t('startOver.failed', { path: SENTINEL }), block.path)}
          </Notice>
        ) : null}
      </div>
    </Notice>
  );
}
