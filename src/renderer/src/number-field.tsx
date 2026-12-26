import { useId } from 'react';

type Props = {
  label: string; hint?: string; value: string | number; onValue: (value: string) => void;
  name?: string; min: number; max?: number; increment?: number; placeholder: string;
  required?: boolean; disabled?: boolean;
};

export function NumberField({ label, hint, value, onValue, increment = 1, ...input }: Props) {
  const id = useId();
  const current = value === '' ? input.min : Number(value);
  function adjust(direction: number) {
    const next = value === '' ? input.min : Number((current + direction * increment).toPrecision(15));
    onValue(String(Math.max(input.min, Math.min(input.max ?? Infinity, next))));
  }
  return <div className="limit-field number-field">
    <label htmlFor={id}>{label}{hint && <> <small>{hint}</small></>}</label>
    <div className="number-control">
      <input {...input} id={id} type="number" step={increment === 1 ? 1 : 'any'} value={value}
        onChange={event => onValue(event.target.value)} onKeyDown={event => {
          if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
          event.preventDefault();
          adjust(event.key === 'ArrowUp' ? 1 : -1);
        }} />
      <div className="number-actions">
        {[1, -1].map(direction => {
          const up = direction > 0;
          const title = up ? 'Увеличить' : 'Уменьшить';
          const atLimit = up ? current >= (input.max ?? Infinity) : current <= input.min;
          return <button type="button" key={direction} title={title} aria-label={`${title}: ${label}`}
            disabled={input.disabled || (value !== '' && atLimit)} onClick={() => adjust(direction)}>
            <svg aria-hidden="true" width="12" height="8" viewBox="0 0 12 8" fill="none">
              <path d={up ? 'M2 6L6 2L10 6' : 'M2 2L6 6L10 2'} stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>;
        })}
      </div>
    </div>
  </div>;
}
