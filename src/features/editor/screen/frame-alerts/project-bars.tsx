import { createContext, useContext, type ReactNode } from 'react';
import type { ProjectBarsProps } from '../../../../common/types/features/editor/frame-alerts';
import { BarArea } from './bar-area';
import { OpeningBars } from './opening-bars';
import { SharedFileBars } from './shared-file-bars';
import { SheetLimitBar } from './sheet-limit-bar';

/** The bar of a lost schema, the last of `ProjectBars` (SSD-835): made above the views, shown in any of them. */
export const LostSchemaBar = createContext<ReactNode>(null);

/**
 * The bars that stand above every other message, with a schema open or not, all yellow and in one area. A new one
 * is a line here, top to bottom: shared file, links of Note, extra records, sheet limit, lost schema (SSD-835,
 * SSD-186, SSD-198); `children` stand last.
 */
export function ProjectBars({ store, opened, children }: ProjectBarsProps) {
  const lost = useContext(LostSchemaBar);

  return (
    <BarArea>
      <SharedFileBars />
      {store ? <OpeningBars store={store} opened={opened} /> : null}
      {store ? <SheetLimitBar store={store} /> : null}
      {lost}
      {children}
    </BarArea>
  );
}
