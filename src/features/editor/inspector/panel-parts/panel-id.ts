import { createContext } from 'react';

/** The id of the node or edge the panel shows: it is not printed, the heading keeps it in `title`. */
export const PanelIdContext = createContext<string | undefined>(undefined);
