import {
  Injectable,
  UnauthorizedException,
  ForbiddenException,
  ServiceUnavailableException,
  Logger,
  BadRequestException,
  InternalServerErrorException,
  HttpException,
} from '@nestjs/common';
import * as crypto from 'crypto';
import * as bcrypt from 'bcrypt';
import { SettingsService } from '../settings/settings.service';
import { TransactionLogsService } from '../transaction-logs/transaction-logs.service';
import { UsersService } from '../users/users.service';
import { AuthService } from './auth.service';
import { PrismaService } from '../prisma/prisma.service';
import { TelegramService } from '../telegram/telegram.service';
import { normalizeIp } from '../common/ip.util';
import { escapeHtml, safeFetch } from '../common/safe-fetch.util';
import { Prisma, Role } from '@prisma/client';

export interface AuthorizeUrlResponse {
  authorize_url: string;
  code_verifier: string;
  state: string;
}

@Injectable()
export class CiamSsoService {
  private readonly logger = new Logger(CiamSsoService.name);
  private jwksCache: { keys: any[]; fetchedAt: number } | null = null;

  constructor(
    private readonly settingsService: SettingsService,
    private readonly transactionLogsService: TransactionLogsService,
    private readonly usersService: UsersService,
    private readonly authService: AuthService,
    private readonly prisma: PrismaService,
    private readonly telegramService: TelegramService,
  ) {}

  // ─── PKCE Generator (RFC 7636) ──────────────────────────────────────────
  generatePkce(): { code_verifier: string; code_challenge: string } {
    // Generate 64-byte random string
    const code_verifier = crypto.randomBytes(48).toString('base64url');
    // SHA256 base64url encoded
    const code_challenge = crypto
      .createHash('sha256')
      .update(code_verifier)
      .digest('base64url');
    return { code_verifier, code_challenge };
  }

  // ─── Authorize URL ──────────────────────────────────────────────────────
  async getAuthorizeUrl(
    redirectUri: string,
    options?: { prompt?: string; reason?: string },
  ): Promise<AuthorizeUrlResponse> {
    const ssoEnabled = await this.settingsService.getBoolean('ciam_sso_enabled', true);
    const breakGlass = await this.settingsService.getBoolean('ciam_break_glass_active', false);

    if (!ssoEnabled || breakGlass) {
      throw new ServiceUnavailableException('ระบบ Central IAM SSO ปิดใช้งานชั่วคราว หรืออยู่ในโหมดฉุกเฉิน Break-Glass');
    }

    const baseUrl = (await this.settingsService.get('ciam_base_url', 'https://ciam.windowasia.com')).replace(/\/+$/, '');
    const clientId = await this.settingsService.get('ciam_client_id', 'worksync-spoke-client');

    const { code_verifier, code_challenge } = this.generatePkce();
    const state = `state_${Date.now()}_${crypto.randomBytes(6).toString('hex')}`;

    const params = new URLSearchParams({
      response_type: 'code',
      client_id: clientId,
      redirect_uri: redirectUri,
      scope: 'openid profile email',
      state,
      code_challenge,
      code_challenge_method: 'S256',
    });

    if (options?.prompt === 'login' || options?.reason === 'idle_timeout') {
      params.set('prompt', 'login');
      params.set('reason', options?.reason || 'idle_timeout');
    }

    const authorize_url = `${baseUrl}/oauth/authorize?${params.toString()}`;
    return {
      authorize_url,
      code_verifier,
      state,
    };
  }

  // ─── JWKS Public Key Retrieval ──────────────────────────────────────────
  private async getJwksKey(baseUrl: string, kid?: string): Promise<any> {
    const now = Date.now();
    // Cache for 10 minutes
    if (!this.jwksCache || now - this.jwksCache.fetchedAt > 600000) {
      const jwksUri = `${baseUrl}/.well-known/jwks.json`;
      const res = await safeFetch(jwksUri, {}, { timeoutMs: 4000 });
      if (!res.ok) {
        throw new Error(`Failed to fetch JWKS from ${jwksUri} (status ${res.status})`);
      }
      const data = await res.json();
      this.jwksCache = { keys: data.keys || [], fetchedAt: now };
    }

    if (!this.jwksCache.keys.length) {
      throw new Error('No keys found in JWKS');
    }

    if (kid) {
      const match = this.jwksCache.keys.find((k) => k.kid === kid);
      if (match) return match;
    }
    // Fallback to first RSA key
    return this.jwksCache.keys[0];
  }

