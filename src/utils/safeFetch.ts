import { apiFetch } from './authClient';

export interface SafeFetchResult<T> {
  ok: boolean;
  status: number;
  data: T | null;
  error?: string;
}

export async function safeParseResponseJson<T>(res: Response): Promise<T | null> {
  const ct = res.headers.get('content-type') || '';
  if (!ct.includes('application/json')) return null;
  try {
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

export async function safeFetchJson<T>(
  input: RequestInfo | URL,
  init?: RequestInit
): Promise<SafeFetchResult<T>> {
  try {
    const res = await apiFetch(input, init);
    const data = await safeParseResponseJson<T>(res);
    const errMsg =
      !res.ok && data && typeof data === 'object' && 'error' in data && typeof (data as { error?: unknown }).error === 'string'
        ? (data as { error: string }).error
        : undefined;
    return {
      ok: res.ok,
      status: res.status,
      data,
      error: errMsg,
    };
  } catch {
    return {
      ok: false,
      status: 0,
      data: null,
      error: 'Connessione al server temporaneamente non disponibile. Riprova tra un attimo.',
    };
  }
}
