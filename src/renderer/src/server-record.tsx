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
        return save({ op: 'save', id, target: { ...target, body: { name, key } } });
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
      <label>Новый ключ для отправки на сервер (необязательно)<input name="key" type="password" autoComplete="new-password" maxLength={8192} /></label>
      {row && 'hasKey' in row && row.hasKey && <label><input name="clear" type="checkbox" />Удалить сохранённый ключ</label>}
    </>}
    <div><button>Сохранить на сервере</button><button type="button" onClick={cancel}>Отмена</button></div>
  </form>;
}
