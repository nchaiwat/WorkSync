export type EventSeverity = 'INFO' | 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';

export interface ResolvedEventMeta {
  eventId: number;
  severity: EventSeverity;
  actionType: string;
  categoryGroup: string;
}

const SECRET_KEY_PATTERN =
  /password|passwd|token|secret|api_?key|authorization|cookie|pin_?code|private_?key|m2m_?key/i;

const INLINE_SECRET_PATTERN = /sec_[A-Za-z0-9_]{6,}/g;
const INLINE_BEARER_PATTERN = /Bearer\s+[A-Za-z0-9._\-]+/gi;

export const EVENT_TAXONOMY_LABELS: Record<number, { label: string; category: string }> = {
  4624: { label: 'เข้าสู่ระบบสำเร็จ (Local / AD / PIN)', category: 'AUTH' },
  4625: { label: 'เข้าสู่ระบบล้มเหลว / ถูกปฏิเสธ', category: 'AUTH' },
  4634: { label: 'ออกจากระบบ (Manual Logout)', category: 'AUTH' },
  4647: { label: 'ตัดเซสชันอัตโนมัติ (Idle Timeout)', category: 'AUTH' },
  4648: { label: 'ยืนยันตัวตนข้ามระบบ (OIDC / SSO)', category: 'AUTH' },
  4719: { label: 'แก้ไขการตั้งค่าระบบ / นโยบาย', category: 'POLICY' },
  4720: { label: 'สร้างบัญชีผู้ใช้ / Provisioning', category: 'IDENTITY' },
  4722: { label: 'เปิดใช้งานบัญชีผู้ใช้', category: 'IDENTITY' },
  4723: { label: 'ผู้ใช้เปลี่ยนรหัสผ่านเอง', category: 'IDENTITY' },
  4724: { label: 'ผู้ดูแลระบบรีเซ็ตรหัสผ่าน', category: 'IDENTITY' },
  4725: { label: 'ปิดใช้งาน / ระงับสิทธิ์บัญชี', category: 'IDENTITY' },
  4726: { label: 'ลบบัญชีผู้ใช้', category: 'IDENTITY' },
  4728: { label: 'เปลี่ยนแปลงบทบาท / สิทธิ์ผู้ดูแล', category: 'IDENTITY' },
  4738: { label: 'แก้ไขโปรไฟล์ผู้ใช้', category: 'IDENTITY' },
  4740: { label: 'บัญชีถูกล็อก / บล็อกบอท & Rate Limit', category: 'AUTH' },
  5105: { label: 'เปิดดูเอกสาร System Blueprint', category: 'POLICY' },
  5501: { label: 'ส่ง Daily Email Digest', category: 'SYSTEM_ALERT' },
  5502: { label: 'ส่งแจ้งเตือน / ประกาศ Telegram', category: 'SYSTEM_ALERT' },
  5601: { label: 'Break-Glass ฉุกเฉินบนระบบลูก', category: 'SPOKE_APP' },
  5602: { label: 'ส่งออกข้อมูล / รายงานสำคัญ', category: 'SPOKE_APP' },
  5603: { label: 'เหตุการณ์ทั่วไปในระบบลูก', category: 'SPOKE_APP' },
};

/**
 * Map WorkSync category & action to Windows-Aligned Numeric Event ID & Severity (CIAM v2.20.0 §17.2).
 */
