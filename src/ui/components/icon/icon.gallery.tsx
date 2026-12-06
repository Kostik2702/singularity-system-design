import type { ReactNode } from 'react';
import { Icon, iconNames } from './icon';

const gallery: {
  title: string;
  examples: { name: string; render: () => ReactNode }[];
} = {
  title: 'Icon',
  examples: [
    ...iconNames.map((name) => ({
      name,
      render: () => (
        <span className="inline-flex items-center gap-2 text-body text-text">
          <Icon name={name} />
          {name}
        </span>
      ),
    })),
    {
      name: 'size md (20)',
      render: () => <Icon name="settings" size="md" className="text-accent" />,
    },
    {
      name: 'labelled (role=img)',
      render: () => <Icon name="save" aria-label="Save" />,
    },
  ],
};

export default gallery;
