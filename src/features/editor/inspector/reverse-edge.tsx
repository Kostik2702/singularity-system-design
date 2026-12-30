import type { ReverseEdgeProps } from '@/common/types/features/editor/inspector/edge-panel';
import { useTranslation } from '@/i18n';
import { Button } from '@/ui/components/button';

export function ReverseEdge({ edge, hintId, onReverseEdge, isReversePending }: ReverseEdgeProps) {
  const { t } = useTranslation();
  const isLoop = edge.from.node === edge.to.node;
  const isInert = isLoop || isReversePending === true;

  function reverse() {
    if (isInert) {
      return;
    }

    void onReverseEdge?.(edge.id);
  }

  if (!onReverseEdge) {
    return null;
  }

  return (
    <>
      {/*
        `aria-disabled` and not `disabled`: a button that cannot act still takes the focus and is read
        out
      */}
      <Button
        data-testid="inspector-reverse"
        aria-disabled={isInert ? true : undefined}
        aria-busy={isReversePending ? true : undefined}
        aria-describedby={isLoop ? hintId : undefined}
        onClick={reverse}
      >
        {t('editor.inspector.reverseEdge')}
      </Button>
      {isLoop ? (
        <p id={hintId} data-testid="inspector-reverse-loop" className="text-caption text-muted">
          {t('editor.inspector.reverseLoop')}
        </p>
      ) : null}
    </>
  );
}
