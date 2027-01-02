import type { ServerSearch } from './providers/search';
import { DEFAULT_LIMITS, maximum } from '../shared/run-limits';
import { type ChatEvent, type ChatMessage, type ChatRequest } from '../shared/chat';
import type { GenerationAdapter } from './providers/generation';
import { createOpenAIClient, GenerationStopped } from './openai-client';
import type { ChatCompletionContentPart, ChatCompletionMessageFunctionToolCall, ChatCompletionMessageParam, ChatCompletionTool } from 'openai/resources/chat/completions';

export class AgentLimitError extends Error {}

export type ModelRequest = ChatRequest & { readLocal?: Awaited<ReturnType<typeof import('./local-attachment').localReader>>; computerUse?: boolean; adapter?: GenerationAdapter; accountPrompt?: string; skillsPrompt?: string; subagentPrompt?: string; options?: import('../shared/settings').GenerationOptions };

interface ToolRound {
  messages: ChatCompletionMessageParam[];
  tools: ChatCompletionTool[];
  serverSearch?: ServerSearch;
  searchLimits?: import('../shared/search-settings').SearchLimits;
}

type StreamEvent = Extract<ChatEvent, { type: 'text' | 'usage' }>
  | { type: 'toolCalls'; calls: ChatCompletionMessageFunctionToolCall[]; content: string }
  | { type: 'toolWarning'; text: string };

export function toCompletionMessage(message: ChatMessage): ChatCompletionMessageParam {
  const { role, content } = message;
  if (role === 'assistant' || !message.attachments?.length) return { role, content };

  const parts: ChatCompletionContentPart[] = content.trim() ? [{ type: 'text', text: content }] : [];
  for (const attachment of message.attachments) {
    if (attachment.type === 'cloud') continue;
    const { name, type, content: data } = attachment;
    if (type === 'text') {
      const text = `Файл ${JSON.stringify(name)}:\n${data}`;
      const last = parts.at(-1);
      if (last?.type === 'text') last.text += `\n\n${text}`;
      else parts.push({ type: 'text', text });
    } else if (type === 'application/pdf' || type === 'application/octet-stream' || type.startsWith('audio/')) {
      parts.push({ type: 'file', file: { filename: name, file_data: `data:${type};base64,${data}` } });
    } else {
      parts.push({ type: 'image_url', image_url: { url: `data:${type};base64,${data}` } });
    }
  }
  if (!parts.length) return { role, content: '[Вложение не скачано]' };
  return { role, content: parts.length === 1 && parts[0].type === 'text' ? parts[0].text : parts };
}

// Reuse the same tool validation, usage accounting and finish handling for both transports.
function completionChunk(data: import('openai/resources/chat/completions').ChatCompletion) {
  const choices = data.choices.map(({ index, message, finish_reason }) => ({
    index, finish_reason,
    delta: {
      content: message.content,
      tool_calls: message.tool_calls?.map((call, position) => {
        if (call.type !== 'function') throw new Error('Некорректный вызов инструмента');
        return { ...call, index: position };
      }),
    },
  }));
  return { ...data, choices };
}

// Some gateways send valid SSE containing already lossy token strings. Keep the
// workaround local to this chat, endpoint and model, never replay a paid request.
const damagedStreams = new Set<string>();

