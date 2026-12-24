import { describe, expect, it } from 'vitest';
import { attachmentsSchema } from '../../../shared/attachment';
import { codeSelection } from './code-selection';

const range = { startLineNumber: 4, endLineNumber: 7, endColumn: 1 };

describe('Выделение → чат', () => {
  it('сохраняет точный снимок и не включает пустую последнюю строку в диапазон', () => {
    const text = '  foo();\r\n\r\n  // тест\r\n';
    const file = codeSelection(text, range, 'csharp', { path: 'src\\Test.cs', dirty: true });
    expect(file.name).toBe('● Test.cs · 4–6');
    expect(file.content).toBe(`Выделение: src/Test.cs · строки 4–6 · csharp · не сохранено\n${text}`);
    expect(attachmentsSchema.parse(JSON.parse(JSON.stringify([file])))).toEqual([file]);
  });
  it('различает черновик и сохранённый файл', () => {
    const line = { ...range, endLineNumber: 4, endColumn: 2 };
    expect(codeSelection('x', line, 'typescript').name).toBe('● Черновик · 4');
    const saved = codeSelection('x', line, 'typescript', { path: 'x.ts', dirty: false });
    expect(saved.name).toBe('x.ts · 4');
    expect(saved.content).not.toContain('не сохранено');
  });
  it('не прикладывает пустое выделение и абсолютные пути', () => {
    expect(() => codeSelection('  ', range, 'json')).toThrow();
    for (const path of ['C:\\work\\a.ts', '/home/a.ts', '../a.ts']) {
      expect(() => codeSelection('a', range, 'typescript', { path, dirty: false })).toThrow();
    }
  });
});
