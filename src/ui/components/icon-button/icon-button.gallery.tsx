import type { ReactNode } from 'react';
import { IconButton } from './icon-button';

const sizes = [30, 24] as const;

const gallery: {
  title: string;
  examples: { name: string; render: () => ReactNode }[];
} = {
  title: 'IconButton',
  examples: [
    ...sizes.flatMap((size) => [
      {
        name: `${size} / normal`,
        render: () => <IconButton icon="settings" aria-label="Settings" size={size} />,
      },
      {
        name: `${size} / hover`,
        render: () => (
          <IconButton icon="settings" aria-label="Settings" size={size} data-preview-hover />
        ),
      },
      {
        name: `${size} / focus`,
        render: () => (
          <IconButton icon="settings" aria-label="Settings" size={size} data-preview-focus />
        ),
      },
      {
        name: `${size} / disabled`,
        render: () => <IconButton icon="settings" aria-label="Settings" size={size} disabled />,
      },
    ]),
    {
      name: 'variant default',
      render: () => <IconButton icon="plus" aria-label="Add" variant="default" />,
    },
    {
      name: 'variant primary',
      render: () => <IconButton icon="save" aria-label="Save" variant="primary" />,
    },
    {
      name: 'variant danger',
      render: () => <IconButton icon="close" aria-label="Delete" variant="danger" />,
    },
  ],
};

export default gallery;
