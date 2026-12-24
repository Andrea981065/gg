import dns from 'node:dns/promises';
import net from 'node:net';

function isPrivateOrReservedIPv4(ip: string): boolean {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts;
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT 100.64.0.0/10
  if (a === 127) return true; // loopback 127.0.0.0/8
  if (a === 169 && b === 254) return true; // link-local / cloud metadata 169.254.0.0/16
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 0 && parts[2] === 0) return true;
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a === 198 && (b === 18 || b === 19)) return true; // benchmark
  if (a >= 224) return true; // multicast / reserved
  return false;
}

function isPrivateOrReservedIPv6(ip: string): boolean {
  const normalized = ip.toLowerCase();
  if (normalized === '::1' || normalized === '::') return true;
  if (normalized.startsWith('fe80:') || normalized.startsWith('fe80')) return true; // link-local
  if (normalized.startsWith('fc') || normalized.startsWith('fd')) return true; // unique local
  if (normalized.startsWith('::ffff:')) {
    const v4 = normalized.slice(7);
    if (net.isIPv4(v4)) {
      return isPrivateOrReservedIPv4(v4);
    }
  }
  return false;
}

export function isBlockedIp(ip: string): boolean {
  if (net.isIPv4(ip)) return isPrivateOrReservedIPv4(ip);
  if (net.isIPv6(ip)) return isPrivateOrReservedIPv6(ip);
  return true;
}

export async function validatePublicHttpUrl(rawUrl: string): Promise<{ ok: boolean; url?: URL; reason?: string }> {
  let candidate = rawUrl.trim();
  if (!candidate) {
    return { ok: false, reason: 'URL vuoto' };
  }
  if (!/^https?:\/\//i.test(candidate)) {
    candidate = `https://${candidate}`;
  }

  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    return { ok: false, reason: 'Formato URL non valido' };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, reason: 'Consentiti solo protocolli HTTP/HTTPS' };
  }

  const host = parsed.hostname.toLowerCase();
  if (!host || host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) {
    return { ok: false, reason: 'Host locale o interno non consentito' };
  }

  if (net.isIP(host)) {
    if (isBlockedIp(host)) {
      return { ok: false, reason: 'Indirizzo IP privato o riservato bloccato' };
    }
    return { ok: true, url: parsed };
  }

  try {
    const resolved = await dns.lookup(host, { all: true });
    if (!resolved.length) {
      return { ok: false, reason: 'DNS non risolto' };
    }
    for (const entry of resolved) {
      if (isBlockedIp(entry.address)) {
        return { ok: false, reason: 'Risoluzione DNS verso IP privato bloccata' };
      }
    }
    return { ok: true, url: parsed };
  } catch {
    return { ok: false, reason: 'Dominio non raggiungibile via DNS' };
  }
}

export function validateLocalOllamaUrl(rawUrl: string): { ok: boolean; url?: URL; reason?: string } {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { ok: false, reason: 'Protocollo non valido' };
    }
    const allowedHosts = new Set(['127.0.0.1', 'localhost', '::1', 'host.docker.internal']);
    if (!allowedHosts.has(parsed.hostname.toLowerCase())) {
      return { ok: false, reason: 'Per sicurezza a costo zero, Ollama è consentito solo in locale (127.0.0.1 / localhost)' };
    }
    return { ok: true, url: parsed };
  } catch {
    return { ok: false, reason: 'URL Ollama non valido' };
  }
}

export function normalizeDomain(rawUrl: string): string {
  if (!rawUrl) return '';
  try {
    const candidate = /^https?:\/\//i.test(rawUrl) ? rawUrl : `https://${rawUrl}`;
    const u = new URL(candidate);
    return u.hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return '';
  }
}

export function sanitizeText(value: unknown, maxLen = 500): string {
  if (typeof value !== 'string') return '';
  return value.replace(/[\u0000-\u001F\u007F]/g, ' ').trim().slice(0, maxLen);
}