export async function* streamOpenAIChat(
  apiKey: string | null,
  request: ModelRequest,
  signal: AbortSignal,
  fetchRequest = globalThis.fetch,
  baseURL: string,
  round?: ToolRound,
  timeoutSeconds = DEFAULT_LIMITS.responseSeconds,
): AsyncGenerator<StreamEvent> {
  const { modelId, messages, sessionId, runId } = request;
  const systemPrompt = [request.accountPrompt, request.skillsPrompt, request.subagentPrompt].filter((part) => Boolean(part?.trim())).join('\n\n');
  const client = createOpenAIClient(baseURL, apiKey, timeoutSeconds * 1000, fetchRequest, sessionId);
  const { wholeResponse: configured, ...options } = request.options ?? {};
  const streamKey = JSON.stringify([sessionId, baseURL, modelId]);
  const automatic = configured === undefined && damagedStreams.has(streamKey);
  const wholeResponse = configured ?? automatic;
  if (automatic) damagedStreams.delete(streamKey); // Restore streaming if the endpoint rejects this format.
  const { stream_options, ...search } = round?.serverSearch?.configure(round.tools, round.searchLimits) ?? {};
  const body: import('openai/resources/chat/completions').ChatCompletionCreateParamsNonStreaming = {
    ...options,
    model: modelId,
    messages: [
      ...(systemPrompt ? [{ role: 'system' as const, content: systemPrompt }] : []),
      ...(round?.messages ?? messages.map(toCompletionMessage)),
    ],
    ...(round && { tools: round.tools, tool_choice: 'auto' }),
    ...search,
  };
  const { data: stream, response } = wholeResponse
    ? await client.chat.completions.create({ ...body, stream: false }, { signal }).withResponse()
      .then(({ data, response }) => ({ data: [completionChunk(data)], response }))
    : await client.chat.completions.create({ ...body, stream: true, stream_options: stream_options ?? { include_usage: true } }, { signal }).withResponse();
  const warning = request.adapter?.warning?.(response.headers);
  if (warning) yield { type: 'toolWarning', text: warning };

  let previousReplacement = false;
  let damaged = false;
  let finishReason: string | null = null;
  let content = '';
  const calls = new Map<number, ChatCompletionMessageFunctionToolCall>();
  for await (const chunk of stream) {
    signal.throwIfAborted();
    const notice = round?.serverSearch?.searchEvent?.(chunk);
    if (notice) yield { type: 'toolWarning', text: notice };
    const choice = chunk.choices?.find((item) => item.index === 0);
    if (typeof choice?.delta?.content === 'string' && choice.delta.content) {
      const delta = choice.delta.content;
      if (!damaged && (delta.includes('��') || (previousReplacement && delta.startsWith('�')))) {
        damaged = true;
        yield { type: 'toolWarning', text: !wholeResponse && configured === undefined
          ? 'В потоке модели обнаружено «��». Следующий ответ этой модели в чате запросим целиком, без повтора текущего запроса.'
          : 'В тексте модели обнаружено «��». Проверьте ответ: часть текста может быть повреждена.' };
      }
      previousReplacement = delta.endsWith('�');
      if (round) content += choice.delta.content;
      yield { sessionId, runId, type: 'text', text: choice.delta.content };
    }
    if (choice?.finish_reason) finishReason = choice.finish_reason;
    for (const delta of choice?.delta?.tool_calls ?? []) {
      if (!round || !Number.isSafeInteger(delta.index) || delta.index < 0 || (delta.type && delta.type !== 'function')) {
        throw new Error('Некорректный вызов инструмента');
      }
      if (delta.index >= maximum.toolCalls) throw new AgentLimitError();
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
      const cached = usage.prompt_tokens_details?.cached_tokens;
      const details = typeof cached === 'number' && Number.isSafeInteger(cached) && cached >= 0 && cached <= usage.prompt_tokens ? { cachedTokens: cached } : {};
      yield { sessionId, runId, type: 'usage', ...details, inputTokens: usage.prompt_tokens, outputTokens: usage.completion_tokens };
    }
  }
  if (automatic || (damaged && !wholeResponse && configured === undefined)) {
    damagedStreams.add(streamKey);
    if (damagedStreams.size > 128) {
      const oldest = damagedStreams.values().next().value;
      if (oldest !== undefined) damagedStreams.delete(oldest);
    }
  }
  if (finishReason === 'length') throw new GenerationStopped('output-limit');
  if (finishReason === 'content_filter') throw new GenerationStopped('content-filter');
  if (!finishReason) throw new GenerationStopped('incomplete-stream');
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
