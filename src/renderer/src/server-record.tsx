import type { DataCommand, Row, Target } from '../../shared/account-data';

export function RecordForm({ target, row, save, cancel }: {
  target: Target; row?: Row; save(command: DataCommand): void; cancel(): void;
}) {
  return <form onSubmit={e => {
    e.preventDefault();
    const values = new FormData(e.currentTarget);
    const get = (key: string) => String(values.get(key) ?? '');
    const id = row?.id;
    const name = get('name');
    switch (target.kind) {
      case 'sessions': return save({ op: 'save', id, target: { ...target, body: { title: name } } });
      case 'messages': return save({ op: 'save', id, target: { ...target, body: { userName: name, message: get('message') } } });
      case 'artifacts': return save({ op: 'save', id, target: { ...target, body: { name, path: get('path'), visibility: Number(get('visibility')) } } });
      case 'providers': {
        const key = values.has('clear') ? '' : get('key') || undefined;
        const value = row && 'hasKey' in row && row.service ? row.service : get('service');
        const service = value === 'plusvibe' || value === 'polza' ? value : undefined;
        return save({ op: 'save', id, target: { ...target, body: { name, key, service } } });
      }
    }
  }}>
    <label>{target.kind === 'messages' ? 'Подпись' : 'Название'}
      <input required name="name" maxLength={{ sessions: row && 'syncKey' in row && row.syncKey ? 120 : 512, messages: 128, providers: 128, artifacts: 256 }[target.kind]}
        defaultValue={row && ('title' in row ? row.title : 'userName' in row ? row.userName : row.name)} />
    </label>
    {target.kind === 'messages' && <label>Сообщение<textarea required name="message" maxLength={524288} rows={6}
      defaultValue={row && 'message' in row ? row.message : ''} /></label>}
    {target.kind === 'artifacts' && <>
      <label>Путь<input required name="path" maxLength={4096} defaultValue={row && 'path' in row ? row.path : ''} /></label>
      <label>Видимость<select name="visibility" defaultValue={row && 'visibility' in row ? row.visibility : 0}>
        <option>0</option><option>1</option><option>2</option>
      </select></label>
    </>}
    {target.kind === 'providers' && <>
      <label>Сервис для ключа<select name="service" defaultValue={row && 'hasKey' in row ? row.service ?? '' : ''}
        disabled={!!(row && 'hasKey' in row && row.service)}>
        <option value="">Только хранение</option><option value="plusvibe">PlusVibeAPI</option><option value="polza">Polza.ai</option>
      </select></label>
      {row && 'hasKey' in row && !row.service && <p>Для привязки к сервису введи ключ заново. Без выбора сервиса можно просто переименовать запись.</p>}
      <label>Новый ключ для отправки на сервер (необязательно)<input name="key" type="password" autoComplete="new-password" maxLength={8192} /></label>
      {row && 'hasKey' in row && row.hasKey && <label><input name="clear" type="checkbox" />Удалить сохранённый ключ</label>}
    </>}
    <div><button>Сохранить на сервере</button><button type="button" onClick={cancel}>Отмена</button></div>
  </form>;
}
