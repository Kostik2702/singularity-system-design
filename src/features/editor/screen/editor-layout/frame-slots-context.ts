import { createContext } from 'react';
import type { EditorFrameSlots } from '../../../../common/types/features/editor/editor-frame-slots';

export const FrameSlotsContext = createContext<EditorFrameSlots | null>(null);
