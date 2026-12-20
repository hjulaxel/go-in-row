import type { NextFunction, Request, RequestHandler, Response } from 'express';

/** Throw from a route to answer with `status` and `{ error: message }`. */
export class HttpError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export const badRequest = (msg: string) => new HttpError(400, msg);
export const unauthorized = (msg = 'Sign in required') => new HttpError(401, msg);
export const forbidden = (msg = 'Forbidden') => new HttpError(403, msg);
export const notFound = (msg = 'Not found') => new HttpError(404, msg);
export const conflict = (msg: string) => new HttpError(409, msg);

/**
 * Wrap an async handler: its resolved value is sent as JSON (unless the
 * handler already responded), thrown HttpErrors become error responses.
 */
export function route<T>(fn: (req: Request, res: Response) => Promise<T> | T): RequestHandler {
  return (req: Request, res: Response, next: NextFunction) => {
    Promise.resolve()
      .then(() => fn(req, res))
      .then((value) => {
        if (!res.headersSent) res.json(value ?? { ok: true });
      })
      .catch(next);
  };
}

/** Express error handler: HttpError → status + { error }, anything else → 500. */
export function errorHandler(err: unknown, _req: Request, res: Response, _next: NextFunction): void {
  if (err instanceof HttpError) {
    res.status(err.status).json({ error: err.message });
    return;
  }
  if (err && typeof err === 'object' && 'type' in err && (err as { type: string }).type === 'entity.parse.failed') {
    res.status(400).json({ error: 'Malformed JSON' });
    return;
  }
  // Client errors raised by Express middleware (e.g. express.static: missing asset, bad path).
  const status = err && typeof err === 'object' ? (err as { status?: unknown }).status : undefined;
  if (typeof status === 'number' && status >= 400 && status < 500) {
    res.status(status).json({ error: status === 404 ? 'Not found' : 'Bad request' });
    return;
  }
  console.error('[http] unhandled error', err);
  res.status(500).json({ error: 'Internal server error' });
}

/** Read a string field from an untrusted body. */
export function str(body: unknown, key: string, opts: { optional?: boolean; max?: number } = {}): string {
  const v = body && typeof body === 'object' ? (body as Record<string, unknown>)[key] : undefined;
  if (v === undefined || v === null) {
    if (opts.optional) return '';
    throw badRequest(`Missing field: ${key}`);
  }
  if (typeof v !== 'string') throw badRequest(`Field ${key} must be a string`);
  if (opts.max !== undefined && v.length > opts.max) throw badRequest(`Field ${key} is too long`);
  return v;
}

/**
 * An expected, user-facing failure ("Not your turn"). Socket handlers wrapped
 * with safeHandler answer `{ ok: false, error: message }` without logging it.
 */
export class UserError extends Error {}
