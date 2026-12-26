import { expect, it, vi } from 'vitest';
import { generateTitle } from './session-title';

it('aborts a background title request when the renderer leaves', async () => {
  const controller = new AbortController();
  const request = vi.fn<typeof fetch>(async (_url, init) => {
    const signal = init!.signal!;
    controller.abort();
    signal.throwIfAborted();
    return Response.json({ choices: [{ message: { content: 'late' } }] });
  });
  await expect(generateTitle('hello', 'fixture', 'fixture', 'https://example.invalid/v1', request, 5, controller.signal)).rejects.toThrow();
  expect(request).toHaveBeenCalledTimes(1);
  expect(request.mock.calls[0][1]?.signal?.aborted).toBe(true);
});
