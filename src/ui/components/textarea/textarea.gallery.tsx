import type { GalleryDefinition } from '../../gallery/types';
import { Textarea } from './textarea';

const text = 'Holds client connections.';

const gallery: GalleryDefinition = {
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
