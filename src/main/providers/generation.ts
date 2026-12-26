export interface GenerationAdapter {
  warning?(headers: Headers): string | undefined;
}

export const plusVibeGeneration: GenerationAdapter = {
  warning(headers) {
    const value = headers.get('x-plusvibe-warnings') ?? '';
    const dropped = [];
    if (/param_dropped:tools(?:[.\s,;]|$)/i.test(value)) dropped.push('инструменты');
    if (/param_dropped:temperature(?:[.\s,;]|$)/i.test(value)) dropped.push('температуру');
    if (/param_dropped:reasoning_effort(?:[.\s,;]|$)/i.test(value)) dropped.push('уровень рассуждения');
    if (dropped.length) return `PlusVibeAPI сообщил, что убрал ${dropped.join(', ')} из запроса к модели`;
  },
};