  // ─── Verify RS256 ID Token ──────────────────────────────────────────────
  private async verifyIdToken(idToken: string, baseUrl: string, clientId: string): Promise<any> {
    const parts = idToken.split('.');
    if (parts.length !== 3) {
      throw new Error('Invalid JWT format (expected 3 segments)');
    }

    let header: any;
    let payload: any;
    try {
      header = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'));
      payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
    } catch {
      throw new Error('Could not parse JWT header or payload');
    }

    if (header.alg !== 'RS256') {
      throw new Error(`Unsupported JWT algorithm: ${header.alg}. Expected RS256.`);
    }

    const jwkKey = await this.getJwksKey(baseUrl, header.kid);
    const publicKey = crypto.createPublicKey({ key: jwkKey, format: 'jwk' });

    const verifier = crypto.createVerify('RSA-SHA256');
    verifier.update(`${parts[0]}.${parts[1]}`);
    const isSignatureValid = verifier.verify(publicKey, Buffer.from(parts[2], 'base64url'));

    if (!isSignatureValid) {
      throw new Error('SignatureVerificationFailed: RS256 signature mismatch');
    }

    // Claims Verification
    const nowSec = Math.floor(Date.now() / 1000);
    if (payload.exp && payload.exp < nowSec) {
      throw new Error('TokenExpired: ID Token has expired');
    }

    // Strict issuer comparison (Section B.3)
    if (payload.iss) {
      const expectedIss = baseUrl.replace(/\/+$/, '');
      const actualIss = String(payload.iss).replace(/\/+$/, '');
      if (actualIss !== expectedIss) {
        throw new Error(`IssuerMismatch: Expected ${expectedIss}, got ${actualIss}`);
      }
    }

    // Strict audience comparison (Section B.3)
    if (payload.aud) {
      const audArray = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
      if (!audArray.includes(clientId)) {
        throw new Error(`AudienceMismatch: Expected ${clientId}, got ${payload.aud}`);
      }
    }

    return payload;
  }

