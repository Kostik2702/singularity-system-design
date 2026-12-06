import { ListItem } from './list-item';
import type { GalleryDefinition } from '../../gallery/types';

const variants = [
  { name: 'обычный', selected: false },
  { name: 'выбранный', selected: true },
];

const gallery: GalleryDefinition = {
  title: 'ListItem',
  examples: variants.flatMap(({ name, selected }) => [
    {
      name: `${name} / normal`,
      render: () => <ListItem selected={selected}>Chat Server</ListItem>,
    },
    {
      name: `${name} / hover`,
      render: () => (
        <ListItem selected={selected} data-preview-hover>
          Chat Server
        </ListItem>
      ),
    },
    {
      name: `${name} / focus`,
      render: () => (
        <ListItem selected={selected} data-preview-focus>
          Chat Server
        </ListItem>
      ),
    },
    {
      name: `${name} / disabled`,
      render: () => (
        <ListItem selected={selected} disabled>
          Chat Server
        </ListItem>
      ),
    },
  ]),
};

export default gallery;
