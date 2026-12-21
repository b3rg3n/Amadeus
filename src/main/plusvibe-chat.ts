import type { ChatEvent, ChatRequest } from '../shared/chat';
import { PLUSVIBE_PROFILE } from '../shared/plusvibe';
import { createOpenAIClient } from './plusvibe-client';
import type { ChatCompletionMessageFunctionToolCall, ChatCompletionMessageParam, ChatCompletionTool } from 'openai/resources/chat/completions';

export const MAX_TOOL_CALLS = 20;
export class AgentLimitError extends Error {}

interface ToolRound {
  messages: ChatCompletionMessageParam[];
  tools: ChatCompletionTool[];
}

type StreamEvent = Extract<ChatEvent, { type: 'text' | 'usage' }>
  | { type: 'toolCalls'; calls: ChatCompletionMessageFunctionToolCall[]; content: string };

export async function* streamPlusVibeChat(
  apiKey: string | null,
  request: ChatRequest,
  signal: AbortSignal,
  fetchRequest = globalThis.fetch,
  baseURL: string = PLUSVIBE_PROFILE.baseURL,
  round?: ToolRound,
): AsyncGenerator<StreamEvent> {
  const { modelId, messages, sessionId, runId } = request;
  const client = createOpenAIClient(baseURL, apiKey, 60_000, fetchRequest);
  const stream = await client.chat.completions.create({
    model: modelId,
    messages: round?.messages ?? messages,
    stream: true,
    ...(round && { tools: round.tools }),
  }, { signal });

  let finishReason: string | null = null;
  let content = '';
  const calls = new Map<number, ChatCompletionMessageFunctionToolCall>();
  for await (const chunk of stream) {
    const choice = chunk.choices?.find((item) => item.index === 0);
    if (typeof choice?.delta?.content === 'string' && choice.delta.content) {
      if (round) content += choice.delta.content;
      yield { sessionId, runId, type: 'text', text: choice.delta.content };
    }
    if (choice?.finish_reason) finishReason = choice.finish_reason;
    for (const delta of choice?.delta?.tool_calls ?? []) {
      if (!round || !Number.isSafeInteger(delta.index) || delta.index < 0 || (delta.type && delta.type !== 'function')) {
        throw new Error('Некорректный вызов инструмента');
      }
      if (delta.index >= MAX_TOOL_CALLS) throw new AgentLimitError();
      const call = calls.get(delta.index) ?? { type: 'function', id: '', function: { name: '', arguments: '' } };
      call.id += delta.id ?? '';
      call.function.name += delta.function?.name ?? '';
      call.function.arguments += delta.function?.arguments ?? '';
      if (call.id.length > 256 || call.function.name.length > 128 || call.function.arguments.length > 16_384) {
        throw new Error('Слишком большой вызов инструмента');
      }
      calls.set(delta.index, call);
    }

    const usage = chunk.usage;
    if (usage && Number.isSafeInteger(usage.prompt_tokens) && usage.prompt_tokens >= 0
      && Number.isSafeInteger(usage.completion_tokens) && usage.completion_tokens >= 0) {
      yield { sessionId, runId, type: 'usage', inputTokens: usage.prompt_tokens, outputTokens: usage.completion_tokens };
    }
  }
  if (!finishReason) throw new Error('Поток завершился без результата');
  if (finishReason === 'tool_calls') {
    const ordered = [...calls.entries()].sort(([a], [b]) => a - b);
    const ids = new Set(ordered.map(([, call]) => call.id));
    if (!ordered.length || ids.size !== ordered.length || ordered.some(([index, call], position) => index !== position || !call.id || !call.function.name)) {
      throw new Error('Неполные вызовы инструментов');
    }
    yield { type: 'toolCalls', calls: ordered.map(([, call]) => call), content };
  } else if (calls.size) {
    throw new Error('Поток завершился с незавершёнными вызовами инструментов');
  }
}
