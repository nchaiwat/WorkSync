import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { TransactionLogsService } from '../transaction-logs/transaction-logs.service';
import { CiamLogShipperService } from '../transaction-logs/ciam-log-shipper.service';
import { safeFetch, validateOutboundUrl } from '../common/safe-fetch.util';

export interface CiamConfigResponse {
  ciam_base_url: string;
  ciam_client_id: string;
  ciam_client_secret_masked: string;
  ciam_m2m_key_masked?: string;
  ciam_app_code: string;
  ciam_log_shipping_enabled: boolean;
  ciam_sso_enabled: boolean;
  ciam_break_glass_active: boolean;
  ciam_ad_gateway_url: string;
  ciam_auto_provision_group: string;
  ciam_session_ttl_minutes: number;
  ciam_idle_timeout_minutes: number;
  ciam_idle_warning_seconds: number;
  updated_at?: Date | null;
}

export class UpdateCiamDto {
  ciam_base_url?: string;
  ciam_client_id?: string;
  ciam_client_secret?: string;
  ciam_m2m_key?: string;
  ciam_app_code?: string;
  ciam_log_shipping_enabled?: boolean;
  ciam_sso_enabled?: boolean;
  ciam_break_glass_active?: boolean;
  ciam_ad_gateway_url?: string;
  ciam_auto_provision_group?: string;
  ciam_session_ttl_minutes?: number;
  ciam_idle_timeout_minutes?: number;
  ciam_idle_warning_seconds?: number;
}

export interface SmtpConfigResponse {
  smtp_host: string;
  smtp_port: number;
  smtp_sender_email: string;
  smtp_password_masked: string;
  updated_at?: Date | null;
}

export class UpdateSmtpDto {
  smtp_host?: string;
  smtp_port?: number;
  smtp_sender_email?: string;
  smtp_password?: string;
}


