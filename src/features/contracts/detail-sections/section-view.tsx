import type { DetailSectionViewProps } from '../../../common/types/features/contracts/contract-detail';
import { ItemView } from './item-view';

export function SectionView({ section, t, names, ends }: DetailSectionViewProps) {
  return (
    <section data-section={section.key} className="flex flex-col gap-2">
      <h3 className="text-body font-semibold text-text">{t(section.title)}</h3>
      {section.items.map((item, i) => (
        <ItemView key={i} item={item} t={t} names={names} ends={ends} />
      ))}
    </section>
  );
}
