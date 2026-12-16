import { BadRequestException } from '@nestjs/common';
import * as crypto from 'crypto';
import * as net from 'net';

export interface ValidateOutboundUrlOptions {
  allowHttpPrivate?: boolean;
  allowedHosts?: string[];
}

export interface SafeFetchOptions extends ValidateOutboundUrlOptions {
  timeoutMs?: number;
}

const BLOCKED_METADATA_HOSTS = new Set([
  'metadata.google.internal',
  'metadata.goog',
  'metadata',
  'instance-data',
  '169.254.169.254',
  'fd00:ec2::254',
  '0.0.0.0',
  '::',
]);

function isBlockedMetadataOrLinkLocalIp(host: string): boolean {
  const clean = host.replace(/^\[|\]$/g, '').toLowerCase();
  if (BLOCKED_METADATA_HOSTS.has(clean)) {
    return true;
  }

  // Strip IPv4-mapped IPv6 prefix
  const unwrapped = clean.startsWith('::ffff:') ? clean.slice(7) : clean;

  if (net.isIPv4(unwrapped)) {
    const parts = unwrapped.split('.').map(Number);
    // Block 169.254.0.0/16 (AWS/GCP/Azure IMDS & link-local) and 0.0.0.0/8
    if (parts[0] === 169 && parts[1] === 254) return true;
    if (parts[0] === 0) return true;
    return false;
  }

  if (net.isIPv6(clean)) {
    // Block IPv6 link-local (fe80::/10), unspecified (::), and AWS EC2 IPv6 metadata
    if (clean.startsWith('fe80:') || clean.startsWith('fe80::') || clean === '::') {
      return true;
    }
    if (clean === 'fd00:ec2::254') {
      return true;
    }
  }

  return false;
}

function isPrivateOrLocalHost(host: string): boolean {
  const clean = host.replace(/^\[|\]$/g, '').toLowerCase();
  if (clean === 'localhost' || clean === '::1') return true;
  const unwrapped = clean.startsWith('::ffff:') ? clean.slice(7) : clean;
  if (net.isIPv4(unwrapped)) {
    const [a, b] = unwrapped.split('.').map(Number);
    if (a === 127 || a === 10) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
  }
  return false;
}

function matchAllowedHost(hostname: string, allowedHosts: string[]): boolean {
  const lower = hostname.toLowerCase();
  return allowedHosts.some((pattern) => {
    const p = pattern.trim().toLowerCase();
    if (!p) return false;
    if (p.startsWith('*.')) {
      const suffix = p.slice(1); // ".example.com"
      return lower.endsWith(suffix) && lower.length > suffix.length;
    }
    return lower === p;
  });
}

/**
 * Validate outbound URL against SSRF / Cloud Metadata / Embedded Credentials (OWASP API7:2023).
 */
export function validateOutboundUrl(
  rawUrl: string,
  options: ValidateOutboundUrlOptions = {},
): URL {
  let parsed: URL;
  try {
    parsed = new URL(String(rawUrl || '').trim());
  } catch {
    throw new BadRequestException('รูปแบบ URL ไม่ถูกต้อง');
  }

  if (parsed.username || parsed.password) {
    throw new BadRequestException('ไม่อนุญาตให้ระบุข้อมูลยืนยันตัวตน (user:pass@) ใน URL');
  }

  const protocol = parsed.protocol.toLowerCase();
  if (protocol !== 'https:' && protocol !== 'http:') {
    throw new BadRequestException('รองรับเฉพาะโปรโตคอล HTTP หรือ HTTPS เท่านั้น');
  }

  const hostname = parsed.hostname.toLowerCase();
  if (!hostname || isBlockedMetadataOrLinkLocalIp(hostname)) {
    throw new BadRequestException('URL ปลายทางถูกบล็อกตามนโยบายความปลอดภัย SSRF (Cloud Metadata / Link-Local)');
  }

  if (protocol === 'http:') {
    if (!options.allowHttpPrivate || !isPrivateOrLocalHost(hostname)) {
      throw new BadRequestException('การเชื่อมต่อภายนอกต้องใช้โปรโตคอล HTTPS เท่านั้น');
    }
  }

  if (options.allowedHosts && options.allowedHosts.length > 0) {
    if (!matchAllowedHost(hostname, options.allowedHosts)) {
      throw new BadRequestException(`โดเมน '${hostname}' ไม่อยู่ในรายการ Domain Allowlist`);
    }
  }

  return parsed;
}

/**
 * Safe HTTP fetch wrapper: validates URL, disables automatic redirects (API10), and enforces timeout.
 */
export async function safeFetch(
  rawUrl: string,
  init: RequestInit = {},
  options: SafeFetchOptions = {},
): Promise<Response> {
  const validated = validateOutboundUrl(rawUrl, options);
  const signal = init.signal || AbortSignal.timeout(options.timeoutMs ?? 8000);
  return fetch(validated.toString(), {
    ...init,
    redirect: 'manual',
    signal,
  });
}

/**
 * Escape HTML special characters before rendering untrusted strings inside HTML emails or Telegram HTML messages.
 */
export function escapeHtml(value: unknown): string {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Constant-time string comparison via SHA-256 digest + crypto.timingSafeEqual (OWASP API2).
 */
export function constantTimeEqual(a: string, b: string): boolean {
  const hashA = crypto.createHash('sha256').update(String(a || ''), 'utf8').digest();
  const hashB = crypto.createHash('sha256').update(String(b || ''), 'utf8').digest();
  return crypto.timingSafeEqual(hashA, hashB);
}
