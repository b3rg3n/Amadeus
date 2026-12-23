import type { Ref } from 'react';

export function ApiKeyRow({ name, hasKey, onRemove, inputRef, maxLength = 4096, optional = false, busy = false }: {
  name: string;
  hasKey: boolean;
  onRemove: (form: HTMLFormElement) => void;
  inputRef?: Ref<HTMLInputElement>;
  maxLength?: number;
  optional?: boolean;
  busy?: boolean;
}) {
  return <div className="api-key-row">
    <h3>{name}</h3>
    <input type="password" name="key" ref={inputRef} aria-label={`API-ключ ${name}`}
      placeholder={hasKey ? 'Новый API-ключ' : optional ? 'API-ключ (необязательно)' : 'API-ключ'}
      required={!optional} autoComplete="off" spellCheck={false} maxLength={maxLength} />
    <button className="accent-button" type="submit">{busy ? 'Сохранение…' : hasKey ? 'Заменить' : 'Сохранить'}</button>
    <button type="button" disabled={!hasKey} onClick={event => onRemove(event.currentTarget.form!)} aria-label={`Удалить ключ ${name}`}>Удалить</button>
  </div>;
}
