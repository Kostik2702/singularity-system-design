import type { GalleryDefinition } from '@/common/types/ui/gallery';
import { Input } from './input';

const gallery: GalleryDefinition = {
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
    {
      name: 'hideLabel',
      render: () => <Input label="Field name" isLabelHidden defaultValue="username" />,
    },
    {
      name: 'hideLabel / focus',
      render: () => (
        <Input label="Field name" isLabelHidden defaultValue="username" data-preview-focus />
      ),
    },
  ],
};

export default gallery;
