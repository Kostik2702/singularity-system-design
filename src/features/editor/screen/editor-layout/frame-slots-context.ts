import { createContext } from 'react';
import type { EditorFrameSlots } from '@/common/types/features/editor/screen/editor-frame-slots';

export const FrameSlotsContext = createContext<EditorFrameSlots | null>(null);
