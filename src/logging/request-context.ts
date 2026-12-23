import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import { isIP } from 'node:net';
import type { NextFunction, Request, Response } from 'express';

export const REQUEST_ID_HEADER = 'X-Request-Id';

type RequestContext = { requestId: string; ip: string; userId?: string };

const storage = new AsyncLocalStorage<RequestContext>();

/**
 * Middleware that gives every request an id and makes it, with the client
 * address, available to the logger. An id sent by the client is ignored:
 * reusing one would let a client mix its log lines with those of others.
 */
export function requestContext(
  request: Request,
  response: Response,
  next: NextFunction,
): void {
  const requestId = randomUUID();
  // Behind a proxy the address comes from a header, so it can be any text.
  const ip = isIP(request.ip ?? '') ? request.ip : 'unknown';
  response.setHeader(REQUEST_ID_HEADER, requestId);
  storage.run({ requestId, ip }, next);
}

/**
 * Adds the user that the current request is about to its log lines. This is not
 * proof of identity: a failed login names the account that was tried.
 */
export function setRequestUser(userId: bigint | number | undefined): void {
  const context = storage.getStore();
  if (context) {
    context.userId = userId?.toString();
  }
}

/** The start of every log line written during a request; empty outside of one. */
export function requestLogPrefix(): string {
  const context = storage.getStore();
  return context
    ? `request=${context.requestId} ip=${context.ip} user=${context.userId ?? '-'} `
    : '';
}
