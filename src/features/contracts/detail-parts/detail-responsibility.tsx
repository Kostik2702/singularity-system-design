import type { DetailResponsibilityProps } from '../../../common/types/features/contracts/contract-detail';
import { isFilled } from './is-filled';

/** Ответственность сторон в режиме чтения; пока не описана ни одна, раздела нет. */
export function DetailResponsibility({ edge, contract, editing, t }: DetailResponsibilityProps) {
  const responsibility = contract?.responsibility;
  const sides = [
    { end: edge.from, text: responsibility?.from },
    { end: edge.to, text: responsibility?.to },
  ];

  if (editing || !sides.some((side) => isFilled(side.text))) {
    return null;
  }

  return (
    <section data-section="responsibility" className="flex flex-col gap-2">
      <h3 className="text-body font-semibold text-text">{t('section.responsibility')}</h3>
      <div className="grid grid-cols-2 gap-4">
        {sides.map((side) => (
          <div key={side.end.id} className="flex flex-col gap-0.5">
            <span className="text-caption font-semibold text-muted">
              {t('responsibleRead', { node: side.end.name })}
            </span>
            {isFilled(side.text) ? (
              <span className="text-body whitespace-pre-wrap">{side.text}</span>
            ) : (
              <span className="text-body text-faint">{t('notDescribed')}</span>
            )}
          </div>
        ))}
      </div>
    </section>
  );
}
