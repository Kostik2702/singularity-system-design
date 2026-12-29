import type { EdgeButtonsProps } from '../../../common/types/features/contracts/contract-list';
import { Button } from '../../../ui/components/button';

/** Переходы на связи цепочки: пустая цепочка и FR-81 открывают ту же выборку одной связи. */
export function EdgeButtons({
  model,
  edges,
  t,
  onOpenEdge,
  labelKey = 'openEdge',
}: EdgeButtonsProps) {
  const [publisher, queue, reader] = model.lanes;
  const [publishing, reading] = edges;

  return (
    <div className="flex flex-wrap justify-center gap-2">
      {publishing !== undefined && publisher !== undefined && queue !== undefined ? (
        <Button onClick={() => onOpenEdge(publishing.id)}>
          {t(labelKey, { from: publisher.name, to: queue.name })}
        </Button>
      ) : null}
      {reading !== undefined && queue !== undefined && reader !== undefined ? (
        <Button onClick={() => onOpenEdge(reading.id)}>
          {t(labelKey, { from: queue.name, to: reader.name })}
        </Button>
      ) : null}
    </div>
  );
}
