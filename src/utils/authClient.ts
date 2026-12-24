let inMemoryToken: string | null = null;
let unauthorizedHandler: (() => void) | null = null;

export function setInMemoryAuthToken(token: string | null): void {
  inMemoryToken = token;
}

export function getInMemoryAuthToken(): string | null {
  return inMemoryToken;
}

export function setUnauthorizedHandler(handler: (() => void) | null): void {
  unauthorizedHandler = handler;
}

function isProtectedApiRequest(input: RequestInfo | URL): { isApi: boolean; isPublicAuth: boolean } {
  let rawUrl = '';
  if (typeof input === 'string') {
    rawUrl = input;
  } else if (input instanceof URL) {
    rawUrl = input.pathname + input.search;
  } else if (typeof Request !== 'undefined' && input instanceof Request) {
    rawUrl = input.url;
  }

  let pathname = rawUrl;
  try {
    if (rawUrl.startsWith('http://') || rawUrl.startsWith('https://')) {
      const parsed = new URL(rawUrl);
      if (typeof window !== 'undefined' && parsed.origin !== window.location.origin) {
        return { isApi: false, isPublicAuth: false };
      }
      pathname = parsed.pathname;
    }
  } catch {
    return { isApi: false, isPublicAuth: false };
  }

  if (!pathname.startsWith('/api/')) {
    return { isApi: false, isPublicAuth: false };
  }

  const isPublicAuth =
    pathname === '/api/health' ||
    pathname === '/api/auth/status' ||
    pathname === '/api/auth/login' ||
    pathname === '/api/auth/setup' ||
    pathname === '/api/auth/emergency-unlock';

  return { isApi: true, isPublicAuth };
}

export async function apiFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const { isApi, isPublicAuth } = isProtectedApiRequest(input);
  if (!isApi) {
    return fetch(input, init);
  }

  const nextHeaders = new Headers(
    init?.headers || (input instanceof Request ? input.headers : undefined)
  );
  if (inMemoryToken && !nextHeaders.has('Authorization')) {
    nextHeaders.set('Authorization', `Bearer ${inMemoryToken}`);
  }

  const res = await fetch(input, { ...init, headers: nextHeaders });
  if (res.status === 401 && !isPublicAuth && inMemoryToken) {
    inMemoryToken = null;
    unauthorizedHandler?.();
  }
  return res;
}

function parseDownloadFilename(contentDisposition: string | null, fallback: string): string {
  if (!contentDisposition) return fallback;
  const utf8Match = contentDisposition.match(/filename\*=UTF-8''([^;\n]+)/i);
  if (utf8Match?.[1]) {
    try {
      return decodeURIComponent(utf8Match[1].trim());
    } catch {
      return utf8Match[1].trim();
    }
  }
  const plainMatch = contentDisposition.match(/filename="?([^";\n]+)"?/i);
  if (plainMatch?.[1]) return plainMatch[1].trim();
  return fallback;
}

export async function downloadProtectedFile(url: string, fallbackFilename: string): Promise<boolean> {
  try {
    const res = await apiFetch(url);
    if (!res.ok) return false;
    const blob = await res.blob();
    const filename = parseDownloadFilename(res.headers.get('content-disposition'), fallbackFilename);
    const objectUrl = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = objectUrl;
    anchor.download = filename;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(objectUrl), 1500);
    return true;
  } catch {
    return false;
  }
}
