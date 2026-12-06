import type { ReactNode } from 'react';
import { Textarea } from './textarea';

const text = 'Holds client connections.';

const gallery: {
  title: string;
  examples: { name: string; render: () => ReactNode }[];
} = {
  title: 'Textarea',
  examples: [
    { name: 'normal', render: () => <Textarea label="Description" defaultValue={text} /> },
    {
      name: 'placeholder',
      render: () => <Textarea label="Description" placeholder="What the node does" />,
    },
    {
      name: 'hover',
      render: () => <Textarea label="Description" defaultValue={text} data-preview-hover />,
    },
    {
      name: 'focus',
      render: () => <Textarea label="Description" defaultValue={text} data-preview-focus />,
    },
    {
      name: 'disabled',
      render: () => <Textarea label="Description" defaultValue={text} disabled />,
    },
  ],
};

export default gallery;
