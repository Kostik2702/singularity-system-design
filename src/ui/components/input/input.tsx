import { useId } from 'react';
import type { InputProps } from '@/common/types/ui/components/input';
import { joinClassNames, fieldClass } from '@/ui/components/styles';

export function Input({ label, isLabelHidden = false, id, className, ...rest }: InputProps) {
  const autoId = useId();
  const inputId = id ?? autoId;

  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={inputId} className={isLabelHidden ? 'sr-only' : 'text-caption text-muted'}>
        {label}
      </label>
      <input
        {...rest}
        id={inputId}
        className={joinClassNames('h-control-md', fieldClass, className)}
      />
    </div>
  );
}
