import jwt from 'jsonwebtoken';
import { JWTPayload } from '@meditory/shared';
import { loadEnv } from './ddb.js';

loadEnv();

const DEFAULT_TOKEN_EXPIRY = '24h';
export const AUTH_COOKIE_NAME = 'meditory_session';

const DEV_JWT_FALLBACK = 'meditory_development_secret_key_bharat_2026';
const KNOWN_INSECURE_DEFAULTS = new Set([
  DEV_JWT_FALLBACK,
  'meditory_production_secret_key_bharat_2026',
  'meditory_super_secret_jwt_key_bharat_2026_change_in_production',
]);

function resolveJwtSecret(): string {
  const configured = process.env.JWT_SECRET?.trim() || '';
  if (process.env.NODE_ENV === 'production') {
    if (!configured || KNOWN_INSECURE_DEFAULTS.has(configured)) {
      throw new Error(
        '[Security Fatal] JWT_SECRET must be set to a unique production secret when NODE_ENV=production; development fallback secrets are not permitted.'
      );
    }
  }
  return configured || DEV_JWT_FALLBACK;
}

// Validate immediately on module startup
resolveJwtSecret();

function getJwtSecret(): string {
  return resolveJwtSecret();
}

export function isSecureTransport(headers: Record<string, string | undefined> = {}): boolean {
  if (process.env.NODE_ENV === 'production') return true;
  const proto = headers['x-forwarded-proto'] || headers['X-Forwarded-Proto'];
  return typeof proto === 'string' && proto.split(',')[0].trim().toLowerCase() === 'https';
}

/**
 * Signs a JWT payload for a clinic worker
 */
export function signToken(
  payload: Omit<JWTPayload, 'iat' | 'exp'>,
  expiresIn: jwt.SignOptions['expiresIn'] = DEFAULT_TOKEN_EXPIRY
): string {
  return jwt.sign(payload, getJwtSecret(), { expiresIn });
}

/**
 * Verifies a JWT token and returns the typed payload, or null if invalid/expired
 */
export function verifyToken(token: string): JWTPayload | null {
  if (!token) return null;
  try {
    const decoded = jwt.verify(token, getJwtSecret()) as JWTPayload;
    return decoded;
  } catch {
    return null;
  }
}

/**
 * Creates an HttpOnly Set-Cookie header string.
 * Uses Secure + SameSite=Strict in production or over HTTPS, otherwise SameSite=Lax for local HTTP.
 * When maxAgeSeconds is null, emits a browser-session cookie without Max-Age.
 */
export function buildCookieHeader(
  token: string,
  maxAgeSeconds: number | null = 86400,
  isHttps: boolean = false
): string {
  const secureTransport = process.env.NODE_ENV === 'production' || isHttps;
  const secureAttr = secureTransport ? 'Secure; ' : '';
  const sameSite = secureTransport ? 'SameSite=Strict' : 'SameSite=Lax';
  const maxAgePart = typeof maxAgeSeconds === 'number' ? `; Max-Age=${maxAgeSeconds}` : '';
  return `${AUTH_COOKIE_NAME}=${token}; Path=/; ${secureAttr}HttpOnly; ${sameSite}${maxAgePart}`;
}

/**
 * Creates a clear-cookie header string to log out
 */
export function buildClearCookieHeader(isHttps: boolean = false): string {
  const secureTransport = process.env.NODE_ENV === 'production' || isHttps;
  const secureAttr = secureTransport ? 'Secure; ' : '';
  const sameSite = secureTransport ? 'SameSite=Strict' : 'SameSite=Lax';
  return `${AUTH_COOKIE_NAME}=; Path=/; ${secureAttr}HttpOnly; ${sameSite}; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT`;
}

/**
 * Extracts the JWT token from incoming request headers or cookies
 * Prioritizes:
 * 1. Authorization: Bearer <token>
 * 2. Cookie header: meditory_session=<token>
 * 3. API Gateway v2 cookies array
 */
export function extractToken(
  headers: Record<string, string | undefined> = {},
  cookies?: string[]
): string | null {
  // 1. Check Authorization header (case-insensitive Bearer prefix, trimmed)
  const authHeader = headers['authorization'] || headers['Authorization'];
  if (authHeader) {
    const match = authHeader.match(/^bearer\s+(.+)$/i);
    if (match && match[1]) {
      return match[1].trim();
    }
    if (!authHeader.includes(' ')) {
      return authHeader.trim();
    }
  }

  // 2. Check cookies array (API Gateway v2 format)
  if (cookies && Array.isArray(cookies)) {
    for (const c of cookies) {
      const parts = c.split(';');
      for (const part of parts) {
        const [k, v] = part.trim().split('=');
        if (k === AUTH_COOKIE_NAME && v) {
          return decodeURIComponent(v);
        }
      }
    }
  }

  // 3. Check Cookie header string
  const rawCookie = headers['cookie'] || headers['Cookie'];
  if (rawCookie) {
    const parts = rawCookie.split(';');
    for (const part of parts) {
      const [k, v] = part.trim().split('=');
      if (k === AUTH_COOKIE_NAME && v) {
        return decodeURIComponent(v);
      }
    }
  }

  return null;
}
