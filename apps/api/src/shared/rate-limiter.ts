import { APIGatewayProxyEventV2 } from 'aws-lambda';
import { ApiResponse, errorResponse } from './response.js';

export interface RateLimitConfig {
  routeKey: string;
  windowMs: number;
  maxRequests: number;
}

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
}

// In-memory sliding-window timestamp log keyed by "<routeKey>:<clientIp>"
const requestTimestamps = new Map<string, number[]>();

export function getClientIp(event: APIGatewayProxyEventV2): string {
  const xff = event.headers?.['x-forwarded-for'] || event.headers?.['X-Forwarded-For'];
  if (xff) {
    const first = xff.split(',')[0]?.trim();
    if (first) return first;
  }
  return event.requestContext?.http?.sourceIp || 'unknown';
}

export function checkSlidingWindowRateLimit(
  key: string,
  config: Pick<RateLimitConfig, 'windowMs' | 'maxRequests'>,
  now: number = Date.now()
): RateLimitResult {
  const windowStart = now - config.windowMs;
  const recent = (requestTimestamps.get(key) || []).filter((ts) => ts > windowStart);

  if (recent.length >= config.maxRequests) {
    requestTimestamps.set(key, recent);
    const oldest = recent[0] ?? now;
    const retryAfterMs = Math.max(1000, oldest + config.windowMs - now);
    return {
      allowed: false,
      remaining: 0,
      retryAfterSeconds: Math.ceil(retryAfterMs / 1000),
    };
  }

  recent.push(now);
  requestTimestamps.set(key, recent);

  if (requestTimestamps.size > 5000) {
    for (const [entryKey, stamps] of requestTimestamps.entries()) {
      if (stamps.length === 0 || stamps[stamps.length - 1] <= windowStart) {
        requestTimestamps.delete(entryKey);
      }
    }
  }

  return {
    allowed: true,
    remaining: Math.max(0, config.maxRequests - recent.length),
    retryAfterSeconds: 0,
  };
}

export function enforceRateLimit(
  event: APIGatewayProxyEventV2,
  config: RateLimitConfig
): ApiResponse | null {
  const clientIp = getClientIp(event);
  const key = `${config.routeKey}:${clientIp}`;
  const result = checkSlidingWindowRateLimit(key, config);

  if (!result.allowed) {
    return errorResponse(
      429,
      'TOO_MANY_REQUESTS',
      `Too many requests to ${config.routeKey}. Please try again in ${result.retryAfterSeconds} seconds.`,
      {
        'Retry-After': String(result.retryAfterSeconds),
        'X-RateLimit-Limit': String(config.maxRequests),
        'X-RateLimit-Remaining': '0',
      }
    );
  }

  return null;
}

/**
 * Sliding-window rate-limiting middleware wrapper for Lambda and local server handlers.
 */
export function withRateLimit(
  config: RateLimitConfig,
  handler: (event: APIGatewayProxyEventV2) => Promise<ApiResponse>
) {
  return async (event: APIGatewayProxyEventV2): Promise<ApiResponse> => {
    const blocked = enforceRateLimit(event, config);
    if (blocked) {
      return blocked;
    }
    return handler(event);
  };
}

export function resetRateLimiter(): void {
  requestTimestamps.clear();
}
