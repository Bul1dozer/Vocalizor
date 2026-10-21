/**
 * Typed results for data-layer calls. Failures are values, never `false`/`[]`,
 * so callers must decide what to do with them and nothing is lost silently.
 */
export type ApiErrorKind =
  | 'not_configured' // Supabase env vars missing
  | 'network'        // offline / DNS / timeout / 5xx / rate limit: safe to retry
  | 'permission'     // 401/403/RLS: needs a valid session or a policy change
  | 'validation'     // constraint / data / schema errors: retrying will not help
  | 'storage'        // local durable storage failed
  | 'unknown';

export interface ApiError {
  kind: ApiErrorKind;
  /** Safe to show to the user. */
  message: string;
  /** Raw detail for developer diagnostics only (never shown in the UI). */
  detail?: string;
  code?: string;
  /** True when an automatic retry with backoff is reasonable. */
  retryable: boolean;
}

export type Result<T> = { ok: true; data: T } | { ok: false; error: ApiError };

export const ok = <T>(data: T): Result<T> => ({ ok: true, data });
export const fail = (error: ApiError): Result<never> => ({ ok: false, error });

export function notConfigured(): Result<never> {
  return fail({
    kind: 'not_configured',
    message: 'The app is not connected to a database. Set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY.',
    retryable: false,
  });
}

interface SupabaseLikeError { message?: string; code?: string; details?: string | null; hint?: string | null }

/** Classify a PostgREST/Supabase error plus the HTTP status of the response. */
export function fromSupabaseError(error: SupabaseLikeError, status?: number): ApiError {
  const code = error.code ?? '';
  const message = error.message ?? '';
  const detail = [message, error.details, error.hint].filter(Boolean).join(' | ');
  const base = { detail, code: code || undefined };

  if (status === 401 || status === 403 || code === '42501' || code.startsWith('PGRST30')) {
    return { ...base, kind: 'permission', retryable: false, message: 'You are not signed in or not allowed to do that. Sign in again and retry.' };
  }
  const looksLikeNetwork = /failed to fetch|networkerror|load failed|fetch failed|network request failed|timed? ?out/i.test(message);
  if (status === 0 || looksLikeNetwork) {
    return { ...base, kind: 'network', retryable: true, message: 'Could not reach the server. Your data is kept and will retry automatically.' };
  }
  if (status === 408 || status === 429 || (status !== undefined && status >= 500)) {
    return { ...base, kind: 'network', retryable: true, message: 'The server is busy or unavailable. Your data is kept and will retry automatically.' };
  }
  if (code.startsWith('22') || code.startsWith('23') || code.startsWith('42') || code === 'PGRST204' || code === 'PGRST205' || (status !== undefined && status >= 400 && status < 500)) {
    return { ...base, kind: 'validation', retryable: false, message: 'The server rejected this record. It is kept on this device but will not sync until the problem is fixed.' };
  }
  return { ...base, kind: 'unknown', retryable: true, message: 'Something went wrong while saving. Your data is kept and will retry.' };
}

export function fromThrown(e: unknown): ApiError {
  const message = e instanceof Error ? e.message : String(e);
  return { kind: 'network', retryable: true, detail: message, message: 'Could not reach the server. Your data is kept and will retry automatically.' };
}
