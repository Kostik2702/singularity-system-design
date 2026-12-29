import { createContext } from 'react';

/** The id is not printed: the heading keeps it in `title`. */
export const PanelIdContext = createContext<string | undefined>(undefined);
