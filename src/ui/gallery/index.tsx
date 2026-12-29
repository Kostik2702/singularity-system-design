import { useState } from 'react';
import type { GalleryModule, GalleryExampleBodyProps } from '../../common/types/ui/gallery';
import type { ResolvedTheme } from '../../common/types/ui/theme';
import { THEME_MODE } from '../../common/constants/shared/theme-mode';
import { Button } from '../components/button';
import { SegmentedControl } from '../components/segmented';
import { applyTheme, THEME_ATTRIBUTE } from '../theme';

const modules = import.meta.glob<GalleryModule>('../components/*/*.gallery.tsx', {
  eager: true,
});

// Устойчивый порядок: по алфавиту title, а не по порядку обхода файлов.
const galleries = Object.values(modules)
  .map((mod) => mod.default)
  .sort((a, b) => a.title.localeCompare(b.title));

const themeOptions = [
  { value: 'dark', label: 'dark' },
  { value: 'light', label: 'light' },
];

function currentTheme(): ResolvedTheme {
  return document.documentElement.getAttribute(THEME_ATTRIBUTE) === 'light'
    ? THEME_MODE.light
    : THEME_MODE.dark;
}

/**
 * Пример с overlay (модальный Radix: прячет страницу от ассистивных технологий и блокирует
 * прокрутку) монтируется только по кнопке; остальные рисуются сразу.
 */
function ExampleBody({ example, label }: GalleryExampleBodyProps) {
  const [shown, setShown] = useState(false);

  if (!example.overlay) {
    return <>{example.render()}</>;
  }

  return (
    <>
      {shown ? example.render() : null}
      <Button data-gallery-show={label} onClick={() => setShown((value) => !value)}>
        {shown ? 'Hide' : 'Show'}
      </Button>
    </>
  );
}

/** Страница ?gallery: все примеры всех компонентов, сверху переключатель темы. */
export default function Gallery() {
  const [theme, setTheme] = useState<ResolvedTheme>(currentTheme);

  return (
    <main className="flex min-h-screen flex-col gap-6 bg-canvas p-6 text-text">
      <header className="flex items-center gap-4">
        <h1 className="text-title">Gallery</h1>
        <SegmentedControl
          aria-label="Theme"
          data-testid="gallery-theme"
          options={themeOptions}
          value={theme}
          onValueChange={(value) => {
            const next = value === 'light' ? 'light' : 'dark';

            applyTheme(next);
            setTheme(next);
          }}
        />
      </header>
      {galleries.map((gallery) => (
        <section key={gallery.title} className="flex flex-col gap-3">
          <h2 className="text-title">{gallery.title}</h2>
          <div className="flex flex-wrap items-start gap-3">
            {gallery.examples.map((example) => {
              const label = `${gallery.title} / ${example.name}`;

              return (
                <figure
                  key={example.name}
                  data-gallery-item={label}
                  className="flex flex-col items-start gap-2 rounded-md border border-border p-3"
                >
                  <figcaption className="text-caption text-muted">{label}</figcaption>
                  <ExampleBody example={example} label={label} />
                </figure>
              );
            })}
          </div>
        </section>
      ))}
    </main>
  );
}
