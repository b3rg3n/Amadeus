import type { ChatCompletionToolMessageParam } from 'openai/resources/chat/completions';

// Only the agent's temporary model messages are eligible. Never compact the transcript,
// tool calls, approval decisions, failures or the user's own messages.
type Entry = { name: string; message: ChatCompletionToolMessageParam; round: number; bytes: number };
const highWater = 128 * 1024;
const lowWater = 80 * 1024;

function excerpt(text: string) {
  if (text.length <= 12000) return text;
  const start = text.slice(0, 4000).replace(/[\uD800-\uDBFF]$/, '');
  const end = text.slice(-8000).replace(/^[\uDC00-\uDFFF]/, '');
  return `${start}\n[… ${text.length - start.length - end.length} characters omitted …]\n${end}`;
}

export class ToolContext {
  private entries: Entry[] = [];
  private saved = 0;

  add(name: string, message: ChatCompletionToolMessageParam, round: number) {
    if (typeof message.content !== 'string' || message.content.length < 512) return;
    if (!['run_terminal', 'read_file', 'read_skill', 'list_files', 'search_text', 'web_fetch'].includes(name)) return;
    const result = JSON.parse(message.content);
    if (!result || result.error || result.status === 'rejected') return;
    if (name === 'run_terminal') {
      if (typeof result.stdout !== 'string' || typeof result.stderr !== 'string') return;
      const stdout = excerpt(result.stdout), stderr = excerpt(result.stderr);
      if (stdout !== result.stdout || stderr !== result.stderr) {
        const short = JSON.stringify({ ...result, stdout, stderr, truncated: true });
        this.saved += Buffer.byteLength(message.content) - Buffer.byteLength(short);
        message.content = short;
      }
      if (result.exitCode !== 0) return;
    }
    this.entries.push({ name, message, round, bytes: Buffer.byteLength(message.content) });
  }

  // Run before estimating the next request. Keep the most recent reads intact so
  // re-reading an evicted file always brings its text back into context.
  compact(round: number) {
    const seen = new Map<string, string>();
    let size = 0;
    const kept: Entry[] = [];
    for (let i = this.entries.length - 1; i >= 0; i--) {
      const entry = this.entries[i];
      const { message, name } = entry;
      if ((name === 'read_file' || name === 'read_skill') && typeof message.content === 'string') {
        const later = seen.get(message.content);
        if (later) {
          const { path, startLine, endLine, skill_id } = JSON.parse(message.content);
          const ref = name === 'read_skill'
            ? JSON.stringify({ skill_id, path, identicalToLaterRead: later })
            : JSON.stringify({ path, startLine, endLine, identicalToLaterRead: later });
          if (Buffer.byteLength(ref) < entry.bytes) {
            message.content = ref;
            this.saved += entry.bytes - Buffer.byteLength(ref);
            continue;
          }
        }
        seen.set(message.content, message.tool_call_id);
      }
      size += entry.bytes;
      kept.push(entry);
    }
    this.entries = kept.reverse();
    if (size > highWater) {
      this.entries = this.entries.filter(({ message, name, bytes, round: at }) => {
        if (size <= lowWater || at >= round - 2 || bytes < 2048) return true;
        const result = JSON.parse(String(message.content));
        const summary = JSON.stringify({ omitted: 'Old tool output compacted for context. Recheck if needed.',
          tool: name, path: result.path, startLine: result.startLine, endLine: result.endLine,
          exitCode: result.exitCode, matches: result.matches?.length, files: result.files?.length });
        const delta = bytes - Buffer.byteLength(summary);
        if (delta <= 0) return true;
        message.content = summary;
        size -= delta;
        this.saved += delta;
        return false;
      });
    }
    const saved = this.saved;
    this.saved = 0;
    return saved;
  }
}
