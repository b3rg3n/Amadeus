export const demoCode = `import { describe, expect, it } from 'vitest';
import { getVisibleSessions } from './sessions';

describe('getVisibleSessions', () => {
  it('оставляет только сессии выбранного проекта', () => {
    const sessions = [
      { id: 'session-01', projectId: 'amadeus', title: 'Исправить тест фильтрации сессий для активного проекта', archived: false },
      { id: 'session-02', projectId: 'sandbox', title: 'Обзор тестового проекта', archived: false },
    ];

    expect(getVisibleSessions(sessions, 'amadeus')).toEqual([sessions[0]]);
  });
});`;
