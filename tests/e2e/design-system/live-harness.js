// Страница ?gallery показывает Dialog и Tooltip только как «встроенные» превью (inline, всегда открыты):
// живое поведение (Escape, возврат фокуса, показ по фокусу) в галерее недоступно.
// Этот модуль подгружается в страницу через Vite (/@fs/...) и монтирует НАСТОЯЩИЕ компоненты
// в обычном (не inline) режиме. Он только собирает их вместе, логики продукта здесь нет.
import { createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { Button } from '@/ui/components/button';
import { Dialog, DialogClose } from '@/ui/components/dialog';
import { Tooltip } from '@/ui/components/tooltip';

export function mountLive(container) {
  createRoot(container).render(
    createElement(
      'main',
      { 'data-testid': 'live', className: 'flex flex-col gap-4 bg-canvas p-6 text-text' },
      createElement('h1', { className: 'text-title' }, 'Live'),
      createElement(Dialog, {
        trigger: createElement(Button, null, 'Open dialog'),
        title: 'Delete sheet',
        description: 'The sheet and all its nodes will be removed.',
        actions: createElement(
          'div',
          { className: 'flex gap-2' },
          createElement(
            DialogClose,
            { asChild: true },
            createElement(Button, { variant: 'quiet' }, 'Cancel'),
          ),
          createElement(
            DialogClose,
            { asChild: true },
            createElement(Button, { variant: 'primary' }, 'Delete'),
          ),
        ),
      }),
      createElement(Tooltip, {
        content: 'Undo last change',
        children: createElement(Button, null, 'Undo'),
      }),
      createElement(Button, null, 'Other'),
    ),
  );
}
