import { afterEach, expect, it, vi } from 'vitest';
import { createAnswerStream } from './answer-stream';

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

it('coalesces updates per animation frame and cancels pending work on finish', () => {
  const schedule = vi.fn((_cb: FrameRequestCallback) => 42);
  const cancel = vi.fn();
  vi.stubGlobal('requestAnimationFrame', schedule);
  vi.stubGlobal('cancelAnimationFrame', cancel);
  const stream = createAnswerStream('s', 'r');
  stream.append('a');
  stream.append('b');
  stream.append('c');
  expect(schedule).toHaveBeenCalledTimes(1);
  schedule.mock.calls[0][0](16);
  expect(stream.getSnapshot()).toBe('abc');
  cancel.mockClear();
  stream.append('d');
  expect(stream.finish()).toBe('abcd');
  expect(cancel).toHaveBeenCalledWith(42);
});

it('publishes the first chunk immediately and batches a burst in order', () => {
  vi.useFakeTimers();
  const stream = createAnswerStream('s', 'r');
  const notify = vi.fn();
  const unsubscribe = stream.subscribe(notify);
  stream.append('start');
  expect(stream.getSnapshot()).toBe('start');
  const chunks = Array.from({ length: 1000 }, (_, i) => String(i));
  chunks.forEach(stream.append);
  expect(notify).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(32);
  expect(notify).toHaveBeenCalledTimes(2);
  expect(stream.getSnapshot()).toBe('start' + chunks.join(''));
  unsubscribe();
  stream.append('more');
  vi.runAllTimers();
  expect(notify).toHaveBeenCalledTimes(2);
  expect(stream.getSnapshot()).toMatch(/more$/);
});

it('flushes at activity boundaries and preserves the pending tail on stop', () => {
  vi.useFakeTimers();
  const stream = createAnswerStream('s', 'r');
  stream.append('a');
  stream.append('b');
  stream.flush();
  expect(stream.getSnapshot()).toBe('ab');
  stream.append('c');
  expect(stream.finish()).toBe('abc');
  expect(vi.getTimerCount()).toBe(0);
});
