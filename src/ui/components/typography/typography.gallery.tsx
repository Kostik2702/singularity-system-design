import type { GalleryDefinition } from '../../../common/types/ui/gallery';

const sizes = [
  { token: 'display', px: 28, className: 'text-display' },
  { token: 'title', px: 15, className: 'text-title' },
  { token: 'lead', px: 14, className: 'text-lead' },
  { token: 'body', px: 13, className: 'text-body' },
  { token: 'caption', px: 12, className: 'text-caption' },
  { token: 'key', px: 11, className: 'text-key' },
];

const gallery: GalleryDefinition = {
  title: 'Typography',
  examples: sizes.map(({ token, px, className }) => ({
    name: `${token} ${px}`,
    render: () => (
      <p className={className} data-text-token={token}>
        Sample text Образец текста
      </p>
    ),
  })),
};

export default gallery;
