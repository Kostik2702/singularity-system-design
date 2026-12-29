import type {
  ChainOpenProps,
  DetailHeaderProps,
  DetailResponsibilityProps,
  DetailWarningsProps,
} from '../../common/types/features/contracts/contract-detail';
import { Button } from '../../ui/components/button';
import { Notice } from '../../ui/components/notice';
import { rowWarningTexts } from './detail-model';
import { Marks, marksOf } from './marks';

export function DetailHeader({ row, edge, title, contract, editing, t }: DetailHeaderProps) {
  const { description } = row;
  const signature = description.flow?.request.label ?? description.signature;
  const summary = editing ? undefined : contract?.description;

  return (
    <header className="flex flex-col gap-1">
      {/* безымянный gRPC или длинный путь в заголовке переносятся, а не растягивают вид */}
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

function isFilled(text: string | undefined): boolean {
  return (text ?? '').trim() !== '';
}

/** Предупреждения строки; в правке они стоят под своими полями. */
export function DetailWarnings({ row, editing, t }: DetailWarningsProps) {
  const texts = rowWarningTexts(row, t);

  if (editing || texts.length === 0) {
    return null;
  }

  return (
    <section data-section="warnings" className="flex flex-col gap-2">
      <h3 className="sr-only">{t('section.warnings')}</h3>
      {texts.map((text, i) => (
        <Notice key={`${i}-${text}`} view="inline" tone="warning">
          {text}
        </Notice>
      ))}
    </section>
  );
}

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

/** Переходы цепочки «Открыть на связи …». */
export function ChainOpen({ actions, t }: ChainOpenProps) {
  if (actions === undefined) {
    return null;
  }

  return (
    <section data-section="chain-open" className="flex flex-wrap gap-2">
      <h3 className="sr-only">{t('section.chainOpen')}</h3>
      {actions.map((go) => (
        <Button key={go.key} onClick={go.open}>
          {go.label}
        </Button>
      ))}
    </section>
  );
}
