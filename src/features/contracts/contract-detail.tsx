import type { ContractDetailProps } from '@/common/types/features/contracts/contract-detail';
import type { EdgeEndInfo } from '@/common/types/features/contracts/slice';
import { copyLabels } from './copy-labels';
import { rowTitle } from './contract-row';
import { DetailScheme } from './detail-flow';
import { detailSections } from './detail-model';
import { ChainOpen, DetailHeader, DetailResponsibility, DetailWarnings } from './detail-parts';
import { SectionView } from './detail-sections';

/** Деталь в режиме чтения (ux.md §2.2, вариант A): схема, ответственность, разделы формы; пустого не показывает (FR-23). */
export function ContractDetail({ row, edge, lanes, onOpenOnEdge, editor, t }: ContractDetailProps) {
  const editing = editor !== undefined;
  const title = rowTitle(row, t);
  const contract = row.read.known ? row.read.contract : null;
  const sections = editing || contract === null ? [] : detailSections(contract);
  const { signature, flow } = row.description;
  const rawCaption = signature === '' ? title : signature;
  const copy = copyLabels(sections, flow === null ? rawCaption : null, t);
  const ends = { from: shownName(edge.from), to: shownName(edge.to) };

  return (
    <article
      data-testid="contract-detail"
      data-editing={editing ? 'true' : 'false'}
      className="flex flex-col gap-4"
    >
      <DetailHeader
        row={row}
        edge={edge}
        title={title}
        contract={contract}
        editing={editing}
        t={t}
      />
      <DetailScheme
        row={row}
        lanes={lanes}
        contract={contract}
        rawCaption={rawCaption}
        rawCopyName={copy.raw}
        t={t}
      />
      <DetailWarnings row={row} editing={editing} t={t} />
      {editing ? editor : null}
      <DetailResponsibility edge={edge} contract={contract} editing={editing} t={t} />
      {sections.map((section) => (
        <SectionView key={section.key} section={section} t={t} names={copy.names} ends={ends} />
      ))}
      <ChainOpen actions={onOpenOnEdge} t={t} />
    </article>
  );
}

/** A node without a name is shown by its id, as the export does. */
function shownName(end: EdgeEndInfo): string {
  return end.name.trim() === '' ? end.id : end.name;
}
