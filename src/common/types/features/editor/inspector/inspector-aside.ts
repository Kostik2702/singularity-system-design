import type { ReactNode } from 'react';
import type { ValueOf } from '@/common/types/shared/value-of';
import type { INSPECTOR_MODE } from '@/common/constants/features/editor/inspector-mode';

export type InspectorMode = ValueOf<typeof INSPECTOR_MODE>;

export interface InspectorAsideProps {
  mode: InspectorMode;
  children: ReactNode;
}
