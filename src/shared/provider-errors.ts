export const providerErrors = [
  'no-key', 'unauthorized', 'forbidden', 'rate-limited', 'network', 'unavailable',
  'balance', 'quota', 'context-limit', 'invalid-request', 'unsupported-parameters',
  'not-found', 'payload-too-large', 'timeout', 'overloaded', 'gateway', 'incomplete-stream', 'output-limit', 'content-filter',
] as const;
export type ProviderError = typeof providerErrors[number];

export const providerMessages: Record<ProviderError, string> = {
  'no-key': 'Добавьте API-ключ в настройках подключения.',
  unauthorized: 'Провайдер не принял ключ. Проверьте или замените его.',
  forbidden: 'Провайдер запретил доступ. Проверьте права ключа.',
  'rate-limited': 'Слишком много запросов. Попробуйте позже.',
  network: 'Не удалось связаться с провайдером. Проверьте адрес API и подключение к сети.',
  unavailable: 'Не удалось получить полный ответ провайдера.',
  balance: 'Недостаточно средств. Проверьте баланс провайдера.',
  quota: 'Исчерпана квота. Проверьте лимиты ключа и тарифа.',
  'context-limit': 'Превышен размер контекста модели. Сократите запрос или начните новую сессию.',
  'invalid-request': 'Провайдер отклонил запрос. Проверьте модель и формат входных данных.',
  'unsupported-parameters': 'Провайдер не принял параметры запроса. Проверьте возможности модели.',
  'not-found': 'Модель или адрес API не найдены. Проверьте подключение и обновите список моделей.',
  'payload-too-large': 'Запрос слишком большой. Сократите текст или уменьшите вложения.',
  timeout: 'Истекло время ожидания ответа провайдера. Попробуйте ещё раз.',
  overloaded: 'Провайдер перегружен. Повторите запрос позже.',
  'output-limit': 'Генерация остановлена по лимиту токенов. Ответ может быть неполным.',
  'incomplete-stream': 'Поток ответа прервался. Ответ может быть неполным. Проверьте соединение перед повторной отправкой — провайдер мог учесть запрос.',
  'content-filter': 'Провайдер остановил генерацию из-за фильтра содержимого.',
  gateway: 'Ошибка шлюза провайдера. Повторите запрос позже.',
};
