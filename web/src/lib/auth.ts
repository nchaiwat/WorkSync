const getApiBase = () => {
  if (typeof window === 'undefined') {
    return process.env.NEXT_PUBLIC_API_URL || 'http://worksync-api:4000';
  }
  return '';
};
const API_BASE = getApiBase();

// ─── Auth Functions ─────────────────────────────────────────────────

export function getOrCreateDeviceToken(): string {
  if (typeof window === 'undefined') return '';
  let token = localStorage.getItem('worksync_device_token');
  if (!token) {
    token = Math.random().toString(36).substring(2) + Date.now().toString(36);
    localStorage.setItem('worksync_device_token', token);
  }
  return token;
}

export async function getLoginChallenge(): Promise<{
  challenge_token: string;
  server_ts_ms: number;
  min_elapsed_ms: number;
} | null> {
  try {
    const res = await fetch(`${API_BASE}/api/v1/auth/login-challenge`, {
      cache: 'no-store',
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

export async function login(
  identifier: string,
  password: string,
  authType: 'ad' | 'local' = 'local',
  botDefense?: {
    corporate_fax?: string;
    security_honey?: string;
    login_challenge?: string;
    client_elapsed_ms?: number;
  },
) {
  const device_token = getOrCreateDeviceToken();
  
  // NestJS backend accepts username or email in the email field.
  const payload: any = {
    email: identifier,
    password,
    device_token,
    auth_type: authType,
  };

  if (botDefense) {
    if (botDefense.corporate_fax) payload.corporate_fax = botDefense.corporate_fax;
    if (botDefense.security_honey) payload.security_honey = botDefense.security_honey;
    if (botDefense.login_challenge) payload.login_challenge = botDefense.login_challenge;
    if (botDefense.client_elapsed_ms !== undefined) {
      payload.client_elapsed_ms = botDefense.client_elapsed_ms;
    }
  }

  const res = await fetch(`${API_BASE}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });

  if (!res.ok) {
    let errorMsg = 'เข้าสู่ระบบไม่สำเร็จ';
    try {
      const contentType = res.headers.get('content-type');
      if (contentType && contentType.includes('application/json')) {
        const error = await res.json();
        errorMsg = error.detail || error.message || error.errors?.[0]?.message || errorMsg;
      } else {
        const text = await res.text();
        if (text) errorMsg = text;
      }
    } catch {
      // Fallback
    }
    const err = new Error(errorMsg) as Error & { challengeExpired?: boolean };
    err.challengeExpired = res.headers.get('x-challenge-expired') === '1';
    throw err;
  }

  const data = await res.json();
  
  // Save last logged in username for PIN lookup
  if (typeof window !== 'undefined' && data.data) {
    // Keep username clean from display formatting
    const rawUsername = identifier; 
    localStorage.setItem('worksync_last_username', rawUsername);
  }
  
  return data.data;
}

export async function changeLocalPassword(oldPassword: string, newPassword: string, token?: string) {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  const authToken = token || getAuthToken();
  if (authToken) headers['Authorization'] = `Bearer ${authToken}`;

  const res = await fetch(`${API_BASE}/auth/local/change-password`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ old_password: oldPassword, new_password: newPassword }),
  });

  if (!res.ok) {
    let errorMsg = 'เปลี่ยนรหัสผ่านไม่สำเร็จ';
    try {
      const error = await res.json();
      errorMsg = error.message || error.detail || errorMsg;
    } catch {}
    throw new Error(errorMsg);
  }

  return await res.json();
}

export async function loginPin(username: string, pin: string, deviceToken: string) {
  const res = await fetch(`${API_BASE}/auth/login-pin`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, pin_code: pin, device_token: deviceToken }),
  });

  if (!res.ok) {
    let errorMsg = 'เข้าสู่ระบบด้วย PIN ไม่สำเร็จ';
    try {
      const contentType = res.headers.get('content-type');
      if (contentType && contentType.includes('application/json')) {
        const error = await res.json();
        errorMsg = error.message || error.errors?.[0]?.message || errorMsg;
      } else {
        const text = await res.text();
        if (text) errorMsg = text;
      }
    } catch {
      // Fallback
    }
    throw new Error(errorMsg);
  }

  const data = await res.json();
  return data.data;
}

export async function refreshToken(refreshToken: string) {
  const res = await fetch(`${API_BASE}/auth/refresh`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ refresh_token: refreshToken }),
  });

  if (!res.ok) throw new Error('Refresh token invalid');
  const data = await res.json();
  return data.data;
}

export async function getMe(token: string) {
  const res = await fetch(`${API_BASE}/users/me?fields=id,username,first_name,role,department,nickname`, {
    headers: { Authorization: `Bearer ${token}` },
  });

  if (res.status === 401 && typeof window !== 'undefined') {
    const isLoginPage = window.location.pathname === '/login';
    const isAuthCallback = window.location.pathname === '/auth/callback';
    const isAuthStart = window.location.pathname === '/auth/start';
    if (!isLoginPage && !isAuthCallback && !isAuthStart) {
      if (res.headers.get('x-session-expired') === 'idle_timeout') {
        logoutIdleTimeout(window.location.pathname);
      } else {
        logout();
      }
    }
  }

  if (!res.ok) throw new Error('Invalid token');
  const data = await res.json();
  return data.data;
}

export async function pingSession(token: string) {
  const res = await fetch(`${API_BASE}/auth/session/ping`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
  });
  if (!res.ok) {
    throw new Error('Session ping failed');
  }
  return await res.json();
}

function clearAuthClientStorage() {
  document.cookie = 'directus_token=; path=/; max-age=0';
  document.cookie = 'worksync_token=; path=/; max-age=0';
  document.cookie = 'directus_refresh=; path=/; max-age=0';
  document.cookie = 'directus_username=; path=/; max-age=0';
  document.cookie = 'directus_first_name=; path=/; max-age=0';
  if (typeof window !== 'undefined') {
    localStorage.removeItem('app_auth_provider');
    localStorage.removeItem('app_launch_origin');
    localStorage.removeItem('app_ciam_portal_url');
    localStorage.removeItem('app_ciam_sso_active');
    localStorage.removeItem('worksync_last_activity_ts');
    sessionStorage.removeItem('app_pending_launch_origin');
    sessionStorage.removeItem('sso_code_verifier');
    sessionStorage.removeItem('sso_state');
  }
}

export function notifyLogout(reason: 'manual' | 'idle_timeout' = 'manual', username?: string) {
  if (typeof window === 'undefined') return;
  const token = getAuthToken();
  const resolvedUser = username || getAuthUsername() || undefined;
  try {
    fetch(`${API_BASE}/auth/logout`, {
      method: 'POST',
      keepalive: true,
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({ reason, username: resolvedUser }),
    }).catch(() => {});
  } catch {
    /* ignore */
  }
}

function performLogout(reason?: 'idle_timeout', redirectPath?: string) {
  if (typeof window === 'undefined') return;

  const authProvider = localStorage.getItem('app_auth_provider');
  const launchOrigin = localStorage.getItem('app_launch_origin');
  const ciamBaseUrl = (localStorage.getItem('app_ciam_base_url') || '').trim().replace(/\/+$/, '');
  const isSsoSession = authProvider === 'sso' || authProvider === 'ciam_sso';
  const isIdle = reason === 'idle_timeout';

  notifyLogout(isIdle ? 'idle_timeout' : 'manual');
  clearAuthClientStorage();

  const target = redirectPath || window.location.pathname || '/';
  const spokeLoginUrl = isIdle
    ? `${window.location.origin}/login?reason=idle_timeout&redirect_uri=${encodeURIComponent(target)}`
    : `${window.location.origin}/login`;

  // Positive-Check Only (v2.19.0 Section 5.3 / 10.6):
  // - Local / PIN / Unknown sessions ALWAYS stay on Spoke /login (never route through CIAM).
  // - Only active SSO sessions with ciamBaseUrl call CIAM end-session endpoint.
  if (isSsoSession && ciamBaseUrl) {
    if (!isIdle && launchOrigin === 'portal') {
      window.location.href = `${ciamBaseUrl}/api/v1/oauth/logout?return_to_portal=1&post_logout_redirect_uri=${encodeURIComponent(spokeLoginUrl)}`;
      return;
    }
    const reasonQs = isIdle ? '&reason=idle_timeout' : '';
    window.location.href = `${ciamBaseUrl}/api/v1/oauth/logout?full_logout=1${reasonQs}&post_logout_redirect_uri=${encodeURIComponent(spokeLoginUrl)}`;
    return;
  }

  window.location.href = isIdle
    ? `/login?reason=idle_timeout&redirect_uri=${encodeURIComponent(target)}`
    : '/login';
}

export function logoutIdleTimeout(redirectPath?: string) {
  performLogout('idle_timeout', redirectPath);
}

export function logout() {
  performLogout();
}

// ─── Admin Functions ────────────────────────────────────────────────

export const admin = {
  async getUsers(token: string) {
    const allUsers: any[] = [];
    const limit = 100;
    let offset = 0;

    for (let page = 0; page < 50; page++) {
      const res = await fetch(
        `${API_BASE}/users?limit=${limit}&offset=${offset}`,
        { headers: { Authorization: `Bearer ${token}` } }
      );
      if (!res.ok) {
        throw new Error('ไม่สามารถดึงข้อมูลผู้ใช้งานได้');
      }
      const json = await res.json();
      const batch = Array.isArray(json.data) ? json.data : [];
      allUsers.push(...batch);
      const total = Number(json.meta?.total ?? allUsers.length);
      if (batch.length < limit || allUsers.length >= total) {
        break;
      }
      offset += limit;
    }

    return { data: allUsers, meta: { total: allUsers.length } };
  },

  async createUser(
    token: string,
    userData: {
      email: string;
      password: string;
      first_name: string;
      last_name: string;
      username: string;
      role?: string;
      manager?: string;
      colleagues?: string[];
      telegram_id?: string;
      is_ad_auth?: boolean;
    }
  ) {
    const res = await fetch(`${API_BASE}/users`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(userData),
    });
    if (!res.ok) {
      const error = await res.json();
      throw new Error(error.message || 'สร้างผู้ใช้ไม่สำเร็จ');
    }
    const data = await res.json();
    return data;
  },

  async updateUser(token: string, userId: string, updates: any) {
    const res = await fetch(`${API_BASE}/users/${userId}`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(updates),
    });
    if (!res.ok) {
      const error = await res.json();
      throw new Error(error.message || 'แก้ไขข้อมูลไม่สำเร็จ');
    }
    const data = await res.json();
    return data;
  },

  async deleteUser(token: string, userId: string) {
    const res = await fetch(`${API_BASE}/users/${userId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    });
    return res.ok;
  },

  async getLoginLogs(token: string) {
    const allLogs: any[] = [];
    const limit = 100;
    let offset = 0;

    for (let page = 0; page < 5; page++) {
      const res = await fetch(`${API_BASE}/auth/login-logs?limit=${limit}&offset=${offset}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) {
        throw new Error('ไม่สามารถดึงข้อมูลประวัติการเข้าใช้งานได้');
      }
      const json = await res.json();
      const batch = Array.isArray(json.data) ? json.data : [];
      allLogs.push(...batch);
      const total = Number(json.meta?.total ?? allLogs.length);
      if (batch.length < limit || allLogs.length >= total) {
        break;
      }
      offset += limit;
    }

    return { data: allLogs, meta: { total: allLogs.length } };
  },

  async getCiamSettings(token: string) {
    const res = await fetch(`${API_BASE}/settings/ciam-sso`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) {
      throw new Error('ไม่สามารถดึงข้อมูลการตั้งค่า Central IAM ได้');
    }
    return await res.json();
  },

  async updateCiamSettings(token: string, settings: any) {
    const res = await fetch(`${API_BASE}/settings/ciam-sso`, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(settings),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.message || 'บันทึกการตั้งค่า Central IAM ไม่สำเร็จ');
    }
    return await res.json();
  },

  async testCiamConnection(token: string) {
    const res = await fetch(`${API_BASE}/settings/ciam-sso/test-connection`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.message || 'ทดสอบการเชื่อมต่อไม่สำเร็จ');
    }
    return await res.json();
  },

  async getSmtpSettings(token: string) {
    const res = await fetch(`${API_BASE}/settings/smtp`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) {
      throw new Error('ไม่สามารถดึงข้อมูลการตั้งค่า SMTP ได้');
    }
    return await res.json();
  },

  async updateSmtpSettings(token: string, settings: any) {
    const res = await fetch(`${API_BASE}/settings/smtp`, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(settings),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.message || 'บันทึกการตั้งค่า SMTP ไม่สำเร็จ');
    }
    return await res.json();
  },

  async testSmtpConnection(token: string, recipient: string) {
    const res = await fetch(`${API_BASE}/settings/smtp/test`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ recipient }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.message || 'ส่งอีเมลทดสอบไม่สำเร็จ');
    }
    return data;
  },

  async toggleBreakGlass(token: string, breakGlassActive: boolean, reason: string) {
    const res = await fetch(`${API_BASE}/auth/sso/break-glass-toggle`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ break_glass_active: breakGlassActive, reason }),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.message || 'สลับโหมด Break-Glass ไม่สำเร็จ');
    }
    return await res.json();
  },

  async getCiamLogs(token: string, category = 'ciam_sso', limit = 50) {
    const res = await fetch(`${API_BASE}/settings/ciam-sso/logs?category=${encodeURIComponent(category)}&limit=${limit}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) {
      throw new Error('ไม่สามารถดึงข้อมูล Transaction Logs ได้');
    }
    return await res.json();
  },

  // ─── Centralized Audit Logs Explorer & Export (Section 17 / v2.20.0) ────
  async getAuditLogs(
    token: string,
    params: {
      category?: string;
      event_id?: string | number;
      severity?: string;
      status?: string;
      search?: string;
      date_from?: string;
      date_to?: string;
      limit?: number;
      offset?: number;
    } = {},
  ) {
    const qs = new URLSearchParams();
    if (params.category) qs.set('category', params.category);
    if (params.event_id !== undefined && String(params.event_id).trim() !== '') {
      qs.set('event_id', String(params.event_id));
    }
    if (params.severity) qs.set('severity', params.severity);
    if (params.status) qs.set('status', params.status);
    if (params.search) qs.set('search', params.search);
    if (params.date_from) qs.set('date_from', params.date_from);
    if (params.date_to) qs.set('date_to', params.date_to);
    qs.set('limit', String(Math.min(100, Math.max(1, params.limit || 50))));
    qs.set('offset', String(Math.max(0, params.offset || 0)));

    const res = await fetch(`${API_BASE}/api/v1/audit-logs?${qs.toString()}`, {
      headers: { Authorization: `Bearer ${token}` },
      cache: 'no-store',
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.message || 'ไม่สามารถดึงข้อมูล Audit Logs ได้');
    }
    return await res.json();
  },

  async exportAuditLogs(
    token: string,
    format: 'csv' | 'json' | 'cef',
    params: {
      category?: string;
      event_id?: string | number;
      severity?: string;
      status?: string;
      search?: string;
      date_from?: string;
      date_to?: string;
    } = {},
  ): Promise<{ blob: Blob; filename: string }> {
    const qs = new URLSearchParams({ format });
    if (params.category) qs.set('category', params.category);
    if (params.event_id !== undefined && String(params.event_id).trim() !== '') {
      qs.set('event_id', String(params.event_id));
    }
    if (params.severity) qs.set('severity', params.severity);
    if (params.status) qs.set('status', params.status);
    if (params.search) qs.set('search', params.search);
    if (params.date_from) qs.set('date_from', params.date_from);
    if (params.date_to) qs.set('date_to', params.date_to);

    const res = await fetch(`${API_BASE}/api/v1/audit-logs/export?${qs.toString()}`, {
      headers: { Authorization: `Bearer ${token}` },
      cache: 'no-store',
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.message || 'ไม่สามารถส่งออกข้อมูล Audit Logs ได้');
    }
    const disposition = res.headers.get('content-disposition') || '';
    const match = disposition.match(/filename="?([^"]+)"?/i);
    const ext = format === 'json' ? 'json' : format === 'cef' ? 'cef' : 'csv';
    const filename =
      match?.[1] ||
      `WORKSYNC_AUDIT_LOGS_${new Date().toISOString().slice(0, 10).replace(/-/g, '')}.${ext}`;
    const blob = await res.blob();
    return { blob, filename };
  },

  // ─── AI Copilot Admin Methods (Section 11 / v2.8.0 / v2.12.0) ───────────
  async getAiSettings(token: string) {
    const res = await fetch(`${API_BASE}/settings/ai`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) {
      throw new Error('ไม่สามารถดึงข้อมูลการตั้งค่า AI Copilot ได้');
    }
    return await res.json();
  },

  async updateAiSettings(token: string, settings: any) {
    const res = await fetch(`${API_BASE}/settings/ai`, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(settings),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.message || 'บันทึกการตั้งค่า AI Copilot ไม่สำเร็จ');
    }
    return await res.json();
  },

  async testAiConnection(token: string) {
    const res = await fetch(`${API_BASE}/settings/ai/test`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.message || 'ทดสอบเชื่อมต่อ AI API ไม่สำเร็จ');
    }
    return await res.json();
  },

  // ─── System Blueprint Admin API (Section 15 / v2.16.0) ───────────────────
  async getSystemBlueprint(token: string) {
    const res = await fetch(`${API_BASE}/api/v1/system/blueprint`, {
      headers: { Authorization: `Bearer ${token}` },
      cache: 'no-store',
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.message || 'ไม่สามารถดึงเอกสาร System Blueprint ได้');
    }
    return await res.json();
  },

  async exportSystemBlueprint(token: string): Promise<{ blob: Blob; filename: string }> {
    const res = await fetch(`${API_BASE}/api/v1/system/blueprint/export`, {
      headers: { Authorization: `Bearer ${token}` },
      cache: 'no-store',
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.message || 'ไม่สามารถส่งออกเอกสาร System Blueprint ได้');
    }
    const disposition = res.headers.get('content-disposition') || '';
    const match = disposition.match(/filename="?([^"]+)"?/i);
    const filename = match?.[1] || `WORKSYNC_SYSTEM_BLUEPRINT_${new Date().toISOString().slice(0, 10).replace(/-/g, '')}.md`;
    const blob = await res.blob();
    return { blob, filename };
  },
};

