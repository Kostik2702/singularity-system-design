import { Switch } from './switch';
import type { GalleryDefinition } from '../../gallery/types';

const states = [
  { name: 'включён', checked: true },
  { name: 'выключен', checked: false },
];

const gallery: GalleryDefinition = {
  title: 'Switch',
  examples: states.flatMap(({ name, checked }) => [
    {
      name: `${name} / normal`,
      render: () => <Switch aria-label="Snap to grid" defaultChecked={checked} />,
    },
    {
      name: `${name} / hover`,
      render: () => (
        <Switch aria-label="Snap to grid" defaultChecked={checked} data-preview-hover />
      ),
    },
    {
      name: `${name} / focus`,
      render: () => (
        <Switch aria-label="Snap to grid" defaultChecked={checked} data-preview-focus />
      ),
    },
    {
      name: `${name} / disabled`,
      render: () => <Switch aria-label="Snap to grid" defaultChecked={checked} disabled />,
    },
  ]),
};

export default gallery;
