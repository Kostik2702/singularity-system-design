import type { ReactNode } from 'react';
import type { ValueOf } from '../../shared/value-of';
import type { INSPECTOR_MODE } from '../../../constants/features/inspector-mode';

export type InspectorMode = ValueOf<typeof INSPECTOR_MODE>;

export interface InspectorAsideProps {
  mode: InspectorMode;
  children: ReactNode;
}
