import type { DetailArrows } from '@/common/types/features/contracts/contract-detail';
import type { StepCaption, StepCaptions } from '@/common/types/features/contracts/detail-model';
import type { ContractRowStep } from '@/common/types/features/contracts/rows';
import type { Translate } from '@/common/types/features/contracts/translate';
import type { SequenceStep } from '@/common/types/ui/components/sequence';
import { FLOW_STEP_KEY } from '@/common/constants/features/contracts/flow-step-key';
import { OutcomeTags, stepLabel } from '@/features/contracts/contract-row';
import { requireAt } from '@/features/contracts/require-at';

export function sequenceStep(
  { lanes, captions, t }: DetailArrows,
  step: ContractRowStep,
): SequenceStep {
  const from = requireAt(lanes, step.from).end;
  const to = requireAt(lanes, step.to).end;

  return {
    key: step.key,
    from: step.from,
    to: step.to,
    isDashed: step.isDashed,
    screenReaderLabel: t('flowA11y', { from: from.name, to: to.name }),
    caption: stepCaption(step, captions, t),
    label:
      step.tags.length > 0 ? (
        <OutcomeTags step={step} shouldShowAll t={t} />
      ) : (
        <span>{stepLabel(step, t)}</span>
      ),
  };
}

function stepCaption(
  step: ContractRowStep,
  captions: StepCaptions | null,
  t: Translate,
): string | undefined {
  const isForward = step.from < step.to;
  const isRequest = step.key === FLOW_STEP_KEY.request;

  if (step.isStream) {
    return t(isRequest || isForward ? 'flow.streamRequests' : 'flow.streamResponses');
  }

  return captionText(captionOf(captions, isRequest, isForward), t);
}

function captionText(caption: StepCaption | null | undefined, t: Translate): string | undefined {
  if (caption === null || caption === undefined) {
    return undefined;
  }

  if (caption.key === null) {
    return caption.text;
  }

  return t(caption.key, { fields: caption.text });
}

function captionOf(captions: StepCaptions | null, isRequest: boolean, isForward: boolean) {
  if (isRequest) {
    return captions?.request;
  }

  if (isForward) {
    return captions?.forward;
  }

  return captions?.backward;
}
