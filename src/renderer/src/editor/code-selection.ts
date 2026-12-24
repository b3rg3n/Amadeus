import type { Attachment } from '../../../shared/attachment';

type Range = { startLineNumber: number; endLineNumber: number; endColumn: number };

export function codeSelection(text: string, range: Range, language: string, tab?: { path: string; dirty: boolean }): Attachment {
  if (!text.trim()) throw new Error('Сначала выделите код в редакторе.');
  const path = tab?.path.replaceAll('\\', '/') ?? 'Черновик';
  if (/^(?:\/|[a-z]:)|(?:^|\/)\.\.(?:\/|$)|[\r\n]/i.test(path)) throw new Error('Нужен путь относительно проекта.');
  const start = range.startLineNumber;
  const end = Math.max(start, range.endLineNumber - Number(range.endColumn === 1));
  const lines = start === end ? `${start}` : `${start}–${end}`;
  const title = `${!tab || tab.dirty ? '● ' : ''}${path.split('/').pop()} · ${lines}`;
  const name = title.length <= 255 ? title : `Фрагмент · ${lines}`;
  const header = `Выделение: ${path} · строки ${lines} · ${language}${!tab || tab.dirty ? ' · не сохранено' : ''}`;
  return { type: 'text', name, content: `${header}\n${text}` };
}
