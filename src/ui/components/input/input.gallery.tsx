import type { ReactNode } from 'react';
import { Input } from './input';

const gallery: {
  title: string;
  examples: { name: string; render: () => ReactNode }[];
} = {
  title: 'Input',
  examples: [
    { name: 'normal', render: () => <Input label="Name" defaultValue="Chat Server" /> },
    { name: 'placeholder', render: () => <Input label="Name" placeholder="Node name" /> },
    {
      name: 'hover',
      render: () => <Input label="Name" defaultValue="Chat Server" data-preview-hover />,
    },
    {
      name: 'focus',
      render: () => <Input label="Name" defaultValue="Chat Server" data-preview-focus />,
    },
    {
      name: 'disabled',
      render: () => <Input label="Name" defaultValue="Chat Server" disabled />,
    },
  ],
};

export default gallery;
