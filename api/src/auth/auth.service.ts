import { Injectable, UnauthorizedException, BadRequestException, ForbiddenException, HttpException, HttpStatus, Logger } from '@nestjs/common';
import { UsersService } from '../users/users.service';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import * as bcrypt from 'bcrypt';
import * as crypto from 'crypto';
import { Role } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

import { SettingsService } from '../settings/settings.service';
import { TransactionLogsService } from '../transaction-logs/transaction-logs.service';
import { SessionActivityService } from './session-activity.service';
import { validatePasswordComplexity, checkPasswordExpiry } from './password-policy';
import { safeFetch, validateOutboundUrl } from '../common/safe-fetch.util';

const PIN_MAX_FAILED_ATTEMPTS = 5;
const PIN_LOCKOUT_MS = 15 * 60 * 1000; // 15 minutes

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);
  private readonly pinFailures = new Map<string, { count: number; lockedUntil?: number }>();

  constructor(
    private readonly usersService: UsersService,
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
    private readonly prisma: PrismaService,
    private readonly settingsService: SettingsService,
    private readonly transactionLogsService: TransactionLogsService,
    private readonly sessionActivityService: SessionActivityService,
  ) {}

  // ─── AES-256-GCM Encryption (Deprecating but keeping if needed elsewhere) ─

  private encryptPayload(data: object): { iv: string; encrypted: string; authTag: string } {
    const sharedKey = this.configService.get<string>('AD_SHARED_KEY') || '';
    const key = crypto.createHash('sha256').update(sharedKey).digest();
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    const json = JSON.stringify(data);
    const encrypted = Buffer.concat([cipher.update(json, 'utf8'), cipher.final()]);
    const authTag = cipher.getAuthTag();
    return {
      iv: iv.toString('hex'),
      encrypted: encrypted.toString('hex'),
      authTag: authTag.toString('hex'),
    };
  }

  // ─── AD Gateway Authentication ──────────────────────────────────────────

  private async authenticateViaADGateway(
    username: string,
    password: string,
  ): Promise<{ success: boolean; token?: string; message?: string }> {
    let gatewayUrl = await this.settingsService.get('ciam_ad_gateway_url', '');
    if (gatewayUrl) {
      gatewayUrl = gatewayUrl.replace(/\/+$/, '');
      if (!gatewayUrl.includes('/api/v2/login')) {
        gatewayUrl = `${gatewayUrl}/api/v2/login`;
      }
    } else {
      gatewayUrl = this.configService.get<string>('AD_GATEWAY_URL') || 'http://172.17.0.1:3100/api/v2/login';
    }

    const appId = this.configService.get<string>('AD_APP_ID') || 'worksync';
    const secretKey = this.configService.get<string>('AD_SECRET_KEY') || '';
    if (!secretKey) {
      throw new Error('ยังไม่ได้ตั้งค่า AD_SECRET_KEY ใน Environment ของระบบ');
    }

    // Validate AD Gateway URL (allow private LAN HTTP, block Cloud Metadata & embedded credentials)
    validateOutboundUrl(gatewayUrl, { allowHttpPrivate: true });

    // Format ISO timestamp shifted by +7 hours to local Bangkok time, structured as YYYY-MM-DDTHH:mm:ssZ
    const tzoffset = 7 * 60 * 60 * 1000;
    const localTime = new Date(Date.now() + tzoffset);
    const timestampStr = localTime.toISOString().split('.')[0] + 'Z';

    const payload = {
      app_id: appId,
      secret_key: secretKey,
      username,
      password,
      timestamp: timestampStr,
    };

    try {
      this.logger.log(`[AD Auth Request] Target: ${gatewayUrl} (user: ${username})`);

      const res = await safeFetch(
        gatewayUrl,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        },
        { allowHttpPrivate: true, timeoutMs: 10000 },
      );

      const responseText = await res.clone().text().catch(() => '');
      this.logger.log(`[AD Auth Response] Status: ${res.status}`);

      if (!res.ok) {
        let message = `AD Gateway returned status ${res.status}`;
        try {
          const err = JSON.parse(responseText);
          message = err.message || message;
        } catch {}
        throw new Error(message);
      }

      let result: any = {};
      try {
        result = JSON.parse(responseText);
      } catch {}

      return {
        success: result.status === 'success',
        token: result.token,
        message: result.message,
      };
    } catch (err: any) {
      console.error(`[AD Auth Exception] Error: ${err.message}`);
      throw new Error(err.message || 'ไม่สามารถเชื่อมต่อ AD Gateway ได้');
    }
  }

  // ─── Record Login Logs ──────────────────────────────────────────────────

  private async recordLoginLog(
    username: string,
    authType: 'AD' | 'LOCAL',
    ipAddress: string,
    status: 'ACCEPT' | 'REJECT' | 'DENIED' | 'ERROR',
    message?: string,
  ) {
    try {
      await this.prisma.loginLog.create({
        data: {
          username,
          authType,
          ipAddress,
          status,
          message,
        },
      });
    } catch (err) {
      console.error('Failed to write login log:', err);
    }
  }

  // ─── User Validation ────────────────────────────────────────────────────

  async validateUser(
    identifier: string,
    pass: string,
    authType: 'ad' | 'local' = 'local',
    ipAddress: string = 'unknown',
  ): Promise<any> {
    const loginMode = authType === 'ad' ? 'AD' : 'LOCAL';

    // lookup by email or username
    let user = await this.usersService.findOneByEmail(identifier);
    if (!user) {
      user = await this.usersService.findOneByUsername(identifier);
    }

    // 1. User not found in system
    if (!user) {
      await this.recordLoginLog(identifier, loginMode, ipAddress, 'DENIED', 'ไม่พบผู้ใช้งานนี้ในระบบ WorkSync');
      await this.transactionLogsService.recordLog({
        category: 'auth_local',
        action: 'login_failed',
        eventId: 4625,
        severity: 'MEDIUM',
        status: 'failed',
        ipAddress,
        message: `เข้าสู่ระบบ (${loginMode}) ล้มเหลว: ไม่พบผู้ใช้งาน '${identifier}'`,
        details: { username: identifier, auth_type: loginMode, reason: 'UserNotFound' },
        triggeredBy: `user:${identifier}`,
        targetUsername: identifier,
      });
      return null;
    }

    // 2. User status is not active
    if (user.status !== 'active') {
      await this.recordLoginLog(user.username, loginMode, ipAddress, 'DENIED', `บัญชีผู้ใช้อยู่ในสถานะ ${user.status}`);
      await this.transactionLogsService.recordLog({
        category: 'auth_local',
        action: 'login_failed',
        eventId: 4625,
        severity: 'MEDIUM',
        status: 'warning',
        ipAddress,
        message: `ปฏิเสธการเข้าสู่ระบบ (${loginMode}): บัญชี '${user.username}' อยู่ในสถานะ ${user.status}`,
        details: { username: user.username, auth_type: loginMode, reason: `status:${user.status}` },
        triggeredBy: `user:${user.username}`,
        targetUsername: user.username,
      });
      return null;
    }

    // 3. AD Authentication Path
    if (authType === 'ad') {
      if (!user.isAdAuth) {
        await this.recordLoginLog(user.username, 'AD', ipAddress, 'DENIED', 'บัญชีผู้ใช้นี้ยังไม่เปิดการใช้งาน Active Directory Authentication');
        await this.transactionLogsService.recordLog({
          category: 'auth_local',
          action: 'login_failed',
          eventId: 4625,
          severity: 'MEDIUM',
          status: 'warning',
          ipAddress,
          message: `ปฏิเสธการเข้าสู่ระบบ AD: บัญชี '${user.username}' ไม่ได้เปิดใช้งาน AD Auth`,
          details: { username: user.username, auth_type: 'AD', reason: 'AdAuthDisabled' },
          triggeredBy: `user:${user.username}`,
          targetUsername: user.username,
        });
        return null;
      }

      // Check if password matches locally first to reduce calls to AD Gateway
      const isLocalMatch = await bcrypt.compare(pass, user.password);
      if (isLocalMatch) {
        await this.recordLoginLog(user.username, 'AD', ipAddress, 'ACCEPT', 'เข้าสู่ระบบผ่าน Active Directory สำเร็จ (ใช้ข้อมูลที่แคชไว้)');
        await this.transactionLogsService.recordLog({
          category: 'auth_local',
          action: 'login_success',
          eventId: 4624,
          severity: 'INFO',
          status: 'success',
          ipAddress,
          message: `เข้าสู่ระบบผ่าน Active Directory สำเร็จ: '${user.username}'`,
          details: { username: user.username, auth_type: 'AD', cached: true },
          triggeredBy: `user:${user.username}`,
          targetUsername: user.username,
        });
        await this.checkAndRecordBreakGlassLogin(user.username, ipAddress);
        const { password, ...result } = user;
        return result;
      }

      try {
        const adResult = await this.authenticateViaADGateway(user.username, pass);
        if (!adResult.success) {
          await this.recordLoginLog(
            user.username,
            'AD',
            ipAddress,
            'REJECT',
            adResult.message || 'รหัสผ่าน AD ไม่ถูกต้อง หรือบัญชีไม่มีสิทธิ์ในกลุ่ม AD',
          );
          await this.transactionLogsService.recordLog({
            category: 'auth_local',
            action: 'login_failed',
            eventId: 4625,
            severity: 'MEDIUM',
            status: 'failed',
            ipAddress,
            message: `เข้าสู่ระบบผ่าน AD ล้มเหลวสำหรับ '${user.username}'`,
            details: { username: user.username, auth_type: 'AD', reason: adResult.message || 'InvalidAdCredentials' },
            triggeredBy: `user:${user.username}`,
            targetUsername: user.username,
          });
          return null;
        }

        // Sync Password to local database
        await this.usersService.update(user.id, {
          password: pass, // usersService.update automatically bcrypt-hashes the password
        });

        await this.recordLoginLog(user.username, 'AD', ipAddress, 'ACCEPT', 'เข้าสู่ระบบผ่าน Active Directory สำเร็จ');
        await this.transactionLogsService.recordLog({
          category: 'auth_local',
          action: 'login_success',
          eventId: 4624,
          severity: 'INFO',
          status: 'success',
          ipAddress,
          message: `เข้าสู่ระบบผ่าน Active Directory สำเร็จ: '${user.username}'`,
          details: { username: user.username, auth_type: 'AD' },
          triggeredBy: `user:${user.username}`,
          targetUsername: user.username,
        });
        await this.checkAndRecordBreakGlassLogin(user.username, ipAddress);

        const { password, ...result } = user;
        return result;
      } catch (err: any) {
        await this.recordLoginLog(user.username, 'AD', ipAddress, 'ERROR', err.message || 'เกิดข้อผิดพลาดในการเชื่อมต่อกับ AD Gateway');
        await this.transactionLogsService.recordLog({
          category: 'auth_local',
          action: 'login_failed',
          eventId: 4625,
          severity: 'MEDIUM',
          status: 'failed',
          ipAddress,
          message: `เข้าสู่ระบบ AD ขัดข้องสำหรับ '${user.username}': ${err.message || 'Gateway error'}`,
          details: { username: user.username, auth_type: 'AD', reason: 'AdGatewayError', detail: err.message },
          triggeredBy: `user:${user.username}`,
          targetUsername: user.username,
        });
        return null;
      }
    }

    // 4. Local Authentication Path
    const isMatch = await bcrypt.compare(pass, user.password);
    if (isMatch) {
      await this.recordLoginLog(user.username, 'LOCAL', ipAddress, 'ACCEPT', 'เข้าสู่ระบบสำเร็จ');
      await this.transactionLogsService.recordLog({
        category: 'auth_local',
        action: 'login_success',
        eventId: 4624,
        severity: 'INFO',
        status: 'success',
        ipAddress,
        message: `เข้าสู่ระบบด้วยบัญชีท้องถิ่นสำเร็จ: '${user.username}'`,
        details: { username: user.username, auth_type: 'LOCAL' },
        triggeredBy: `user:${user.username}`,
        targetUsername: user.username,
      });
      await this.checkAndRecordBreakGlassLogin(user.username, ipAddress);

      // Check 90-Day Forced Password Rotation (Section 13 / v2.12.0)
      const { expired, daysLeft } = checkPasswordExpiry(
        (user as any).passwordChangedAt,
        user.createdAt,
      );
      const mustChange = Boolean((user as any).mustChangePassword) || expired;

      const { password, ...result } = user;
      return {
        ...result,
        must_change_password: mustChange,
        password_expired: expired,
        days_left: daysLeft,
      };
    }

    await this.recordLoginLog(user.username, 'LOCAL', ipAddress, 'REJECT', 'รหัสผ่านไม่ถูกต้อง');
    await this.transactionLogsService.recordLog({
      category: 'auth_local',
      action: 'login_failed',
      eventId: 4625,
      severity: 'MEDIUM',
      status: 'failed',
      ipAddress,
      message: `เข้าสู่ระบบด้วยบัญชีท้องถิ่นไม่สำเร็จ (รหัสผ่านไม่ถูกต้อง): '${user.username}'`,
      details: { username: user.username, auth_type: 'LOCAL', reason: 'InvalidPassword' },
      triggeredBy: `user:${user.username}`,
      targetUsername: user.username,
    });
    return null;
  }

  async validateUserPin(
    identifier: string,
    pin: string,
    deviceToken: string,
    ipAddress: string = '127.0.0.1 (SYSTEM)',
  ): Promise<any> {
    let user = await this.usersService.findOneByEmail(identifier);
    if (!user) {
      user = await this.usersService.findOneByUsername(identifier);
    }

    const lockKey = (user?.username || identifier || '').trim().toLowerCase();
    const now = Date.now();
    const record = this.pinFailures.get(lockKey);

    // 1. Check account lockout before evaluating PIN
    if (record?.lockedUntil && record.lockedUntil > now) {
      const waitMinutes = Math.max(1, Math.ceil((record.lockedUntil - now) / 60000));
      await this.transactionLogsService.recordLog({
        category: 'security_pin',
        action: 'PIN_LOCKED',
        status: 'warning',
        ipAddress,
        message: `ปฏิเสธการเข้าสู่ระบบด้วย PIN: บัญชี '${lockKey}' ถูกล็อกชั่วคราว (รออีก ${waitMinutes} นาที)`,
        details: { username: lockKey, wait_minutes: waitMinutes, ip: ipAddress },
        triggeredBy: `user:${lockKey}`,
      });
      throw new HttpException(
        {
          message: `บัญชีถูกล็อกชั่วคราวเนื่องจากกรอก PIN ผิดเกิน ${PIN_MAX_FAILED_ATTEMPTS} ครั้ง กรุณารอ ${waitMinutes} นาที`,
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    // 2. Forbid ADMIN accounts from using PIN authentication (OWASP API2 #4 / Policy)
    if (user && user.role === Role.ADMIN) {
      await this.transactionLogsService.recordLog({
        category: 'security_pin',
        action: 'PIN_ADMIN_FORBIDDEN',
        status: 'warning',
        ipAddress,
        message: `ปฏิเสธการเข้าสู่ระบบด้วย PIN สำหรับบัญชีผู้ดูแลระบบ '${user.username}'`,
        details: { username: user.username, role: user.role, ip: ipAddress },
        triggeredBy: `user:${user.username}`,
      });
      throw new ForbiddenException('บัญชีผู้ดูแลระบบ (Admin) ไม่ได้รับอนุญาตให้เข้าสู่ระบบด้วย PIN Code');
    }

    if (user && user.status === 'active' && user.pinCode) {
      const isMatch = await bcrypt.compare(pin, user.pinCode);
      if (isMatch) {
        let devices: string[] = [];
        if (user.devices) {
          try {
            devices = Array.isArray(user.devices) ? (user.devices as string[]) : [];
          } catch {
            devices = [];
          }
        }
        if (devices.includes(deviceToken)) {
          this.pinFailures.delete(lockKey);
          await this.recordLoginLog(user.username, 'LOCAL', ipAddress, 'ACCEPT', 'เข้าสู่ระบบด้วย PIN Code สำเร็จ');
          await this.transactionLogsService.recordLog({
            category: 'security_pin',
            action: 'PIN_LOGIN_SUCCESS',
            status: 'success',
            ipAddress,
            message: `เข้าสู่ระบบด้วย PIN Code สำเร็จ: '${user.username}'`,
            details: { username: user.username, ip: ipAddress },
            triggeredBy: `user:${user.username}`,
          });
          const { password, pinCode, ...result } = user;
          return result;
        }
      }
    }

    // Record failure & lock after 5 consecutive failures
    const nextCount = (record && (!record.lockedUntil || record.lockedUntil <= now) ? record.count : 0) + 1;
    const isNowLocked = nextCount >= PIN_MAX_FAILED_ATTEMPTS;
    this.pinFailures.set(lockKey, {
      count: nextCount,
      lockedUntil: isNowLocked ? now + PIN_LOCKOUT_MS : undefined,
    });

    await this.recordLoginLog(
      user?.username || identifier,
      'LOCAL',
      ipAddress,
      'REJECT',
      isNowLocked ? 'กรอก PIN ผิดครบ 5 ครั้ง (ล็อกบัญชีชั่วคราว 15 นาที)' : 'PIN Code หรือเครื่องไม่ถูกต้อง',
    );
    await this.transactionLogsService.recordLog({
      category: 'security_pin',
      action: isNowLocked ? 'PIN_LOCKED' : 'PIN_LOGIN_FAILED',
      status: 'warning',
      ipAddress,
      message: isNowLocked
        ? `ล็อกการเข้าสู่ระบบด้วย PIN ชั่วคราว 15 นาทีสำหรับ '${lockKey}' หลังกรอกผิด ${nextCount} ครั้ง`
        : `เข้าสู่ระบบด้วย PIN ไม่สำเร็จสำหรับ '${lockKey}' (ครั้งที่ ${nextCount}/${PIN_MAX_FAILED_ATTEMPTS})`,
      details: { username: lockKey, attempts: nextCount, locked: isNowLocked, ip: ipAddress },
      triggeredBy: `user:${lockKey}`,
    });

    if (isNowLocked) {
      throw new HttpException(
        {
          message: `กรอก PIN ผิดเกิน ${PIN_MAX_FAILED_ATTEMPTS} ครั้ง บัญชีถูกล็อกชั่วคราว 15 นาที`,
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    return null;
  }

  async login(
    user: any,
    options?: { authProvider?: 'sso' | 'local'; launchOrigin?: 'portal' | 'direct' },
  ) {
    // Update last access
    await this.usersService.updateLastAccess(user.id);
    const rawTtl = await this.settingsService.getNumber('ciam_session_ttl_minutes', 480);
    const sessionTtlMinutes = Math.min(1440, Math.max(15, Math.round(rawTtl || 480)));
    const sid = crypto.randomUUID();
    const authProvider = options?.authProvider || 'local';
    const launchOrigin = options?.launchOrigin || 'direct';
    const payload = {
      email: user.email,
      sub: user.id,
      role: user.role,
      sid,
      auth_provider: authProvider,
      launch_origin: launchOrigin,
    };

    this.sessionActivityService.startSession(sid, user.id, user.username);

    return {
      access_token: this.jwtService.sign(payload, { expiresIn: `${sessionTtlMinutes}m` }),
      refresh_token: this.jwtService.sign(payload, { expiresIn: '7d' }),
      expires: sessionTtlMinutes * 60 * 1000,
      auth_provider: authProvider,
      launch_origin: launchOrigin,
      user: {
        id: user.id,
        username: user.username,
        email: user.email,
        first_name: user.firstName,
        last_name: user.lastName,
        role: user.role,
        must_change_password: Boolean(user.must_change_password),
        password_expired: Boolean(user.password_expired),
        days_left: user.days_left ?? 90,
      },
      must_change_password: Boolean(user.must_change_password),
      password_expired: Boolean(user.password_expired),
      days_left: user.days_left ?? 90,
    };
  }

  // ─── Local Password Policy: Change Password (v2.12.0) ────────────────────
  async changeLocalPassword(
    userId: string,
    oldPass: string,
    newPass: string,
    ipAddress: string = 'unknown',
  ) {
    const user = await this.usersService.findOneById(userId);
    if (!user) {
      throw new UnauthorizedException('ไม่พบผู้ใช้งานนี้ในระบบ');
    }

    // 1. Verify old password
    const isOldMatch = await bcrypt.compare(oldPass, user.password);
    if (!isOldMatch) {
      await this.transactionLogsService.recordLog({
        category: 'security_password',
        action: 'change_password_failed',
        status: 'failed',
        ipAddress,
        message: `เปลี่ยนรหัสผ่านไม่สำเร็จ: รหัสผ่านเดิมไม่ถูกต้องสำหรับ '${user.username}'`,
        details: { username: user.username, ip: ipAddress, reason: 'InvalidOldPassword' },
        triggeredBy: `user:${user.username}`,
      });
      throw new BadRequestException('รหัสผ่านเดิมไม่ถูกต้อง');
    }

    // 2. Validate complexity standard (Section 13.1)
    const complexity = validatePasswordComplexity(newPass, user.username);
    if (!complexity.valid) {
      await this.transactionLogsService.recordLog({
        category: 'security_password',
        action: 'change_password_failed',
        status: 'failed',
        ipAddress,
        message: `เปลี่ยนรหัสผ่านไม่สำเร็จ: รหัสผ่านใหม่ไม่ผ่านเกณฑ์ความซับซ้อน (${complexity.error})`,
        details: { username: user.username, ip: ipAddress, error: complexity.error },
        triggeredBy: `user:${user.username}`,
      });
      throw new BadRequestException(complexity.error || 'รหัสผ่านใหม่ไม่ผ่านเกณฑ์ความซับซ้อน');
    }

    // 3. Hash and save new password
    const hashedPassword = await bcrypt.hash(newPass.trim(), 10);
    const now = new Date();
    await this.prisma.user.update({
      where: { id: user.id },
      data: {
        password: hashedPassword,
        passwordChangedAt: now,
        mustChangePassword: false,
      },
    });

    // 4. Audit log
    await this.transactionLogsService.recordLog({
      category: 'security_password',
      action: 'change_local_password',
      status: 'success',
      ipAddress,
      message: `เปลี่ยนรหัสผ่านบัญชีท้องถิ่นสำเร็จสำหรับ '${user.username}' (มีอายุ 90 วัน)`,
      details: {
        username: user.username,
        ip: ipAddress,
        password_changed_at: now.toISOString(),
      },
      triggeredBy: `user:${user.username}`,
    });

    return {
      status: 'SUCCESS',
      message: 'เปลี่ยนรหัสผ่านเรียบร้อยแล้ว (มีอายุ 90 วัน)',
      password_changed_at: now,
      must_change_password: false,
    };
  }

  // Format prisma user object to snake_case for frontend compatibility
  formatUser(user: any) {
    if (!user) return null;

    const isAd = Boolean(user.isAdAuth);
    let mustChange = false;
    let isExpired = false;
    let daysLeft = 90;

    if (!isAd) {
      try {
        const expiry = checkPasswordExpiry(user.passwordChangedAt, user.createdAt);
        isExpired = expiry.expired;
        daysLeft = expiry.daysLeft;
        mustChange = Boolean(user.mustChangePassword) || isExpired;
      } catch {
        mustChange = false;
        isExpired = false;
      }
    }

    let roleName = 'User';
    let roleId = 'user';
    const roleStr = typeof user.role === 'string' ? user.role : (user.role?.name || 'USER');
    if (roleStr === 'ADMIN' || roleStr === 'Administrator') {
      roleName = 'Administrator';
      roleId = 'f9826f7f-a8b9-4fe0-9d61-3047fbc101f0';
    } else if (roleStr === 'AUDITOR' || roleStr === 'Auditor') {
      roleName = 'Auditor';
      roleId = 'auditor';
    }

    return {
      id: user.id,
      email: user.email,
      username: user.username,
      first_name: user.firstName || '',
      last_name: user.lastName || '',
      nickname: user.nickname || null,
      status: user.status || 'active',
      role: {
        id: roleId,
        name: roleName,
      },
      department: user.department || null,
      position: user.position || null,
      avatar_url: user.avatarUrl || null,
      telegram_id: user.telegramId || null,
      is_ad_auth: isAd,
      must_change_password: mustChange,
      password_expired: isExpired,
      days_left: daysLeft,
      email_digest_enabled: Boolean(user.emailDigestEnabled),
      email_digest_time: user.emailDigestTime || '08:30',
      email_digest_types: user.emailDigestTypes || ['my_tasks', 'involved_tasks', 'assigned_by_me'],
      last_access: user.lastAccess
        ? (user.lastAccess instanceof Date ? user.lastAccess.toISOString() : String(user.lastAccess))
        : null,
    };
  }

  async getUserPreviousAccess(username: string): Promise<Date | null> {
    const logs = await this.prisma.loginLog.findMany({
      where: {
        username,
        status: 'ACCEPT',
      },
      orderBy: {
        createdAt: 'desc',
      },
      take: 2,
    });
    if (logs.length >= 2) {
      return logs[1].createdAt;
    }
    return null;
  }

  private async checkAndRecordBreakGlassLogin(username: string, ipAddress: string) {
    try {
      const isBreakGlass = await this.settingsService.getBoolean('ciam_break_glass_active', false);
      if (isBreakGlass) {
        const gatewayUrl = await this.settingsService.get('ciam_ad_gateway_url', 'http://192.168.12.11:3100');
        await this.transactionLogsService.recordLog({
          category: 'security_break_glass',
          action: 'fallback_ad_login',
          status: 'success',
          ipAddress,
          message: `เข้าสู่ระบบผ่าน AD Gateway สำรองในช่วง Break-Glass: '${username}'`,
          details: { username, gateway: gatewayUrl, ip: ipAddress },
          triggeredBy: `user:${username}`,
        });
      }
    } catch (err) {
      console.error('Failed to log break-glass audit:', err);
    }
  }
}

