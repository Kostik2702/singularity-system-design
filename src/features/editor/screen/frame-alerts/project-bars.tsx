import { createContext, useContext, type ReactNode } from 'react';
import type { ProjectBarsProps } from '@/common/types/features/editor/screen/frame-alerts';
import { BarArea } from './bar-area';
import { OpeningBars } from './opening-bars';
import { SharedFileBars } from './shared-file-bars';
import { SheetLimitBar } from './sheet-limit-bar';

/** Made above the views, shown in any of them. */
export const LostSchemaBar = createContext<ReactNode>(null);

/**
 * These bars stand above every other message, with a schema open or not. The order of the lines is
 * the order on the screen; `children` stand last.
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