// ─── SSO Public Functions ───────────────────────────────────────────

export async function getSsoConfig() {
  try {
    const res = await fetch(`${API_BASE}/auth/sso/config?_t=${Date.now()}`, {
      cache: 'no-store',
      headers: {
        'Cache-Control': 'no-cache, no-store, must-revalidate',
        Pragma: 'no-cache',
      },
    });
    if (!res.ok) {
      return {
        sso_enabled: false,
        break_glass_active: false,
        ciam_base_url: '',
        client_id: '',
        login_button_label: 'เข้าสู่ระบบด้วย Central IAM (SSO)',
        fallback_ad_available: true,
      };
    }
    const data = await res.json();
    return {
      ...data,
      sso_enabled: data.sso_enabled === true || data.sso_enabled === 'true',
      break_glass_active: data.break_glass_active === true || data.break_glass_active === 'true',
    };
  } catch {
    return {
      sso_enabled: false,
      break_glass_active: false,
      ciam_base_url: '',
      client_id: '',
      login_button_label: 'เข้าสู่ระบบด้วย Central IAM (SSO)',
      fallback_ad_available: true,
    };
  }
}


export async function getSsoAuthorizeUrl(
  redirectUri: string,
  options?: { prompt?: string; reason?: string },
) {
  const res = await fetch(`${API_BASE}/auth/sso/authorize-url`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      redirect_uri: redirectUri,
      ...(options?.prompt ? { prompt: options.prompt } : {}),
      ...(options?.reason ? { reason: options.reason } : {}),
    }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.message || 'ไม่สามารถขอ Authorize URL จากระบบได้');
  }
  return await res.json();
}

