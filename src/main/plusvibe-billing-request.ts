import type { ZodType } from 'zod';

export async function requestPlusVibeBilling<T>(
  fetchRequest: typeof fetch, url: string | URL, key: string, signal: AbortSignal, schema: ZodType<T>,
): Promise<T | undefined> {
  try {
    const response = await fetchRequest(url, {
      headers: { Authorization: `Bearer ${key}`, Accept: 'application/json' },
      redirect: 'error',
      signal: AbortSignal.any([signal, AbortSignal.timeout(5_000)]),
    });
    if (!response.ok) {
      await response.body?.cancel();
      return;
    }
    const parsed = schema.safeParse(await response.json());
    if (parsed.success) return parsed.data;
  } catch {
    // Report billing failures without exposing credentials or response bodies.
  }
}
