import { MAX_TOOL_CALLS, type ChatEvent, type ChatMessage, type ChatRequest } from '../shared/chat';
import { PLUSVIBE_PROFILE } from '../shared/plusvibe';
import { createOpenAIClient } from './plusvibe-client';
import type { ChatCompletionContentPart, ChatCompletionMessageFunctionToolCall, ChatCompletionMessageParam, ChatCompletionTool } from 'openai/resources/chat/completions';

export class AgentLimitError extends Error {}

interface ToolRound {
  messages: ChatCompletionMessageParam[];
  tools: ChatCompletionTool[];
  polzaSearch?: boolean;
}

type StreamEvent = Extract<ChatEvent, { type: 'text' | 'usage' }>
  | { type: 'toolCalls'; calls: ChatCompletionMessageFunctionToolCall[]; content: string }
  | { type: 'toolWarning'; text: string };

export function toCompletionMessage(message: ChatMessage): ChatCompletionMessageParam {
  const { role, content } = message;
  if (role === 'assistant' || !message.attachments?.length) return { role, content };

  const parts: ChatCompletionContentPart[] = content.trim() ? [{ type: 'text', text: content }] : [];
  for (const attachment of message.attachments) {
    const { name, type, content: data } = attachment;
    if (type === 'text') {
      const text = `Файл ${JSON.stringify(name)}:\n${data}`;
      const last = parts.at(-1);
      if (last?.type === 'text') last.text += `\n\n${text}`;
      else parts.push({ type: 'text', text });
    } else if (type === 'application/pdf' || type === 'application/octet-stream') {
      parts.push({ type: 'file', file: { filename: name, file_data: `data:${type};base64,${data}` } });
    } else {
      parts.push({ type: 'image_url', image_url: { url: `data:${type};base64,${data}` } });
    }
  }
  return { role, content: parts.length === 1 && parts[0].type === 'text' ? parts[0].text : parts };
}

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
  const { data: stream, response } = await client.chat.completions.create({
    model: modelId,
    messages: round?.messages ?? messages.map(toCompletionMessage),
    stream: true, stream_options: { include_usage: true, ...(round?.polzaSearch && { include_server_tool_events: true }) },
    ...(round && { tools: round.tools, tool_choice: 'auto' }),
    // Polza extensions are not part of the OpenAI SDK tool types.
    ...(round?.polzaSearch && {
      tools: [...round.tools, { type: 'polza:web_search', parameters: { max_results: 5, max_uses: 1 } }] as ChatCompletionTool[],
      max_tool_calls: 1,
    }),
  }, { signal }).withResponse();
  const warnings = response.headers.get('x-plusvibe-warnings');
  if (round && warnings && /param_dropped:tools(?:[.\s,;]|$)/i.test(warnings)) {
    yield { type: 'toolWarning', text: 'PlusVibeAPI сообщил, что убрал инструменты из запроса к модели' };
  }

  let finishReason: string | null = null;
  let content = '';
  const calls = new Map<number, ChatCompletionMessageFunctionToolCall>();
  for await (const chunk of stream) {
    const server = (chunk as { polza?: { event?: string; type?: string; status?: string } }).polza;
    if (round?.polzaSearch && server?.type === 'polza:web_search') {
      if (server.event === 'tool_call') yield { type: 'toolWarning', text: 'Поиск в интернете через Polza.ai' };
      if (server.event === 'tool_result' && server.status !== 'completed') {
        yield { type: 'toolWarning', text: 'Поиск Polza.ai не завершён' };
      }
    }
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
