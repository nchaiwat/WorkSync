import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as crypto from 'crypto';
import { TransactionLogsService } from '../transaction-logs/transaction-logs.service';
import { normalizeIp } from '../common/ip.util';

const RATE_LIMIT_MAX = 10;
const RATE_LIMIT_WINDOW_MS = 60 * 1000; // 60 seconds
const MIN_ELAPSED_MS = 350;
const CHALLENGE_MAX_AGE_MS = 24 * 60 * 60 * 1000;
const WHITELIST_IPS = new Set([
  '127.0.0.1',
  'localhost',
  '::1',
  '::ffff:127.0.0.1',
  '172.18.0.1',
  '157.173.219.153',
  '49.231.185.245',
  '58.8.190.63',
]);

export interface BotDefenseResult {
  allowed: boolean;
  statusCode?: number;
  message?: string;
  retryAfter?: number;
  challengeExpired?: boolean;
}

@Injectable()
export class BotDefenseService {
  private readonly logger = new Logger(BotDefenseService.name);
  private ipRecords = new Map<string, number[]>();

  constructor(
    private readonly transactionLogsService: TransactionLogsService,
    private readonly configService: ConfigService,
  ) {}

  private getChallengeSecret(): string {
    return this.configService.get<string>('JWT_SECRET') || 'worksync_super_secret_jwt_key_999888';
  }

  /**
   * Issue a server-signed HMAC-SHA256 login timing challenge (v2.16.0 Section F.4).
   */
  createLoginChallenge(): {
    challenge_token: string;
    server_ts_ms: number;
    min_elapsed_ms: number;
  } {
    const tsMs = Date.now();
    const nonce = crypto.randomBytes(8).toString('hex');
    const sig = crypto
      .createHmac('sha256', this.getChallengeSecret())
      .update(`${tsMs}.${nonce}`)
      .digest('hex');

    return {
      challenge_token: `${tsMs}.${nonce}.${sig}`,
      server_ts_ms: tsMs,
      min_elapsed_ms: MIN_ELAPSED_MS,
    };
  }

  /**
   * Verify server-signed HMAC-SHA256 login timing challenge against server clock only.
   */
  verifyLoginChallenge(
    token: string,
    minElapsedMs = MIN_ELAPSED_MS,
  ): {
    ok: boolean;
    deltaMs?: number;
    reason: 'OK' | 'INVALID_SIGNATURE' | 'TOO_FAST' | 'EXPIRED_CHALLENGE';
  } {
    const parts = String(token || '').split('.');
    if (parts.length !== 3) {
      return { ok: false, reason: 'INVALID_SIGNATURE' };
    }

    const [tsStr, nonce, sig] = parts;
    if (!tsStr || !nonce || !sig) {
      return { ok: false, reason: 'INVALID_SIGNATURE' };
    }

    const expected = crypto
      .createHmac('sha256', this.getChallengeSecret())
      .update(`${tsStr}.${nonce}`)
      .digest('hex');

    const sigBuf = Buffer.from(sig, 'utf8');
    const expectedBuf = Buffer.from(expected, 'utf8');
    if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
      return { ok: false, reason: 'INVALID_SIGNATURE' };
    }

    const tsMs = Number(tsStr);
    if (isNaN(tsMs)) {
      return { ok: false, reason: 'INVALID_SIGNATURE' };
    }

    const deltaMs = Date.now() - tsMs;
    if (deltaMs < minElapsedMs) {
      return { ok: false, deltaMs, reason: 'TOO_FAST' };
    }
    if (deltaMs > CHALLENGE_MAX_AGE_MS) {
      return { ok: false, deltaMs, reason: 'EXPIRED_CHALLENGE' };
    }

