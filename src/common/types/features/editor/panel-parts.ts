import type { ReactNode } from 'react';
import type { InspectorProps } from './inspector';
import type { OtherProperty } from './other-properties';

export interface OtherPropertiesProps {
  items: readonly OtherProperty[];
}

export interface PanelFooterProps {
  id: string;
  deleteLabel: string;
  onDelete(): void;
}

export interface NodeIconProps {
  typeKey: string;
}

export interface PanelHeaderProps {
  icon: ReactNode;
  title: string;
  caption: string;
}

export interface EdgeEndButtonProps extends Pick<InspectorProps, 'schema' | 'onSelect'> {
  label: string;
  testId: string;
  nodeId: string;
}