  // ─── SSO Callback & Token Exchange ──────────────────────────────────────
  async handleCallback(code: string, codeVerifier: string, redirectUri: string, ip: string, state?: string) {
    try {
      const [ssoEnabled, breakGlass] = await Promise.all([
        this.settingsService.getBoolean('ciam_sso_enabled', true),
        this.settingsService.getBoolean('ciam_break_glass_active', false),
      ]);
      if (!ssoEnabled || breakGlass) {
        await this.transactionLogsService.recordLog({
          category: 'ciam_sso',
          action: 'login_failed',
          status: 'warning',
          ipAddress: ip,
          message: 'ปฏิเสธการเข้าสู่ระบบ SSO: ระบบปิดใช้งาน SSO หรืออยู่ในโหมดฉุกเฉิน Break-Glass',
          details: { error: 'SsoDisabledOrBreakGlass', ip, state },
          triggeredBy: 'system:ciam',
        });
        throw new ServiceUnavailableException('ระบบ Central IAM SSO ปิดใช้งานชั่วคราว หรืออยู่ในโหมดฉุกเฉิน Break-Glass');
      }

      const baseUrl = (await this.settingsService.get('ciam_base_url', 'https://ciam.windowasia.com')).replace(/\/+$/, '');
      const clientId = await this.settingsService.get('ciam_client_id', 'worksync-spoke-client');
      const clientSecret = await this.settingsService.get('ciam_client_secret', 'sec_worksync_oauth_secret_2026');

      // 1. Exchange Code with CIAM Token Endpoint
      const tokenUrl = `${baseUrl}/api/v1/oauth/token`;
      const tokenPayload: Record<string, string> = {
        grant_type: 'authorization_code',
        code,
        redirect_uri: redirectUri,
        client_id: clientId,
        client_secret: clientSecret,
      };
      if (codeVerifier && codeVerifier.trim() !== '') {
        tokenPayload.code_verifier = codeVerifier.trim();
      }

      let tokenResponse: any;
      let responseOriginIp: string | null = null;
      try {
        const res = await safeFetch(
          tokenUrl,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
            body: JSON.stringify(tokenPayload),
          },
          { timeoutMs: 8000 },
        );

        responseOriginIp = res.headers.get('x-ciam-origin-ip');
        const resText = await res.text();
        if (!res.ok) {
          let errMsg = `CIAM Token Exchange failed with status ${res.status}`;
          try {
            const errObj = JSON.parse(resText);
            errMsg = errObj.error_description || errObj.message || errObj.detail || errMsg;
          } catch {}
          throw new Error(errMsg);
        }
        tokenResponse = JSON.parse(resText);
      } catch (err: any) {
        await this.transactionLogsService.recordLog({
          category: 'ciam_sso',
          action: 'login_failed',
          status: 'failed',
          ipAddress: ip,
          message: `การยืนยันตัวตน SSO ล้มเหลว: ${err.message}`,
          details: { error: 'TokenExchangeFailed', ip, browser_ip: ip, detail: err.message },
          triggeredBy: 'system:ciam',
        });
        throw new UnauthorizedException(`ไม่สามารถแลกเปลี่ยน Token กับ Central IAM ได้: ${err.message}`);
      }

      // 2. Verify ID Token
      const idToken = tokenResponse.id_token;
      if (!idToken) {
        throw new UnauthorizedException('Central IAM ไม่ได้ส่ง ID Token กลับมา');
      }

      let claims: any;
      try {
        claims = await this.verifyIdToken(idToken, baseUrl, clientId);
      } catch (err: any) {
        await this.transactionLogsService.recordLog({
          category: 'ciam_sso',
          action: 'login_failed',
          status: 'failed',
          ipAddress: ip,
          message: `การยืนยันตัวตน SSO ล้มเหลว: ลายเซ็นไม่ถูกต้องหรือ Token หมดอายุ`,
          details: { error: 'SignatureVerificationFailed', ip, browser_ip: ip, detail: err.message },
          triggeredBy: 'system:ciam',
        });
        throw new UnauthorizedException(`การตรวจสอบ ID Token ล้มเหลว: ${err.message}`);
      }

      const ciamOriginIp = normalizeIp(claims.ciam_origin_ip || responseOriginIp || ip);
      const username = claims.preferred_username || claims.username || claims.sub;
      const email = claims.email || null;
      const fullName = claims.name || claims.full_name || username;

      if (!username) {
        throw new UnauthorizedException('ไม่พบข้อมูลระบุตัวตน (username / sub) ใน ID Token');
      }

      const cleanUsername = String(username).trim();

      // 3. Resolve or Auto-Provision User (Case-insensitive check)
      let user = await this.prisma.user.findFirst({
        where: {
          OR: [
            { username: { equals: cleanUsername, mode: Prisma.QueryMode.insensitive } },
            ...(email ? [{ email: { equals: String(email).trim(), mode: Prisma.QueryMode.insensitive } }] : []),
          ],
        },
      });

      if (user) {
        // Check status (SSO Callback Inactive Guard - never auto-reactivate)
        if (user.status !== 'active') {
          await this.transactionLogsService.recordLog({
            category: 'ciam_sso',
            action: 'account_deactivated',
            eventId: 4625,
            severity: 'MEDIUM',
            status: 'warning',
            ipAddress: ip,
            message: `ปฏิเสธการเข้าสู่ระบบ: บัญชีพนักงาน '${cleanUsername}' ถูกระงับสิทธิ์ในระบบนี้`,
            details: { username: cleanUsername, ip, browser_ip: ip, reason: `status is ${user.status}` },
            triggeredBy: `user:${cleanUsername}`,
            targetUsername: cleanUsername,
          });
          throw new ForbiddenException(`บัญชีผู้ใช้ '${cleanUsername}' ถูกระงับสิทธิ์ในระบบ WorkSync`);
        }
      } else {
        // Least Privilege Auto-provisioning (D.7.2)
        const defaultGroup = await this.settingsService.get('ciam_auto_provision_group', 'User');
        const nameParts = fullName.trim().split(/\s+/);
        const firstName = nameParts[0] || cleanUsername;
        const lastName = nameParts.slice(1).join(' ') || '-';
        const randomPass = crypto.randomBytes(16).toString('hex');
        const hashedPassword = await bcrypt.hash(randomPass, 10);

        try {
          user = await this.prisma.user.create({
            data: {
              username: cleanUsername,
              email: email || `${cleanUsername}@waapps.net`,
              password: hashedPassword,
              firstName,
              lastName,
              role: Role.USER,
              status: 'active',
              isAdAuth: true,
              department: claims.department || 'Window Asia',
              position: claims.position || defaultGroup || 'Staff',
              passwordChangedAt: new Date(),
              mustChangePassword: false,
            },
          });

          await this.transactionLogsService.recordLog({
            category: 'ciam_sso',
            action: 'auto_provision_user',
            status: 'info',
            ipAddress: ciamOriginIp,
            message: `สร้างบัญชีผู้ใช้ใหม่อัตโนมัติจาก Central IAM: '${cleanUsername}'`,
            details: {
              username: cleanUsername,
              email,
              group_assigned: defaultGroup,
              browser_ip: ip,
              client_ip: ip,
              claims,
            },
            triggeredBy: 'system:ciam',
          });
        } catch (createErr: any) {
          this.logger.warn(`Auto-provisioning race condition or conflict for ${cleanUsername}: ${createErr.message}`);
          user = await this.prisma.user.findFirst({
            where: {
              OR: [
                { username: { equals: cleanUsername, mode: Prisma.QueryMode.insensitive } },
                ...(email ? [{ email: { equals: String(email).trim(), mode: Prisma.QueryMode.insensitive } }] : []),
              ],
            },
          });
          if (!user) {
            throw new InternalServerErrorException(`ไม่สามารถสร้างบัญชีผู้ใช้ใหม่สำหรับ '${cleanUsername}' ได้: ${createErr.message}`);
          }
        }
      }

      // 4. Issue WorkSync Session Token
      const tokenData = await this.authService.login(user, { authProvider: 'sso' });

      // 5. Record SSO-01 Login Success
      await this.transactionLogsService.recordLog({
        category: 'ciam_sso',
        action: 'login_success',
        status: 'success',
        ipAddress: ciamOriginIp,
        message: `เข้าสู่ระบบผ่าน Central IAM SSO สำเร็จ: ผู้ใช้ '${cleanUsername}'`,
        details: {
          username: cleanUsername,
          ip: ciamOriginIp,
          browser_ip: ip,
          client_ip: ip,
          ciam_issuer: baseUrl,
          auth_method: 'OIDC_PKCE_S256',
          role: user.role,
        },
        triggeredBy: `user:${cleanUsername}`,
      });

      return {
        access_token: tokenData.access_token,
        refresh_token: tokenData.refresh_token,
        expires: tokenData.expires,
        token_type: 'bearer',
        auth_provider: 'sso',
        ciam_base_url: baseUrl,
        user: this.authService.formatUser(user),
      };
    } catch (err: any) {
      this.logger.error(`[CIAM SSO Callback Error] ${err.message}`, err.stack);
      if (err instanceof HttpException) {
        throw err;
      }
      throw new InternalServerErrorException(
        `การยืนยันตัวตน SSO ล้มเหลว (${err.message || 'เกิดข้อผิดพลาดในการประมวลผลข้อมูลผู้ใช้งาน'})`
      );
    }
  }

  // ─── Break-Glass Toggle ─────────────────────────────────────────────────
  async toggleBreakGlass(active: boolean, reason: string, adminUsername: string, ip: string) {
    const prevState = await this.settingsService.getBoolean('ciam_break_glass_active', false);
    await this.settingsService.updateCiamConfig(
      { ciam_break_glass_active: active },
      adminUsername,
      ip,
    );

    await this.transactionLogsService.recordLog({
      category: 'security_break_glass',
      action: 'toggle_break_glass',
      status: active ? 'warning' : 'success',
      ipAddress: ip,
      message: `สลับสถานะระบบ Break-Glass: ${active ? 'ENABLED' : 'DISABLED'} โดย '${adminUsername}'`,
      details: {
        break_glass_active: active,
        reason: reason || 'Admin Manual Toggle',
        ip,
        prev_state: prevState,
      },
      triggeredBy: `user:${adminUsername}`,
    });

    // ISO 27001 Emergency Broadcast to IT Administration Telegram
    try {
      const emergencyMessage =
        `🚨 <b>[WorkSync Emergency Alert]</b>\n` +
        `สถานะระบบ Break-Glass: <b>${active ? '⚠️ เปิดใช้งาน (ACTIVE)' : '✅ ปิดการใช้งาน (DISABLED)'}</b>\n` +
        `ดำเนินการโดย: <code>${escapeHtml(adminUsername)}</code>\n` +
        `เหตุผล: ${escapeHtml(reason || 'Admin Manual Toggle')}\n` +
        `IP ที่ทำรายการ: <code>${escapeHtml(ip)}</code>\n` +
        `เวลา: ${new Date().toLocaleString('th-TH', { timeZone: 'Asia/Bangkok' })}`;

      const adminUsers = await this.prisma.user.findMany({
        where: { role: Role.ADMIN, telegramId: { not: null } },
        select: { telegramId: true },
      });
      const notifyIds = adminUsers
        .map((a) => a.telegramId?.trim())
        .filter((id): id is string => Boolean(id));

      const defaultChatId = process.env.TELEGRAM_CHAT_ID;
      if (defaultChatId && !notifyIds.includes(defaultChatId.trim())) {
        notifyIds.push(defaultChatId.trim());
      }

      if (notifyIds.length > 0) {
        await this.telegramService.broadcastNotification(notifyIds, emergencyMessage);
      }
    } catch (err: any) {
      this.logger.warn(`Could not dispatch Break-Glass telegram alert: ${err.message}`);
    }

    return {
      status: 'success',
      break_glass_active: active,
      message: `ระบบ Break-Glass ถูก ${active ? 'เปิดใช้งาน (Active)' : 'ปิดการใช้งาน (Deactivated)'} เรียบร้อยแล้ว`,
    };
  }
}
