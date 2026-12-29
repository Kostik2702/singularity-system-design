import type {
  DetailArrows,
  DetailSchemeProps,
} from '../../../common/types/features/contracts/contract-detail';
import type { ContractRead } from '../../../common/types/model/contracts/contract-read';
import type { SequenceLane } from '../../../common/types/ui/sequence';
import { unmarkExactNumbers } from '../../../model/contracts';
import { CodeBlock } from '../../../ui/components/code-block';
import { Sequence } from '../../../ui/components/sequence';
import { stepCaptions } from '../detail-model';
import { Lane } from './lane';
import { sequenceStep } from './sequence-step';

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
  const arrows: DetailArrows = { lanes, captions, t };
  const steps = row.steps.map((step) => sequenceStep(arrows, step));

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
