// HTTP helpers shared by all route plugins: typed API errors, body validation and SSE streaming.
import type { FastifyReply } from 'fastify';
import type { ZodType } from 'zod';
import { API_ERROR_STATUS, type ApiErrorBody, type ApiErrorCode } from '../shared/api';

/** Throw this (or any Error with a `code` that is an ApiErrorCode) from a route; the error handler maps it. */
export class ApiError extends Error {
  constructor(readonly code: ApiErrorCode, message: string, readonly details?: unknown) {
    super(message);
    this.name = 'ApiError';
  }
  get status(): number {
    return API_ERROR_STATUS[this.code];
  }
}

export function isApiErrorCode(code: unknown): code is ApiErrorCode {
  return typeof code === 'string' && code in API_ERROR_STATUS;
}

export function toErrorBody(code: ApiErrorCode, message: string, details?: unknown): ApiErrorBody {
  return { error: details === undefined ? { code, message } : { code, message, details } };
}

/** Validate a request body; throws ApiError('BAD_REQUEST') with the zod issues. */
export function parseBody<T>(schema: ZodType<T>, body: unknown): T {
  const result = schema.safeParse(body);
  if (!result.success) throw new ApiError('BAD_REQUEST', 'Invalid request body', result.error.issues);
  return result.data;
}

export function notImplemented(reply: FastifyReply, what: string) {
  return reply.status(501).send(toErrorBody('NOT_IMPLEMENTED', `${what} is not implemented yet`));
}

export interface SseStream<E> {
  send(event: E): void;
  end(): void;
  /** Aborted when the client disconnects. */
  signal: AbortSignal;
}

/** Switch the reply to an SSE stream. Each event is written as `data: <json>\n\n`. */
export function startSse<E>(reply: FastifyReply): SseStream<E> {
  const controller = new AbortController();
  reply.hijack();
  const res = reply.raw;
  res.writeHead(200, {
    'content-type': 'text/event-stream; charset=utf-8',
    'cache-control': 'no-cache, no-transform',
    connection: 'keep-alive',
    'x-accel-buffering': 'no',
  });
  res.on('close', () => controller.abort());
  let ended = false;
  return {
    signal: controller.signal,
    send(event) {
      if (ended || res.writableEnded) return;
      res.write(`data: ${JSON.stringify(event)}\n\n`);
    },
    end() {
      if (ended) return;
      ended = true;
      res.end();
    },
  };
}
