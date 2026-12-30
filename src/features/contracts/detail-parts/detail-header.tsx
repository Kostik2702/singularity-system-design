import type { DetailHeaderProps } from '@/common/types/features/contracts/contract-detail';
import { Marks, marksOf } from '@/features/contracts/marks';
import { isFilled } from './is-filled';

export function DetailHeader({ row, edge, title, contract, isEditing, t }: DetailHeaderProps) {
  const { description } = row;
  const signature = description.flow?.request.label ?? description.signature;
  const summary = isEditing ? undefined : contract?.description;

  return (
    <header className="flex flex-col gap-1">
      {/* an unnamed gRPC or a long path wraps in the heading instead of stretching the view */}
      <h2
        data-focus="detail"
        tabIndex={-1}
        className="text-title wrap-anywhere text-text outline-none"
      >
        {title}
      </h2>
      <div className="flex flex-wrap items-center gap-2 text-caption text-muted">
        {signature !== '' && signature !== title ? (
          <span className="font-mono text-mono">{signature}</span>
        ) : null}
        <Marks marks={marksOf(row, edge, t)} />
      </div>
      {isFilled(summary) ? (
        <p className="m-0 text-body whitespace-pre-wrap text-muted">{summary}</p>
      ) : null}
    </header>
  );
}
