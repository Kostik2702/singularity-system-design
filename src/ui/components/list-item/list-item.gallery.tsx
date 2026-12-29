import type { GalleryDefinition } from '../../../common/types/ui/gallery';
import { ListItem } from './list-item';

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

const multiline = (
  <span className="flex flex-col gap-0.5">
    <span>Login</span>
    <span className="text-caption text-muted">POST /login → 200, 401</span>
    <span className="text-caption text-muted">Auth service → Web client</span>
  </span>
);

gallery.examples.push(
  { name: 'auto / normal', render: () => <ListItem size="auto">{multiline}</ListItem> },
  {
    name: 'auto / hover',
    render: () => (
      <ListItem size="auto" data-preview-hover>
        {multiline}
      </ListItem>
    ),
  },
  {
    name: 'auto / focus',
    render: () => (
      <ListItem size="auto" data-preview-focus>
        {multiline}
      </ListItem>
    ),
  },
  {
    name: 'auto / disabled',
    render: () => (
      <ListItem size="auto" disabled>
        {multiline}
      </ListItem>
    ),
  },
  {
    name: 'auto / selected',
    render: () => (
      <ListItem size="auto" selected>
        {multiline}
      </ListItem>
    ),
  },
);

export default gallery;
