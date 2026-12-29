import { memo } from 'react';
import type {
  DetailSchemeProps,
  LaneProps,
  ContractDetailLane,
} from '../../common/types/features/contracts/contract-detail';
import { FLOW_STEP_KEY } from '../../common/constants/features/flow-step-key';
import type { StepCaption, StepCaptions } from '../../common/types/features/contracts/detail-model';
import type { ContractRowStep } from '../../common/types/features/contracts/rows';
import type { Translate } from '../../common/types/features/contracts/translate';
import type { ContractRead } from '../../common/types/model/contracts/contract-read';
import type { SequenceLane, SequenceStep } from '../../common/types/ui/sequence';
import { unmarkExactNumbers } from '../../model/contracts';
import { getNodeType } from '../../model/registry';
import { CodeBlock } from '../../ui/components/code-block';
import { Sequence } from '../../ui/components/sequence';
import { TypeTile } from '../../ui/components/type-tile';
import { OutcomeTags, stepLabel } from './contract-row';
import { stepCaptions } from './detail-model';
import { sameValue } from './same-value';

/** Схема контракта: стрелки по сторонам; контракт, у которого схемы нет, показан как JSON. */
export function DetailScheme({
  row,
  lanes,
  contract,
  rawCaption,
  rawCopyName,
  t,
}: DetailSchemeProps) {
  if (row.description.flow === null) {
    return (
      <CodeBlock
        code={rawJson(row.read)}
        caption={rawCaption}
        label="json"
        copyLabel={t('copy')}
        copyName={t('copyNamed', { label: rawCopyName ?? rawCaption })}
        copiedLabel={t('copied')}
        copyFailedLabel={t('copyFailed')}
      />
    );
  }

  const sequenceLanes: SequenceLane[] = lanes.map((lane) => ({
    key: lane.end.id,
    head: <Lane end={lane.end} role={lane.role} t={t} />,
  }));
  const captions = contract === null ? null : stepCaptions(contract);
  const steps = row.steps.map((step) => sequenceStep(step, lanes, captions, t));

  return (
    <section className="flex flex-col gap-2">
      <h3 className="sr-only">{t('section.flow')}</h3>
      <Sequence mode="full" label={t('section.flow')} lanes={sequenceLanes} steps={steps} />
    </section>
  );
}

function rawJson(read: ContractRead): string {
  return unmarkExactNumbers(JSON.stringify(read.known ? read.contract : read.raw, null, 2) ?? '');
}

const Lane = memo(function Lane({ end, role, t }: LaneProps) {
  const def = getNodeType(end.type);

  return (
    <>
      <TypeTile colorToken={def.colorToken} icon={def.icon} size="sm" />
      <span className="max-w-full truncate text-body font-semibold text-text">{end.name}</span>
      <span className="text-caption text-faint">{t(`role.${role}`)}</span>
    </>
  );
}, sameValue);

function sequenceStep(
  step: ContractRowStep,
  lanes: readonly ContractDetailLane[],
  captions: StepCaptions | null,
  t: Translate,
): SequenceStep {
  const from = lanes[step.from]!.end;
  const to = lanes[step.to]!.end;

  return {
    key: step.key,
    from: step.from,
    to: step.to,
    dashed: step.dashed,
    srLabel: t('flowA11y', { from: from.name, to: to.name }),
    caption: stepCaption(step, captions, t),
    label:
      step.tags.length > 0 ? (
        <OutcomeTags step={step} all t={t} />
      ) : (
        <span>{stepLabel(step, t)}</span>
      ),
  };
}

/** У потока подпись говорит, чьи это сообщения; у остальных стрелок - что в них идёт. */
function stepCaption(
  step: ContractRowStep,
  captions: StepCaptions | null,
  t: Translate,
): string | undefined {
  const forward = step.from < step.to;
  const isRequest = step.key === FLOW_STEP_KEY.request;

  if (step.stream) {
    return t(isRequest || forward ? 'flow.streamRequests' : 'flow.streamResponses');
  }

  return captionText(captionOf(captions, isRequest, forward), t);
}

/** Текст подписи под стрелкой: обёртка из перевода или сам текст; без подписи - `undefined`. */
function captionText(caption: StepCaption | null | undefined, t: Translate): string | undefined {
  if (caption == null) {
    return undefined;
  }

  if (caption.key === null) {
    return caption.text;
  }

  return t(caption.key, { fields: caption.text });
}

/** Подпись стрелки: у запроса своя, у исхода - по направлению относительно стрелки связи. */
function captionOf(captions: StepCaptions | null, request: boolean, forward: boolean) {
  if (request) {
    return captions?.request;
  }

  if (forward) {
    return captions?.forward;
  }

  return captions?.backward;
}
