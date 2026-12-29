import { useState } from 'react';
import type { GalleryExampleBodyProps } from '../../common/types/ui/gallery';
import { Button } from '../components/button';

/**
 * Пример с overlay (модальный Radix: прячет страницу от ассистивных технологий и блокирует
 * прокрутку) монтируется только по кнопке; остальные рисуются сразу.
 */
export function ExampleBody({ example, label }: GalleryExampleBodyProps) {
  const [shown, setShown] = useState(false);

  function handleToggle() {
    setShown((value) => !value);
  }

  if (!example.overlay) {
    return <>{example.render()}</>;
  }

  return (
    <>
      {shown ? example.render() : null}
      <Button data-gallery-show={label} onClick={handleToggle}>
        {shown ? 'Hide' : 'Show'}
      </Button>
    </>
  );
}
