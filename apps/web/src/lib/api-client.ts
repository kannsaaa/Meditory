import { clearAllOfflineStores } from './indexeddb';

/**
 * Universal Authenticated API Client for Meditory Web
 * Ensures HttpOnly cookies (credentials: 'include') and Bearer header fallback are always sent.
 * Supports cross-storage fallback (sessionStorage + localStorage) and auto-recovery.
 */

export function getStoredToken(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const sToken = sessionStorage.getItem('meditory_token');
    if (sToken && sToken.trim()) {
      if (sToken.trim() === 'emergency_override_token') {
        sessionStorage.removeItem('meditory_token');
      } else {
        return sToken.trim();
      }
    }
    const lToken = localStorage.getItem('meditory_token');
    if (lToken && lToken.trim()) {
      if (lToken.trim() === 'emergency_override_token') {
        localStorage.removeItem('meditory_token');
      } else {
        // Re-hydrate sessionStorage for consistency
        sessionStorage.setItem('meditory_token', lToken.trim());
        return lToken.trim();
      }
    }
  } catch {
    // Storage access restricted in some iframes/modes
  }
  return null;
}

function getCookieSecurityAttrs(): string {
  const isHttpsOrProd =
    process.env.NODE_ENV === 'production' ||
    (typeof window !== 'undefined' && window.location.protocol === 'https:');
  return isHttpsOrProd ? 'SameSite=Strict; Secure' : 'SameSite=Lax';
}

export function setStoredSession(
  token: string,
  user?: any,
  facility?: any,
  rememberTerminal: boolean = true
) {
  if (typeof window === 'undefined') return;
  try {
    let prevFacilityId: string | null = null;
    try {
      const prevFacRaw = sessionStorage.getItem('meditory_facility') || localStorage.getItem('meditory_facility');
      if (prevFacRaw) prevFacilityId = JSON.parse(prevFacRaw)?.id || null;
    } catch {}

    if (facility?.id && prevFacilityId && facility.id !== prevFacilityId) {
      clearAllOfflineStores().catch(() => {});
    }

    if (token) {
      sessionStorage.setItem('meditory_token', token);
      sessionStorage.setItem('meditory_remember', rememberTerminal ? 'true' : 'false');
      const cookieAttrs = getCookieSecurityAttrs();
      if (rememberTerminal) {
        localStorage.setItem('meditory_token', token);
        localStorage.setItem('meditory_remember', 'true');
        document.cookie = `meditory_session=${encodeURIComponent(token)}; path=/; max-age=43200; ${cookieAttrs}`;
      } else {
        localStorage.removeItem('meditory_token');
        localStorage.removeItem('meditory_user');
        localStorage.removeItem('meditory_facility');
        localStorage.removeItem('meditory_remember');
        document.cookie = `meditory_session=${encodeURIComponent(token)}; path=/; ${cookieAttrs}`;
      }
    }
    if (user) {
      const uStr = JSON.stringify(user);
      sessionStorage.setItem('meditory_user', uStr);
      if (rememberTerminal) {
        localStorage.setItem('meditory_user', uStr);
      }
    }
    if (facility) {
      const fStr = JSON.stringify(facility);
      sessionStorage.setItem('meditory_facility', fStr);
      if (rememberTerminal) {
        localStorage.setItem('meditory_facility', fStr);
      }
    }
  } catch (e) {
    console.warn('[ApiClient] Failed to persist session to browser storage:', e);
  }
}

export function clearStoredSession() {
  if (typeof window === 'undefined') return;
  try {
    sessionStorage.removeItem('meditory_token');
    sessionStorage.removeItem('meditory_user');
    sessionStorage.removeItem('meditory_facility');
    sessionStorage.removeItem('meditory_remember');
    localStorage.removeItem('meditory_token');
    localStorage.removeItem('meditory_user');
    localStorage.removeItem('meditory_facility');
    localStorage.removeItem('meditory_remember');
    document.cookie = `meditory_session=; path=/; max-age=0; expires=Thu, 01 Jan 1970 00:00:00 GMT; ${getCookieSecurityAttrs()}`;
    clearAllOfflineStores().catch(() => {});
  } catch {
    // ignore
  }
}

