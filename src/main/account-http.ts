import { net } from 'electron';

export class Notice extends Error {}
export class HttpError extends Error {
  constructor(readonly status: number) { super(); }
}

export function accountHttp(origin: string) {
  async function request(path: string, body?: unknown, token?: string, method = body ? 'POST' : 'GET', signal?: AbortSignal) {
    const route = path.startsWith('/') ? path : `/auth/${path}`;
    const response = await net.fetch(`${origin}/api/v1${route}`, {
      method, redirect: 'error', credentials: 'omit', cache: 'no-store',
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(10000)]) : AbortSignal.timeout(10000),
      headers: {
        ...(!!body && { 'Content-Type': 'application/json' }),
        ...(token && { Authorization: `Bearer ${token}` }),
      },
      body: JSON.stringify(body),
    });
    if (!response.ok) throw new HttpError(response.status);
    if (response.status === 204 && path.startsWith('/sessions/sync/')) return response.headers.get('X-Chat-Revision');
    return response.status === 204 ? null : response.json();
  }

  async function requestRaw(path: string, method: 'GET' | 'PUT', bytes?: Buffer, token?: string, signal?: AbortSignal) {
    const response = await net.fetch(`${origin}/api/v1${path}`, {
      method, redirect: 'error', credentials: 'omit', cache: 'no-store',
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(60000)]) : AbortSignal.timeout(60000),
      headers: {
        ...(bytes !== undefined && { 'Content-Type': 'application/octet-stream' }),
        ...(token && { Authorization: `Bearer ${token}` }),
      },
      body: bytes ? new Uint8Array(bytes) : undefined,
    });
    if (!response.ok) throw new HttpError(response.status);
    return response;
  }

  return { request, requestRaw };
}

export interface AccountRequests {
  authorized(path: string, body?: unknown, method?: string, signal?: AbortSignal): Promise<unknown>;
  authorizedRaw(path: string, method: 'GET' | 'PUT', bytes?: Buffer, signal?: AbortSignal): Promise<Response>;
}
