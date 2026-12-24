export interface GenerationAdapter {
  warning?(headers: Headers): string | undefined;
}

export const plusVibeGeneration: GenerationAdapter = {
  warning(headers) {
    if (/param_dropped:tools(?:[.\s,;]|$)/i.test(headers.get('x-plusvibe-warnings') ?? '')) {
      return 'PlusVibeAPI сообщил, что убрал инструменты из запроса к модели';
    }
  },
};