let sessionRestorationPromise: Promise<string | null> | null = null;

/**
 * Automatically checks and refreshes an authenticated session for the terminal
 * using stored JWTs or the HttpOnly meditory_session cookie via GET /api/auth/me.
 */
export async function ensureTerminalSession(): Promise<string | null> {
  if (typeof window === 'undefined') return null;

  const existing = getStoredToken();
  if (existing) {
    return existing;
  }

  // Prevent multiple concurrent session checks
  if (sessionRestorationPromise) {
    return sessionRestorationPromise;
  }

  sessionRestorationPromise = (async () => {
    try {
      // Restore session from /api/auth/me using HttpOnly session cookie
      const meRes = await fetch('/api/auth/me', {
        method: 'GET',
        credentials: 'include',
      });
      if (meRes.ok) {
        const data = await meRes.json().catch(() => ({}));
        if (data?.user?.id) {
          try {
            const uStr = JSON.stringify(data.user);
            sessionStorage.setItem('meditory_user', uStr);
            if (localStorage.getItem('meditory_remember') === 'true') {
              localStorage.setItem('meditory_user', uStr);
            }
            if (data.facility) {
              const fStr = JSON.stringify(data.facility);
              sessionStorage.setItem('meditory_facility', fStr);
              if (localStorage.getItem('meditory_remember') === 'true') {
                localStorage.setItem('meditory_facility', fStr);
              }
            }
          } catch {
            // ignore storage errors
          }
          return getStoredToken() || 'cookie_session_active';
        }
      }
    } catch (e) {
      console.warn('[ApiClient] Session check failed:', e);
    } finally {
      sessionRestorationPromise = null;
    }
    return getStoredToken();
  })();

  return sessionRestorationPromise;
}

export async function apiRequest<T = any>(
  path: string,
  options: RequestInit = {}
): Promise<T> {
  let token = getStoredToken();

  // If token is missing and request is to an authenticated endpoint, try auto-restoring
  const isAuthRoute =
    path.startsWith('/api/auth/') ||
    path.startsWith('/api/facilities/register') ||
    path.startsWith('/api/admin/');

  if (!token && !isAuthRoute) {
    token = await ensureTerminalSession();
  }

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((options.headers as Record<string, string>) || {}),
  };

  if (token && token !== 'cookie_session_active' && !headers['Authorization']) {
    headers['Authorization'] = `Bearer ${token}`;
  }

  const res = await fetch(path, {
    ...options,
    credentials: 'include',
    headers,
  });

  // Handle 401 Unauthorized by attempting a one-time session recovery
  if (res.status === 401 && !isAuthRoute) {
    const refreshedToken = await ensureTerminalSession();
    if (refreshedToken && refreshedToken !== token) {
      if (refreshedToken !== 'cookie_session_active') {
        headers['Authorization'] = `Bearer ${refreshedToken}`;
      } else {
        delete headers['Authorization'];
      }
      const retryRes = await fetch(path, {
        ...options,
        credentials: 'include',
        headers,
      });
      const retryData = await retryRes.json().catch(() => ({}));
      if (retryRes.ok) {
        return retryData as T;
      }
    }
  }

  const data = await res.json().catch(() => ({}));

  if (!res.ok) {
    const errorMsg = data.message || data.error || `HTTP error ${res.status}`;
    throw new Error(errorMsg);
  }

  return data as T;
}

export const api = {
  get: <T = any>(path: string) => apiRequest<T>(path, { method: 'GET' }),
  post: <T = any>(path: string, body?: any) =>
    apiRequest<T>(path, {
      method: 'POST',
      body: body ? JSON.stringify(body) : undefined,
    }),
};
