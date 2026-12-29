import { useContext } from 'react';
import type { PanelHeaderProps } from '../../../../common/types/features/editor/panel-parts';
import { PanelIdContext } from './panel-id';

export function Header({ icon, title, caption }: PanelHeaderProps) {
  const id = useContext(PanelIdContext);

  return (
    <div className="flex items-center gap-2.5">
      {icon}
      <div className="flex min-w-0 flex-col">
        <h2 data-testid="inspector-title" title={id} className="truncate text-title text-text">
          {title}
        </h2>
        <span className="text-caption text-faint">{caption}</span>
      </div>
    </div>
  );
}