@Injectable()
export class SettingsService implements OnModuleInit {
  private readonly logger = new Logger(SettingsService.name);
  private cache = new Map<string, { value: string | null; dataType: string; updatedAt: Date }>();
  private isLoaded = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly transactionLogsService: TransactionLogsService,
    private readonly ciamLogShipper: CiamLogShipperService,
  ) {}

  async onModuleInit() {
    await this.refreshCache();
  }

  async refreshCache(): Promise<void> {
    try {
      const rows = await this.prisma.systemSetting.findMany();
      this.cache.clear();
      for (const row of rows) {
        this.cache.set(row.key, {
          value: row.value,
          dataType: row.dataType,
          updatedAt: row.updatedAt,
        });
      }
      this.isLoaded = true;
      this.ciamLogShipper.invalidateConfigCache();
      this.logger.log(`Dynamic System Settings cache refreshed: ${rows.length} keys loaded.`);
    } catch (err: any) {
      this.logger.warn(`Could not preload system settings (DB might not be ready yet): ${err.message}`);
    }
  }

  private async ensureCache(): Promise<void> {
    if (!this.isLoaded || this.cache.size === 0) {
      await this.refreshCache();
    }
  }

  async get(key: string, defaultValue = ''): Promise<string> {
    await this.ensureCache();
    return this.cache.get(key)?.value ?? defaultValue;
  }

  async getBoolean(key: string, defaultValue = false): Promise<boolean> {
    await this.ensureCache();
    const item = this.cache.get(key);
    if (!item || item.value === null) return defaultValue;
    return item.value.toLowerCase() === 'true' || item.value === '1';
  }

  async getNumber(key: string, defaultValue = 0): Promise<number> {
    await this.ensureCache();
    const item = this.cache.get(key);
    if (!item || item.value === null) return defaultValue;
    const n = Number(item.value);
    return isNaN(n) ? defaultValue : n;
  }

  async set(
    key: string,
    value: string,
    category = 'general',
    dataType = 'string',
    description = '',
  ): Promise<void> {
    const row = await this.prisma.systemSetting.upsert({
      where: { key },
      create: { key, value, category, dataType, description },
      update: { value, category, dataType },
    });
    this.cache.set(key, {
      value: row.value,
      dataType: row.dataType,
      updatedAt: row.updatedAt,
    });
  }

  maskSecret(secret: string | null | undefined): string {
    if (!secret) return '';
    if (secret.length <= 8) return '****';
    const last4 = secret.slice(-4);
    const prefix = secret.slice(0, 4);
    return `${prefix}****${last4}`;
  }

  async getCiamConfig(): Promise<CiamConfigResponse> {
    await this.ensureCache();

    const baseUrl = await this.get('ciam_base_url', 'https://ciam.windowasia.com');
    const clientId = await this.get('ciam_client_id', 'worksync-spoke-client');
    const secret = await this.get('ciam_client_secret', '');
    const m2mKey = await this.get('ciam_m2m_key', 'sec_worksync_m2m_key_2026');
    const appCode = await this.get('ciam_app_code', 'worksync');
    const logShippingEnabled = await this.getBoolean('ciam_log_shipping_enabled', true);
    const ssoEnabled = await this.getBoolean('ciam_sso_enabled', true);
    const breakGlass = await this.getBoolean('ciam_break_glass_active', false);
    const adGateway = await this.get('ciam_ad_gateway_url', 'http://192.168.12.11:3100');
    const autoGroup = await this.get('ciam_auto_provision_group', 'User');
    const sessionTtl = await this.getNumber('ciam_session_ttl_minutes', 480);
    const idleTimeout = await this.getNumber('ciam_idle_timeout_minutes', 30);
    const idleWarning = await this.getNumber('ciam_idle_warning_seconds', 60);

    const secretEntry = this.cache.get('ciam_client_secret');
    const updatedAt = secretEntry?.updatedAt || new Date();

    return {
      ciam_base_url: baseUrl,
      ciam_client_id: clientId,
      ciam_client_secret_masked: this.maskSecret(secret),
      ciam_m2m_key_masked: this.maskSecret(m2mKey),
      ciam_app_code: appCode,
      ciam_log_shipping_enabled: logShippingEnabled,
      ciam_sso_enabled: ssoEnabled,
      ciam_break_glass_active: breakGlass,
      ciam_ad_gateway_url: adGateway,
      ciam_auto_provision_group: autoGroup,
      ciam_session_ttl_minutes: sessionTtl,
      ciam_idle_timeout_minutes: idleTimeout,
      ciam_idle_warning_seconds: idleWarning,
      updated_at: updatedAt,
    };
  }

  async getM2mKey(): Promise<string> {
    return await this.get('ciam_m2m_key', 'sec_worksync_m2m_key_2026');
  }

  async getRawSmtpPassword(): Promise<string> {
    return await this.get('smtp_password', '');
  }

  async getSmtpConfig(): Promise<SmtpConfigResponse> {
    await this.ensureCache();
    const host = await this.get('smtp_host', 'smtp.gmail.com');
    const port = await this.getNumber('smtp_port', 587);
    const sender = await this.get('smtp_sender_email', 'itwindowasia@gmail.com');
    const pass = await this.getRawSmtpPassword();
    const entry = this.cache.get('smtp_host') || this.cache.get('smtp_sender_email');
    return {
      smtp_host: host,
      smtp_port: port,
      smtp_sender_email: sender,
      smtp_password_masked: pass ? this.maskSecret(pass) : '',
      updated_at: entry?.updatedAt || new Date(),
    };
  }

  async updateSmtpConfig(dto: UpdateSmtpDto, adminUsername = 'system', ip = 'unknown'): Promise<any> {
    const upserts: any[] = [];
    const changedFields: string[] = [];

    if (dto.smtp_host !== undefined) {
      upserts.push(
        this.prisma.systemSetting.upsert({
          where: { key: 'smtp_host' },
          create: { key: 'smtp_host', value: String(dto.smtp_host), category: 'email', dataType: 'string', description: 'SMTP Host Server' },
          update: { value: String(dto.smtp_host) },
        }),
      );
      changedFields.push('smtp_host');
    }

    if (dto.smtp_port !== undefined) {
      upserts.push(
        this.prisma.systemSetting.upsert({
          where: { key: 'smtp_port' },
          create: { key: 'smtp_port', value: String(dto.smtp_port), category: 'email', dataType: 'number', description: 'SMTP Port' },
          update: { value: String(dto.smtp_port) },
        }),
      );
      changedFields.push('smtp_port');
    }

    if (dto.smtp_sender_email !== undefined) {
      upserts.push(
        this.prisma.systemSetting.upsert({
          where: { key: 'smtp_sender_email' },
          create: { key: 'smtp_sender_email', value: String(dto.smtp_sender_email), category: 'email', dataType: 'string', description: 'SMTP Sender Email' },
          update: { value: String(dto.smtp_sender_email) },
        }),
      );
      changedFields.push('smtp_sender_email');
    }

    if (dto.smtp_password !== undefined && dto.smtp_password !== '' && !dto.smtp_password.includes('****')) {
      upserts.push(
        this.prisma.systemSetting.upsert({
          where: { key: 'smtp_password' },
          create: { key: 'smtp_password', value: String(dto.smtp_password), category: 'email', dataType: 'string', description: 'SMTP Password / App Password' },
          update: { value: String(dto.smtp_password) },
        }),
      );
      changedFields.push('smtp_password');
    }

    if (upserts.length > 0) {
      await this.prisma.$transaction(upserts);
      await this.refreshCache();
      await this.transactionLogsService.recordLog({
        category: 'system_setting',
        action: 'update_smtp_settings',
        status: 'success',
        ipAddress: ip,
        message: 'แก้ไขการตั้งค่าระบบส่งอีเมล SMTP Config',
        details: { changed_fields: changedFields, ip },
        triggeredBy: `user:${adminUsername}`,
      });
    }

    return {
      status: 'success',
      message: 'บันทึกการตั้งค่า SMTP เรียบร้อยแล้ว',
      changed_fields: changedFields,
    };
  }

  async updateCiamConfig(dto: UpdateCiamDto, adminUsername: string, ip: string) {
    if (dto.ciam_base_url !== undefined && String(dto.ciam_base_url).trim() !== '') {
      validateOutboundUrl(String(dto.ciam_base_url).trim());
    }
    if (dto.ciam_ad_gateway_url !== undefined && String(dto.ciam_ad_gateway_url).trim() !== '') {
      validateOutboundUrl(String(dto.ciam_ad_gateway_url).trim(), { allowHttpPrivate: true });
    }

    const changedFields: string[] = [];

    const fieldMap: Record<string, { val: any; dataType: string; desc: string }> = {
      ciam_base_url: { val: dto.ciam_base_url, dataType: 'string', desc: 'URL หลักของ Central IAM Engine' },
      ciam_client_id: { val: dto.ciam_client_id, dataType: 'string', desc: 'Client ID ที่ลงทะเบียนไว้ใน Central IAM Portal' },
      ciam_sso_enabled: {
        val: dto.ciam_sso_enabled !== undefined
          ? String(dto.ciam_sso_enabled === true || String(dto.ciam_sso_enabled).toLowerCase() === 'true')
          : undefined,
        dataType: 'boolean',
        desc: 'สวิตช์หลักเปิด/ปิดการเข้าใช้งานด้วย Central IAM SSO',
      },
      ciam_break_glass_active: {
        val: dto.ciam_break_glass_active !== undefined
          ? String(dto.ciam_break_glass_active === true || String(dto.ciam_break_glass_active).toLowerCase() === 'true')
          : undefined,
        dataType: 'boolean',
        desc: 'โหมดปลดระบบฉุกเฉิน',
      },
      ciam_ad_gateway_url: { val: dto.ciam_ad_gateway_url, dataType: 'string', desc: 'URL เซิร์ฟเวอร์ AD Gateway ภายในองค์กร' },
      ciam_auto_provision_group: { val: dto.ciam_auto_provision_group, dataType: 'string', desc: 'ชื่อกลุ่มสิทธิ์เริ่มต้น' },
      ciam_session_ttl_minutes: { val: dto.ciam_session_ttl_minutes !== undefined ? String(dto.ciam_session_ttl_minutes) : undefined, dataType: 'integer', desc: 'อายุ Access Token ของระบบลูก' },
      ciam_idle_timeout_minutes: {
        val: dto.ciam_idle_timeout_minutes !== undefined
          ? String(Math.min(1440, Math.max(1, Math.round(Number(dto.ciam_idle_timeout_minutes) || 30))))
          : undefined,
        dataType: 'integer',
        desc: 'ระยะเวลาที่อนุญาตให้ผู้ใช้ไม่มีการใช้งาน (Idle Timeout หน่วย: นาที)',
      },
      ciam_idle_warning_seconds: {
        val: dto.ciam_idle_warning_seconds !== undefined
          ? String(Math.min(300, Math.max(10, Math.round(Number(dto.ciam_idle_warning_seconds) || 60))))
          : undefined,
        dataType: 'integer',
        desc: 'ระยะเวลานับถอยหลังแจ้งเตือนก่อนตัดเซสชันอัตโนมัติ (หน่วย: วินาที)',
      },
      ciam_app_code: {
        val: dto.ciam_app_code !== undefined
          ? String(dto.ciam_app_code).trim().toLowerCase().replace(/[^a-z0-9_-]/g, '') || 'worksync'
          : undefined,
        dataType: 'string',
        desc: 'รหัสระบบลูกสำหรับส่ง Audit Log ไปยัง Central IAM (X-Spoke-App-Code)',
      },
      ciam_log_shipping_enabled: {
        val: dto.ciam_log_shipping_enabled !== undefined
          ? String(dto.ciam_log_shipping_enabled === true || String(dto.ciam_log_shipping_enabled).toLowerCase() === 'true')
          : undefined,
        dataType: 'boolean',
        desc: 'สวิตช์เปิด/ปิดการส่ง Security Audit Logs ไปยัง Central IAM (Non-blocking)',
      },
    };


    // Special secret handling: skip if empty or masked like sec_****
    if (dto.ciam_client_secret && !dto.ciam_client_secret.includes('****')) {
      fieldMap['ciam_client_secret'] = {
        val: dto.ciam_client_secret,
        dataType: 'encrypted',
        desc: 'รหัสลับเฉพาะของระบบลูก',
      };
    }

    if (dto.ciam_m2m_key && !dto.ciam_m2m_key.includes('****')) {
      fieldMap['ciam_m2m_key'] = {
        val: dto.ciam_m2m_key,
        dataType: 'encrypted',
        desc: 'รหัสผ่าน Management API Key สำหรับ Central IAM M2M Communication',
      };
    }

    try {
      for (const [key, meta] of Object.entries(fieldMap)) {
        if (meta.val !== undefined && meta.val !== null) {
          const currentVal = await this.get(key, '');
          if (currentVal !== String(meta.val)) {
            await this.prisma.systemSetting.upsert({
              where: { key },
              update: { value: String(meta.val), dataType: meta.dataType },
              create: {
                key,
                value: String(meta.val),
                dataType: meta.dataType,
                category: 'central_iam',
                description: meta.desc,
              },
            });
            changedFields.push(key);
          }
        }
      }
    } catch (dbErr: any) {
      this.logger.error(`Failed to upsert systemSetting in database: ${dbErr.message}`, dbErr.stack);
      if (dbErr.message?.includes('does not exist') || dbErr.code === 'P2021') {
        throw new Error('ตารางฐานข้อมูล `system_settings` ยังไม่ถูกสร้าง กรุณารันคำสั่ง prisma db push บน VPS');
      }
      throw new Error(`เกิดข้อผิดพลาดในการบันทึกฐานข้อมูล: ${dbErr.message}`);
    }

    // Refresh memory cache immediately
    await this.refreshCache();

    // Record Audit Log CFG-01
    await this.transactionLogsService.recordLog({
      category: 'system_setting',
      action: 'update_ciam_settings',
      status: 'success',
      ipAddress: ip,
      message: 'แก้ไขการตั้งค่าระบบ Central IAM SSO',
      details: { changed_fields: changedFields, ip },
      triggeredBy: `user:${adminUsername}`,
    });

    return {
      status: 'success',
      message: 'บันทึกการตั้งค่า Central IAM SSO เรียบร้อยแล้ว',
      changed_fields: changedFields,
    };
  }

  async testCiamConnection(): Promise<any> {
    const baseUrl = (await this.get('ciam_base_url', 'https://ciam.windowasia.com')).replace(/\/+$/, '');
    const startTime = Date.now();

    try {
      const wellKnownUrl = `${baseUrl}/.well-known/openid-configuration`;
      const res = await safeFetch(
        wellKnownUrl,
        {
          method: 'GET',
          headers: { Accept: 'application/json' },
        },
        { timeoutMs: 3000 },
      );

      const latencyMs = Date.now() - startTime;

      if (!res.ok) {
        return {
          status: 'error',
          latency_ms: latencyMs,
          message: `เซิร์ฟเวอร์ตอบกลับด้วยรหัส HTTP ${res.status}`,
          ciam_issuer: baseUrl,
        };
      }

      const oidcConfig = await res.json();
      const jwksUri = oidcConfig.jwks_uri || `${baseUrl}/.well-known/jwks.json`;

      let keysFound = 0;
      let keyId = 'unknown';

      try {
        validateOutboundUrl(jwksUri);
        const jwksRes = await safeFetch(
          jwksUri,
          {
            headers: { Accept: 'application/json' },
          },
          { timeoutMs: 3000 },
        );
        if (jwksRes.ok) {
          const jwks = await jwksRes.json();
          if (Array.isArray(jwks.keys)) {
            keysFound = jwks.keys.length;
            keyId = jwks.keys[0]?.kid || 'first-key';
          }
        }
      } catch (e) {
        // partial success if openid config was read
      }

      return {
        status: 'connected',
        latency_ms: latencyMs,
        ciam_issuer: oidcConfig.issuer || baseUrl,
        jwks_uri: jwksUri,
        keys_found: keysFound,
        key_id: keyId,
        message: 'สามารถเชื่อมต่อไปยัง Window Asia Central IAM ได้อย่างสมบูรณ์',
      };
    } catch (err: any) {
      const latencyMs = Date.now() - startTime;
      return {
        status: 'error',
        latency_ms: latencyMs,
        message: `ไม่สามารถเชื่อมต่อได้: ${err.message || 'Timeout / Connection Refused'}`,
        ciam_issuer: baseUrl,
      };
    }
  }
}