export function resolveEventMetadata(
  category: string,
  action: string,
  status?: string,
  overrideEventId?: number,
  overrideSeverity?: EventSeverity,
): ResolvedEventMeta {
  const cat = String(category || '').trim().toLowerCase();
  const act = String(action || '').trim();
  const actLower = act.toLowerCase();
  const statusLower = String(status || '').trim().toLowerCase();

  let eventId = 5603;
  let severity: EventSeverity = statusLower === 'failed' ? 'MEDIUM' : statusLower === 'warning' ? 'LOW' : 'INFO';
  let actionType = `SPOKE_${act.toUpperCase().replace(/[^A-Z0-9_]/g, '_') || 'EVENT'}`;
  let categoryGroup = 'SPOKE_APP';

  if (actLower === 'login_success' && cat === 'ciam_sso') {
    eventId = 4648;
    severity = 'INFO';
    actionType = 'SPOKE_SSO_LOGIN_SUCCESS';
    categoryGroup = 'AUTH';
  } else if (
    (actLower === 'login_success' && (cat === 'auth_local' || cat === 'security_pin')) ||
    act === 'PIN_LOGIN_SUCCESS'
  ) {
    eventId = 4624;
    severity = 'INFO';
    actionType = 'SPOKE_LOGIN_SUCCESS';
    categoryGroup = 'AUTH';
  } else if (
    actLower === 'login_failed' ||
    act === 'PIN_LOGIN_FAILED' ||
    act === 'PIN_ADMIN_FORBIDDEN'
  ) {
    eventId = 4625;
    severity = 'MEDIUM';
    actionType = 'SPOKE_LOGIN_FAILED';
    categoryGroup = 'AUTH';
  } else if (actLower === 'user_logout') {
    eventId = 4634;
    severity = 'INFO';
    actionType = 'SPOKE_LOGOUT';
    categoryGroup = 'AUTH';
  } else if (actLower === 'session_idle_timeout') {
    eventId = 4647;
    severity = 'LOW';
    actionType = 'SPOKE_IDLE_TIMEOUT';
    categoryGroup = 'AUTH';
  } else if (
    actLower === 'update_ciam_settings' ||
    actLower === 'update_smtp_settings' ||
    actLower === 'update_ai_settings'
  ) {
    eventId = 4719;
    severity = 'MEDIUM';
    actionType = 'SPOKE_SETTING_UPDATED';
    categoryGroup = 'POLICY';
  } else if (
    actLower === 'auto_provision_user' ||
    actLower === 'remote_provision_user' ||
    actLower === 'user_created'
  ) {
    eventId = 4720;
    severity = 'LOW';
    actionType = 'SPOKE_USER_CREATED';
    categoryGroup = 'IDENTITY';
  } else if (actLower === 'account_reactivated' || actLower === 'user_enabled') {
    eventId = 4722;
    severity = 'LOW';
    actionType = 'SPOKE_USER_ENABLED';
    categoryGroup = 'IDENTITY';
  } else if (actLower === 'change_local_password') {
    eventId = 4723;
    severity = 'LOW';
    actionType = 'SPOKE_PASSWORD_CHANGED';
    categoryGroup = 'IDENTITY';
  } else if (actLower === 'change_password_failed') {
    eventId = 4723;
    severity = 'MEDIUM';
    actionType = 'SPOKE_PASSWORD_CHANGE_FAILED';
    categoryGroup = 'IDENTITY';
  } else if (actLower === 'admin_reset_password') {
    eventId = 4724;
    severity = 'MEDIUM';
    actionType = 'SPOKE_ADMIN_PASSWORD_RESET';
    categoryGroup = 'IDENTITY';
  } else if (actLower === 'account_deactivated' || actLower === 'user_disabled') {
    eventId = 4725;
    severity = 'HIGH';
    actionType = 'SPOKE_USER_DISABLED';
    categoryGroup = 'IDENTITY';
  } else if (actLower === 'user_deleted') {
    eventId = 4726;
    severity = 'HIGH';
    actionType = 'SPOKE_USER_DELETED';
    categoryGroup = 'IDENTITY';
  } else if (actLower === 'user_role_changed') {
    eventId = 4728;
    severity = 'HIGH';
    actionType = 'SPOKE_ROLE_CHANGED';
    categoryGroup = 'IDENTITY';
  } else if (actLower === 'user_profile_updated') {
    eventId = 4738;
    severity = 'LOW';
    actionType = 'SPOKE_PROFILE_UPDATED';
    categoryGroup = 'IDENTITY';
  } else if (
    act === 'PIN_LOCKED' ||
    act === 'IP_RATE_LIMITED' ||
    act === 'BOT_HONEYPOT_DETECTED' ||
    act === 'BOT_TIMING_VIOLATION' ||
    actLower === 'protected_account_blocked' ||
    act.toUpperCase().endsWith('_RATE_LIMITED')
  ) {
    eventId = 4740;
    severity = 'HIGH';
    actionType = 'SPOKE_SECURITY_LOCKOUT';
    categoryGroup = 'AUTH';
  } else if (act === 'VIEW_SYSTEM_BLUEPRINT') {
    eventId = 5105;
    severity = 'INFO';
    actionType = 'SPOKE_BLUEPRINT_VIEWED';
    categoryGroup = 'POLICY';
  } else if (actLower === 'daily_digest_sent') {
    eventId = 5501;
    severity = 'INFO';
    actionType = 'SPOKE_DAILY_DIGEST_SENT';
    categoryGroup = 'SYSTEM_ALERT';
  } else if (actLower === 'telegram_announce' || actLower === 'telegram_test') {
    eventId = 5502;
    severity = 'INFO';
    actionType = 'SPOKE_TELEGRAM_ALERT';
    categoryGroup = 'SYSTEM_ALERT';
  } else if (actLower === 'toggle_break_glass' || actLower === 'fallback_ad_login') {
    eventId = 5601;
    severity = 'CRITICAL';
    actionType = 'SPOKE_BREAK_GLASS';
    categoryGroup = 'SPOKE_APP';
  } else if (act === 'EXPORT_SYSTEM_BLUEPRINT' || act === 'EXPORT_AUDIT_LOGS') {
    eventId = 5602;
    severity = 'LOW';
    actionType = 'SPOKE_DATA_EXPORT';
    categoryGroup = 'SPOKE_APP';
  }

  return {
    eventId: overrideEventId ?? eventId,
    severity: overrideSeverity ?? severity,
    actionType,
    categoryGroup,
  };
}

/**
 * Recursively redact sensitive keys and inline secrets before persisting or shipping logs.
 */
export function redactSecretsForLog(value: any, depth = 0): any {
  if (depth > 6 || value === null || value === undefined) return value;

  if (typeof value === 'string') {
    return value
      .replace(INLINE_SECRET_PATTERN, '***REDACTED***')
      .replace(INLINE_BEARER_PATTERN, 'Bearer ***REDACTED***');
  }

  if (Array.isArray(value)) {
    return value.map((item) => redactSecretsForLog(item, depth + 1));
  }

  if (typeof value === 'object') {
    if (value instanceof Date) return value.toISOString();
    const out: Record<string, any> = {};
    for (const [k, v] of Object.entries(value)) {
      if (SECRET_KEY_PATTERN.test(k)) {
        out[k] = '***REDACTED***';
      } else {
        out[k] = redactSecretsForLog(v, depth + 1);
      }
    }
    return out;
  }

  return value;
}

export function toCefSeverity(severity: string): number {
  switch (String(severity || 'INFO').toUpperCase()) {
    case 'CRITICAL':
      return 10;
    case 'HIGH':
      return 8;
    case 'MEDIUM':
      return 6;
    case 'LOW':
      return 4;
    case 'INFO':
    default:
      return 2;
  }
}
