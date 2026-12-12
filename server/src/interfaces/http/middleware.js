import { AppError, TooManyRequestsError, UnauthorizedError, ValidationError } from '../../shared/errors.ts';

const MAX_BODY_BYTES = 16 * 1024;

export function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new AppError('Request body too large', { status: 413, code: 'PAYLOAD_TOO_LARGE' }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (size === 0) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new ValidationError('Malformed JSON'));
      }
    });
    req.on('error', reject);
  });
}

/** Parses the JSON body into ctx.body. */
export const jsonBody = async (ctx, next) => {
  ctx.body = await readJsonBody(ctx.req);
  return next();
};

export const bearerToken = (req) => {
  const header = req.headers.authorization ?? '';
  const [scheme, token] = header.split(' ');
  return scheme === 'Bearer' && token ? token : null;
};

/** Requires a valid JWT; sets ctx.user = { id, nickname }. */
export const requireAuth = (authService) => async (ctx, next) => {
  const token = bearerToken(ctx.req);
  if (!token) throw new UnauthorizedError();
  ctx.user = authService.authenticate(token);
  return next();
};

/**
 * The client's IP. X-Forwarded-For is only trusted behind our own reverse proxy (TRUST_PROXY),
 * otherwise anyone could pick their own rate-limit key.
 */
export function clientIp(req, trustProxy) {
  if (trustProxy) {
    const forwarded = req.headers['x-forwarded-for'];
    if (typeof forwarded === 'string' && forwarded) return forwarded.split(',')[0].trim();
  }
  return req.socket.remoteAddress ?? 'unknown';
}

/** Rejects requests over the limit with 429 + Retry-After. */
export const rateLimit = (limiter, { trustProxy, scope }) => (ctx, next) => {
  const { allowed, retryAfterMs } = limiter.take(`${scope}:${clientIp(ctx.req, trustProxy)}`);
  if (!allowed) throw new TooManyRequestsError(Math.ceil(retryAfterMs / 1000));
  return next();
};

/** Maps any thrown error to a JSON response; unknown errors become an opaque 500. */
export function errorResponse(err, logger) {
  if (err instanceof AppError) {
    if (err.status >= 500) logger.error(err.message, { err });
    return {
      status: err.status,
      body: { error: { code: err.code, message: err.message, details: err.details } },
      headers: err instanceof TooManyRequestsError ? { 'Retry-After': String(err.retryAfterSeconds) } : {},
    };
  }
  logger.error('Unhandled error', { err });
  return { status: 500, body: { error: { code: 'INTERNAL_ERROR', message: 'Internal server error' } } };
}
