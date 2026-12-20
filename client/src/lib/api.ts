/**
 * REST client. Same-origin, cookie session. Non-2xx responses throw ApiError
 * with the server's `{ error }` message.
 *
 *   const profile = await api.get<UserProfile>(`/api/users/${name}`);
 *   await api.post('/api/friends/requests', { username });
 *   await api.upload<SessionResponse>('PUT', '/api/me/avatar', blob);   // raw bytes, blob.type as Content-Type
 */
export class ApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    const raw = body instanceof Blob;
    res = await fetch(path, {
      method,
      credentials: 'same-origin',
      headers: body === undefined ? undefined : { 'content-type': raw ? body.type : 'application/json' },
      body: body === undefined ? undefined : raw ? body : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, 'Network error — check your connection.');
  }
  const text = await res.text();
  let data: unknown = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }
  if (!res.ok) {
    const body = data as { error?: unknown } | null;
    const msg = body && typeof body.error === 'string' ? body.error : res.statusText;
    throw new ApiError(res.status, msg || 'Request failed');
  }
  return data as T;
}

export const api = {
  get: <T>(path: string) => request<T>('GET', path),
  post: <T = { ok: true }>(path: string, body: unknown = {}) => request<T>('POST', path, body),
  patch: <T>(path: string, body: unknown) => request<T>('PATCH', path, body),
  put: <T>(path: string, body: unknown) => request<T>('PUT', path, body),
  del: <T = { ok: true }>(path: string) => request<T>('DELETE', path),
  upload: <T>(method: 'PUT' | 'POST', path: string, file: Blob) => request<T>(method, path, file),
};

export function errorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  return 'Something went wrong';
}