    return { ok: true, deltaMs, reason: 'OK' };
  }

  /**
   * Layer 1: Sliding-Window IP Rate Limiting (10 requests / 60 seconds).
   */
  async checkRateLimit(clientIp: string): Promise<BotDefenseResult> {
    const cleanIp = (clientIp || '127.0.0.1').trim();
    const now = Date.now();

    if (!WHITELIST_IPS.has(cleanIp)) {
      const timestamps = (this.ipRecords.get(cleanIp) || []).filter(
        (t) => t > now - RATE_LIMIT_WINDOW_MS,
      );

      if (timestamps.length >= RATE_LIMIT_MAX) {
        const oldest = timestamps[0];
        const retryAfter = Math.max(1, Math.ceil((oldest + RATE_LIMIT_WINDOW_MS - now) / 1000));
        this.ipRecords.set(cleanIp, timestamps);

        await this.transactionLogsService.recordLog({
          category: 'security_bot',
          action: 'IP_RATE_LIMITED',
          status: 'warning',
          ipAddress: normalizeIp(cleanIp),
          message: `IP ${cleanIp} ถูกบล็อกเนื่องจากส่งคำขอล็อกอินเกินกำหนด (10 ครั้ง/นาที)`,
          details: { ip: cleanIp, retryAfter, attempts: timestamps.length },
          triggeredBy: `ip:${cleanIp}`,
        });

        return {
          allowed: false,
          statusCode: 429,
          retryAfter,
          message: `คำขอเข้าสู่ระบบถี่เกินกำหนด กรุณารอ ${retryAfter} วินาที แล้วลองใหม่อีกครั้ง`,
        };
      }

      timestamps.push(now);
      this.ipRecords.set(cleanIp, timestamps);
    }

    return { allowed: true };
  }

  async checkBotDefense(
    clientIp: string,
    body: {
      corporate_fax?: string;
      security_honey?: string;
      login_challenge?: string;
      client_elapsed_ms?: number | string;
      form_render_ts?: number | string;
      username?: string;
    },
  ): Promise<BotDefenseResult> {
    const cleanIp = (clientIp || '127.0.0.1').trim();

    // ─── Layer 1: Sliding-Window IP Rate Limiting ─────────────────────────
    const rateResult = await this.checkRateLimit(cleanIp);
    if (!rateResult.allowed) {
      return rateResult;
    }

    // ─── Layer 2: Decoy Honeypot Trap Evaluation ──────────────────────────
    if (body.corporate_fax || body.security_honey) {
      await this.transactionLogsService.recordLog({
        category: 'security_bot',
        action: 'BOT_HONEYPOT_DETECTED',
        status: 'warning',
        ipAddress: normalizeIp(cleanIp),
        message: `ตรวจพบบอทกรอกฟิลด์ Decoy Honeypot จาก IP ${cleanIp}`,
        details: {
          ip: cleanIp,
          corporate_fax: body.corporate_fax,
          security_honey: body.security_honey,
          username: body.username,
        },
        triggeredBy: `ip:${cleanIp}`,
      });

      // Silent Rejection: Don't tell the attacker they hit a honeypot
      return {
        allowed: false,
        statusCode: 401,
        message: 'ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง',
      };
    }

    // ─── Layer 3: Clock-Skew-Proof Submission Velocity & Timing Guard ──────
    if (body.login_challenge) {
      const { ok, deltaMs, reason } = this.verifyLoginChallenge(body.login_challenge, MIN_ELAPSED_MS);
      if (!ok) {
        await this.transactionLogsService.recordLog({
          category: 'security_bot',
          action: 'BOT_TIMING_VIOLATION',
          status: 'warning',
          ipAddress: normalizeIp(cleanIp),
          message: `ตรวจพบความผิดปกติของการส่งฟอร์ม (${reason}${deltaMs !== undefined ? `, ${deltaMs}ms` : ''}) จาก IP ${cleanIp}`,
          details: { ip: cleanIp, reason, deltaMs },
          triggeredBy: `ip:${cleanIp}`,
        });

        const challengeExpired = reason === 'EXPIRED_CHALLENGE' || reason === 'INVALID_SIGNATURE';
        return {
          allowed: false,
          statusCode: 400,
          challengeExpired,
          message:
            reason === 'EXPIRED_CHALLENGE'
              ? 'หน้าเข้าสู่ระบบหมดอายุ กรุณาลองใหม่อีกครั้ง'
              : 'ตรวจพบความเร็วหรือรูปแบบการส่งข้อมูลผิดปกติ กรุณาลองใหม่อีกครั้ง',
        };
      }
    } else if (body.client_elapsed_ms !== undefined && body.client_elapsed_ms !== null) {
      const elapsed = Number(body.client_elapsed_ms);
      if (!isNaN(elapsed) && elapsed < MIN_ELAPSED_MS) {
        await this.transactionLogsService.recordLog({
          category: 'security_bot',
          action: 'BOT_TIMING_VIOLATION',
          status: 'warning',
          ipAddress: normalizeIp(cleanIp),
          message: `ตรวจพบความเร็วการส่งข้อมูลผิดปกติ (${elapsed}ms) จาก IP ${cleanIp}`,
          details: { ip: cleanIp, reason: 'CLIENT_ELAPSED_TOO_FAST', deltaMs: elapsed },
          triggeredBy: `ip:${cleanIp}`,
        });

        return {
          allowed: false,
          statusCode: 400,
          message: 'ตรวจพบความเร็วการส่งข้อมูลผิดปกติ กรุณาลองใหม่อีกครั้ง',
        };
      }
    }

    return { allowed: true };
  }
}
