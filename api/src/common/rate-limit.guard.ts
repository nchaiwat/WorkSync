import {
  Injectable,
  CanActivate,
  ExecutionContext,
  SetMetadata,
  HttpException,
  HttpStatus,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { TransactionLogsService } from '../transaction-logs/transaction-logs.service';
import { extractClientIp } from './ip.util';

export const RATE_LIMIT_METADATA_KEY = 'worksync_rate_limit';

export interface RateLimitOptions {
  limit: number;
  windowSec: number;
  scope?: 'ip' | 'user';
  bypassCorporateWhitelist?: boolean;
  actionName?: string;
}

export const RateLimit = (options: RateLimitOptions) =>
  SetMetadata(RATE_LIMIT_METADATA_KEY, options);

const CORPORATE_WHITELIST_IPS = new Set([
  '127.0.0.1',
  'localhost',
  '::1',
  '::ffff:127.0.0.1',
  '172.18.0.1',
  '157.173.219.153',
  '49.231.185.245',
  '58.8.190.63',
]);

@Injectable()
export class RateLimitService {
  private readonly buckets = new Map<string, number[]>();
  private lastCleanupAt = Date.now();

  private cleanup(now: number) {
    if (now - this.lastCleanupAt < 5 * 60 * 1000) return;
    this.lastCleanupAt = now;
    const maxWindowMs = 60 * 60 * 1000;
    for (const [k, stamps] of this.buckets.entries()) {
      const fresh = stamps.filter((t) => t > now - maxWindowMs);
      if (fresh.length === 0) {
        this.buckets.delete(k);
      } else {
        this.buckets.set(k, fresh);
      }
    }
  }

  check(
    bucketKey: string,
    limit: number,
    windowSec: number,
  ): { allowed: boolean; retryAfter: number; attempts: number } {
    const now = Date.now();
    this.cleanup(now);
    const windowMs = Math.max(1, windowSec) * 1000;
    const timestamps = (this.buckets.get(bucketKey) || []).filter((t) => t > now - windowMs);

    if (timestamps.length >= limit) {
      const oldest = timestamps[0];
      const retryAfter = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
      this.buckets.set(bucketKey, timestamps);
      return { allowed: false, retryAfter, attempts: timestamps.length };
    }

    timestamps.push(now);
    this.buckets.set(bucketKey, timestamps);
    return { allowed: true, retryAfter: 0, attempts: timestamps.length };
  }
}

@Injectable()
export class RateLimitGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly rateLimitService: RateLimitService,
    private readonly transactionLogsService: TransactionLogsService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const options = this.reflector.getAllAndOverride<RateLimitOptions>(RATE_LIMIT_METADATA_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    if (!options) return true;

    const http = context.switchToHttp();
    const req = http.getRequest<any>();
    const res = http.getResponse<any>();
    const ip = extractClientIp(req);

    if (options.bypassCorporateWhitelist && CORPORATE_WHITELIST_IPS.has(ip)) {
      return true;
    }

    const user = req.user;
    const scopeId =
      options.scope === 'user' && user?.id
        ? `user:${user.id}`
        : `ip:${ip}`;
    const actionKey = options.actionName || `${req.method}:${req.route?.path || req.path || 'unknown'}`;
    const bucketKey = `${actionKey}::${scopeId}`;

    const result = this.rateLimitService.check(bucketKey, options.limit, options.windowSec);
    if (!result.allowed) {
      if (res && typeof res.setHeader === 'function') {
        res.setHeader('Retry-After', String(result.retryAfter));
      }

      await this.transactionLogsService.recordLog({
        category: 'security_bot',
        action: options.actionName || 'API_RATE_LIMITED',
        status: 'warning',
        ipAddress: ip,
        message: `คำขอเกินขีดจำกัด Rate Limit (${options.limit} ครั้ง/${options.windowSec} วินาที) ที่ ${actionKey}`,
        details: {
          ip,
          scope: scopeId,
          action: actionKey,
          limit: options.limit,
          window_sec: options.windowSec,
          retry_after: result.retryAfter,
        },
        triggeredBy: user?.username ? `user:${user.username}` : `ip:${ip}`,
      });

      throw new HttpException(
        {
          detail: `คำขอถี่เกินกำหนด กรุณารอ ${result.retryAfter} วินาที แล้วลองใหม่อีกครั้ง`,
          message: `คำขอถี่เกินกำหนด กรุณารอ ${result.retryAfter} วินาที แล้วลองใหม่อีกครั้ง`,
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    return true;
  }
}
