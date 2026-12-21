import type { ChatEvent, ChatRequest } from '../shared/chat';
import { PLUSVIBE_PROFILE } from '../shared/plusvibe';
import { createOpenAIClient } from './plusvibe-client';

export async function* streamPlusVibeChat(
  apiKey: string | null,
  request: ChatRequest,
  signal: AbortSignal,
  fetchRequest = globalThis.fetch,
  baseURL: string = PLUSVIBE_PROFILE.baseURL,
): AsyncGenerator<Extract<ChatEvent, { type: 'text' | 'usage' }>> {
  const { modelId, messages, sessionId, runId } = request;
  const client = createOpenAIClient(baseURL, apiKey, 60_000, fetchRequest);
  const stream = await client.chat.completions.create({
    model: modelId,
    messages,
    stream: true,
  }, { signal });

  let finished = false;
  for await (const chunk of stream) {
    const choice = chunk.choices?.find((item) => item.index === 0);
    if (typeof choice?.delta?.content === 'string' && choice.delta.content) {
      yield { sessionId, runId, type: 'text', text: choice.delta.content };
    }
    if (choice?.finish_reason) finished = true;

    const usage = chunk.usage;
    if (usage && Number.isSafeInteger(usage.prompt_tokens) && usage.prompt_tokens >= 0
      && Number.isSafeInteger(usage.completion_tokens) && usage.completion_tokens >= 0) {
      yield { sessionId, runId, type: 'usage', inputTokens: usage.prompt_tokens, outputTokens: usage.completion_tokens };
    }
  }
  if (!finished) throw new Error('Поток завершился без результата');
}