export async function ssoCallback(code: string, codeVerifier: string, redirectUri: string, state?: string) {
  const res = await fetch(`${API_BASE}/auth/sso/callback`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      code,
      code_verifier: codeVerifier,
      redirect_uri: redirectUri,
      ...(state ? { state } : {}),
    }),
  });
  if (!res.ok) {
    let errorMsg = 'การยืนยันตัวตน SSO ล้มเหลว';
    try {
      const err = await res.json();
      errorMsg = err.message || err.error_description || errorMsg;
    } catch {
      const text = await res.text().catch(() => '');
      if (text) errorMsg = text;
    }
    throw new Error(errorMsg);
  }
  return await res.json();
}


// ─── Cookie Helpers ─────────────────────────────────────────────────

export function getCookie(name: string): string | null {
  const match = document.cookie.match(new RegExp('(^| )' + name + '=([^;]+)'));
  return match ? decodeURIComponent(match[2]) : null;
}

export function getAuthToken(): string | null {
  return getCookie('directus_token');
}

export function getAuthUsername(): string | null {
  return getCookie('directus_username');
}

export function getAuthFirstName(): string | null {
  return getCookie('directus_first_name');
}

export function getRefreshToken(): string | null {
  return getCookie('directus_refresh');
}

export function formatUserDisplayName(user: any): string {
  if (!user) return '-';
  const nick = user.nickname ? `${user.nickname} ` : '';
  const first = user.first_name || user.username || '';
  const dept = user.department || 'IT';
  return `${nick}(${first})/${dept}`;
}
