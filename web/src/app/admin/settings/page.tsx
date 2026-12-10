'use client';

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { getMe, getAuthToken, logout as authLogout, admin } from '@/lib/auth';
import SystemBlueprintViewer from '@/components/SystemBlueprintViewer';

interface CiamSettings {
  ciam_base_url: string;
  ciam_client_id: string;
  ciam_client_secret_masked: string;
  ciam_m2m_key_masked?: string;
  ciam_sso_enabled: boolean;
  ciam_break_glass_active: boolean;
  ciam_ad_gateway_url: string;
  ciam_auto_provision_group: string;
  ciam_session_ttl_minutes: number;
  ciam_idle_timeout_minutes: number;
  ciam_idle_warning_seconds: number;
  updated_at?: string;
}

interface TestConnectionResult {
  status: 'connected' | 'error';
  latency_ms?: number;
  ciam_issuer?: string;
  jwks_uri?: string;
  keys_found?: number;
  key_id?: string;
  message: string;
}

interface TransactionLog {
  id: number;
  category: string;
  action: string;
  status: string;
  ipAddress?: string;
  ip_address?: string;
  message: string;
  details?: string;
  records_count?: number;
  duration_ms?: number;
  triggeredBy?: string;
  triggered_by?: string;
  createdAt?: string;
  created_at?: string;
}

export default function AdminSettingsPage() {
  const router = useRouter();
  const [isAdmin, setIsAdmin] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [isTesting, setIsTesting] = useState(false);

  const [settings, setSettings] = useState<CiamSettings>({
    ciam_base_url: 'https://ciam.windowasia.com',
    ciam_client_id: 'worksync-spoke-client',
    ciam_client_secret_masked: '',
    ciam_m2m_key_masked: '',
    ciam_sso_enabled: true,
    ciam_break_glass_active: false,
    ciam_ad_gateway_url: 'http://192.168.12.11:3100',
    ciam_auto_provision_group: 'User',
    ciam_session_ttl_minutes: 480,
    ciam_idle_timeout_minutes: 30,
    ciam_idle_warning_seconds: 60,
  });

  const [newSecret, setNewSecret] = useState('');
  const [showSecretInput, setShowSecretInput] = useState(false);

  const [newM2mKey, setNewM2mKey] = useState('');
  const [showM2mKeyInput, setShowM2mKeyInput] = useState(false);

  const [testResult, setTestResult] = useState<TestConnectionResult | null>(null);
  const [logs, setLogs] = useState<TransactionLog[]>([]);
  const [logCategory, setLogCategory] = useState<string>('');

  // Break-Glass Modal
  const [showBreakGlassModal, setShowBreakGlassModal] = useState(false);
  const [breakGlassReason, setBreakGlassReason] = useState('');
  const [isTogglingBg, setIsTogglingBg] = useState(false);

  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  // SMTP Configuration State
  const [smtpSettings, setSmtpSettings] = useState({
    smtp_host: 'smtp.gmail.com',
    smtp_port: 587,
    smtp_sender_email: 'itwindowasia@gmail.com',
    smtp_password_masked: '',
  });
  const [smtpPassword, setSmtpPassword] = useState('');
  const [showSmtpPassword, setShowSmtpPassword] = useState(false);
  const [testRecipient, setTestRecipient] = useState('');
  const [isTestingSmtp, setIsTestingSmtp] = useState(false);
  const [isSavingSmtp, setIsSavingSmtp] = useState(false);
  const [smtpSuccess, setSmtpSuccess] = useState('');
  const [smtpError, setSmtpError] = useState('');

  // AI Copilot Configuration State (Section 11 / v2.8.0 / v2.12.0)
  const [aiSettings, setAiSettings] = useState({
    enabled: false,
    provider: 'google',
    model: 'gemini-2.5-flash',
    api_key_masked: '',
    base_url: '',
    system_prompt: 'คุณคือ WorkSync Copilot ผู้ช่วย AI อัจฉริยะประจำระบบติดตามงาน WorkSync ของบริษัท วินโดว์ เอเชีย จำกัด (มหาชน)',
    allow_mcp_tools: true,
  });
  const [aiApiKey, setAiApiKey] = useState('');
  const [showAiApiKey, setShowAiApiKey] = useState(false);
  const [isSavingAi, setIsSavingAi] = useState(false);
  const [isTestingAi, setIsTestingAi] = useState(false);
  const [aiSuccess, setAiSuccess] = useState('');
  const [aiError, setAiError] = useState('');
  const [aiTestResult, setAiTestResult] = useState<{ status: string; latency_ms?: number; message: string } | null>(null);
  const [activeTab, setActiveTab] = useState<'settings' | 'blueprint'>('settings');

  useEffect(() => {
    if (typeof window !== 'undefined') {
      const tabParam = new URLSearchParams(window.location.search).get('tab');
      if (tabParam === 'blueprint') {
        setActiveTab('blueprint');
      }
    }
    checkAdmin();
  }, []);

  const checkAdmin = async () => {
    const token = getAuthToken();
    if (!token) {
      router.push('/login');
      return;
    }

    try {
      const me = await getMe(token);
      const ADMIN_ROLE_ID = 'f9826f7f-a8b9-4fe0-9d61-3047fbc101f0';
      const roleId = typeof me.role === 'object' ? me.role?.id : me.role;
      if (roleId !== ADMIN_ROLE_ID && me.role?.name !== 'Administrator') {
        router.push('/');
        return;
      }
      setIsAdmin(true);
      await loadSettingsAndLogs(token);
    } catch {
      router.push('/login');
    } finally {
      setIsLoading(false);
    }
  };

  const loadSettingsAndLogs = async (token: string) => {
    try {
      const res = await admin.getCiamSettings(token);
      if (res?.settings) {
        setSettings({
          ...res.settings,
          ciam_sso_enabled: res.settings.ciam_sso_enabled === true || res.settings.ciam_sso_enabled === 'true',
          ciam_break_glass_active: res.settings.ciam_break_glass_active === true || res.settings.ciam_break_glass_active === 'true',
          ciam_idle_timeout_minutes: Number(res.settings.ciam_idle_timeout_minutes) || 30,
          ciam_idle_warning_seconds: Number(res.settings.ciam_idle_warning_seconds) || 60,
        });
      }
      const logsRes = await admin.getCiamLogs(token, logCategory, 30);
      if (logsRes?.data) {
        setLogs(logsRes.data);
      }

      // Load SMTP Settings
      try {
        const smtpRes = await admin.getSmtpSettings(token);
        if (smtpRes?.settings) {
          setSmtpSettings({
            smtp_host: smtpRes.settings.smtp_host || 'smtp.gmail.com',
            smtp_port: smtpRes.settings.smtp_port || 587,
            smtp_sender_email: smtpRes.settings.smtp_sender_email || 'itwindowasia@gmail.com',
            smtp_password_masked: smtpRes.settings.smtp_password_masked || '',
          });
        }
      } catch (e) {
        // partial fail ok
      }

      // Load AI Settings
      try {
        const aiRes = await admin.getAiSettings(token);
        if (aiRes?.settings) {
          setAiSettings({
            enabled: Boolean(aiRes.settings.enabled),
            provider: aiRes.settings.provider || 'google',
            model: aiRes.settings.model || 'gemini-2.5-flash',
            api_key_masked: aiRes.settings.api_key_masked || '',
            base_url: aiRes.settings.base_url || '',
            system_prompt: aiRes.settings.system_prompt || '',
            allow_mcp_tools: Boolean(aiRes.settings.allow_mcp_tools),
          });
        }
      } catch (e) {
        // partial fail ok
      }
    } catch (err: any) {
      setError(err.message || 'ไม่สามารถโหลดการตั้งค่าได้');
    }
  };

  const handleSaveSmtp = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const token = getAuthToken();
    if (!token) return;

    setIsSavingSmtp(true);
    setSmtpError('');
    setSmtpSuccess('');

    try {
      const payload: any = {
        smtp_host: smtpSettings.smtp_host,
        smtp_port: Number(smtpSettings.smtp_port),
        smtp_sender_email: smtpSettings.smtp_sender_email,
      };
      if (smtpPassword.trim()) {
        payload.smtp_password = smtpPassword.trim();
      }

      await admin.updateSmtpSettings(token, payload);
      setSmtpSuccess('บันทึกการตั้งค่า SMTP เรียบร้อยแล้ว');
      const updated = await admin.getSmtpSettings(token);
      if (updated?.settings) {
        setSmtpSettings({
          smtp_host: updated.settings.smtp_host || 'smtp.gmail.com',
          smtp_port: updated.settings.smtp_port || 587,
          smtp_sender_email: updated.settings.smtp_sender_email || 'itwindowasia@gmail.com',
          smtp_password_masked: updated.settings.smtp_password_masked || '',
        });
        setSmtpPassword('');
      }
    } catch (err: any) {
      setSmtpError(err.message || 'บันทึกการตั้งค่า SMTP ไม่สำเร็จ');
    } finally {
      setIsSavingSmtp(false);
    }
  };

  const handleTestSmtp = async () => {
    if (!testRecipient.trim()) {
      setSmtpError('กรุณากรอกอีเมลผู้รับทดสอบ');
      return;
    }
    const token = getAuthToken();
    if (!token) return;

    setIsTestingSmtp(true);
    setSmtpError('');
    setSmtpSuccess('');

    try {
      const res = await admin.testSmtpConnection(token, testRecipient.trim());
      if (res?.success) {
        setSmtpSuccess(`ส่งอีเมลทดสอบไปยัง ${testRecipient} สำเร็จ! กรุณาตรวจสอบกล่องจดหมาย`);
      } else {
        setSmtpError(res?.message || 'ส่งอีเมลทดสอบไม่สำเร็จ');
      }
    } catch (err: any) {
      setSmtpError(err.message || 'เกิดข้อผิดพลาดในการส่งอีเมลทดสอบ');
    } finally {
      setIsTestingSmtp(false);
    }
  };

  const handleSaveAi = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const token = getAuthToken();
    if (!token) return;

    setIsSavingAi(true);
    setAiError('');
    setAiSuccess('');

    try {
      const payload: any = {
        enabled: aiSettings.enabled,
        provider: aiSettings.provider,
        model: aiSettings.model,
        base_url: aiSettings.base_url,
        system_prompt: aiSettings.system_prompt,
        allow_mcp_tools: aiSettings.allow_mcp_tools,
      };
      if (aiApiKey.trim()) {
        payload.api_key = aiApiKey.trim();
      }

      await admin.updateAiSettings(token, payload);
      setAiSuccess('บันทึกการตั้งค่า AI Copilot เรียบร้อยแล้ว');
      const updated = await admin.getAiSettings(token);
      if (updated?.settings) {
        setAiSettings({
          enabled: Boolean(updated.settings.enabled),
          provider: updated.settings.provider,
          model: updated.settings.model,
          api_key_masked: updated.settings.api_key_masked || '',
          base_url: updated.settings.base_url || '',
          system_prompt: updated.settings.system_prompt || '',
          allow_mcp_tools: Boolean(updated.settings.allow_mcp_tools),
        });
        setAiApiKey('');
      }
    } catch (err: any) {
      setAiError(err.message || 'บันทึกการตั้งค่า AI Copilot ไม่สำเร็จ');
    } finally {
      setIsSavingAi(false);
    }
  };

  const handleTestAi = async () => {
    const token = getAuthToken();
    if (!token) return;

    setIsTestingAi(true);
    setAiError('');
    setAiSuccess('');
    setAiTestResult(null);

    try {
      const res = await admin.testAiConnection(token);
      setAiTestResult(res);
      if (res.status === 'connected') {
        setAiSuccess(`เชื่อมต่อ AI สำเร็จ! Latency: ${res.latency_ms || 0}ms`);
      } else {
        setAiError(res.message || 'ทดสอบเชื่อมต่อไม่สำเร็จ');
      }
    } catch (err: any) {
      setAiError(err.message || 'เกิดข้อผิดพลาดในการทดสอบเชื่อมต่อ AI');
    } finally {
      setIsTestingAi(false);
    }
  };

  const handleToggleSsoInstant = async () => {
    const token = getAuthToken();
    if (!token) return;

    const nextState = !settings.ciam_sso_enabled;
    setSettings((prev) => ({ ...prev, ciam_sso_enabled: nextState }));
    setError('');
    setSuccess('');

    try {
      const res = await admin.updateCiamSettings(token, {
        ciam_sso_enabled: nextState,
      });
      setSuccess(
        nextState
          ? 'เปิดใช้งาน Central IAM SSO เรียบร้อยแล้ว (บันทึกอัตโนมัติ)'
          : 'ปิดใช้งาน Central IAM SSO เรียบร้อยแล้ว (ระบบเข้าสู่โหมด Clean Standard Login)'
      );
      const logsRes = await admin.getCiamLogs(token, logCategory, 30);
      if (logsRes?.data) setLogs(logsRes.data);
    } catch (err: any) {
      setSettings((prev) => ({ ...prev, ciam_sso_enabled: !nextState }));
      setError(err.message || 'ไม่สามารถเปลี่ยนสถานะ SSO ได้');
    }
  };

  const handleTestConnection = async () => {
    const token = getAuthToken();
    if (!token) return;
    setIsTesting(true);
    setError('');
    try {
      const result = await admin.testCiamConnection(token);
      setTestResult(result);
    } catch (err: any) {
      setTestResult({
        status: 'error',
        message: err.message || 'การทดสอบการเชื่อมต่อล้มเหลว',
      });
    } finally {
      setIsTesting(false);
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    const token = getAuthToken();
    if (!token) return;

    setIsSaving(true);
    setError('');
    setSuccess('');

    try {
      const payload: any = {
        ciam_base_url: settings.ciam_base_url,
        ciam_client_id: settings.ciam_client_id,
        ciam_sso_enabled: Boolean(settings.ciam_sso_enabled),
        ciam_ad_gateway_url: settings.ciam_ad_gateway_url,
        ciam_auto_provision_group: settings.ciam_auto_provision_group,
        ciam_session_ttl_minutes: Number(settings.ciam_session_ttl_minutes),
        ciam_idle_timeout_minutes: Number(settings.ciam_idle_timeout_minutes),
        ciam_idle_warning_seconds: Number(settings.ciam_idle_warning_seconds),
      };

      if (newSecret.trim()) {
        payload.ciam_client_secret = newSecret.trim();
      }

      if (newM2mKey.trim()) {
        payload.ciam_m2m_key = newM2mKey.trim();
      }

      const res = await admin.updateCiamSettings(token, payload);
      setSuccess(res.message || 'บันทึกการตั้งค่าเรียบร้อยแล้ว');
      setNewSecret('');
      setShowSecretInput(false);
      setNewM2mKey('');
      setShowM2mKeyInput(false);

      // Reload fresh settings
      const updated = await admin.getCiamSettings(token);
      if (updated?.settings) {
        setSettings({
          ...updated.settings,
          ciam_sso_enabled: updated.settings.ciam_sso_enabled === true || updated.settings.ciam_sso_enabled === 'true',
          ciam_break_glass_active: updated.settings.ciam_break_glass_active === true || updated.settings.ciam_break_glass_active === 'true',
        });
      }
      const logsRes = await admin.getCiamLogs(token, logCategory, 30);
      if (logsRes?.data) setLogs(logsRes.data);
    } catch (err: any) {
      setError(err.message || 'บันทึกการตั้งค่าไม่สำเร็จ');
    } finally {
      setIsSaving(false);
    }
  };


  const handleToggleBreakGlass = async () => {
    const token = getAuthToken();
    if (!token) return;

    setIsTogglingBg(true);
    setError('');
    setSuccess('');

    const targetState = !settings.ciam_break_glass_active;

    try {
      const res = await admin.toggleBreakGlass(token, targetState, breakGlassReason);
      setSuccess(res.message);
      setShowBreakGlassModal(false);
      setBreakGlassReason('');

      // Reload settings
      const updated = await admin.getCiamSettings(token);
      if (updated?.settings) {
        setSettings(updated.settings);
      }
      const logsRes = await admin.getCiamLogs(token, logCategory, 30);
      if (logsRes?.data) setLogs(logsRes.data);
    } catch (err: any) {
      setError(err.message || 'เปลี่ยนสถานะ Break-Glass ไม่สำเร็จ');
    } finally {
      setIsTogglingBg(false);
    }
  };

  if (isLoading || !isAdmin) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-50 dark:bg-slate-900 text-gray-500">
        กำลังโหลดข้อมูลการตั้งค่า...
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gray-50 dark:bg-slate-900">
      {/* Header */}
      <header className="no-print bg-white dark:bg-slate-800 border-b border-gray-200 dark:border-slate-700 sticky top-0 z-10 shadow-sm">
        <div className="max-w-6xl mx-auto px-4 py-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-4">
              <Link href="/" className="text-sm text-blue-600 hover:text-blue-700 dark:text-blue-400 font-medium">
                &larr; กลับหน้าหลัก
              </Link>
              <h1 className="text-2xl font-bold text-gray-900 dark:text-gray-100">
                ⚙️ ตั้งค่าระบบ (System Settings)
              </h1>
            </div>
            <div className="flex items-center gap-3">
              <button
                onClick={authLogout}
                className="px-4 py-2 bg-gray-100 dark:bg-slate-700 hover:bg-gray-200 dark:hover:bg-slate-600 text-gray-700 dark:text-gray-200 rounded-lg text-sm font-medium transition-colors cursor-pointer"
              >
                ออกจากระบบ
              </button>
            </div>
          </div>

          {/* Navigation Tabs */}
          <div className="flex gap-6 mt-4 border-t border-gray-100 dark:border-slate-700 pt-3 overflow-x-auto scrollbar-none">
            <Link
              href="/admin/users"
              className="text-sm font-medium text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200 pb-2 border-b-2 border-transparent whitespace-nowrap"
            >
              👥 ผู้ใช้งานในระบบ
            </Link>
            <Link
              href="/admin/login-logs"
              className="text-sm font-medium text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200 pb-2 border-b-2 border-transparent whitespace-nowrap"
            >
              📋 ประวัติการเข้าใช้งาน
            </Link>
            <Link
              href="/admin/announce"
              className="text-sm font-medium text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200 pb-2 border-b-2 border-transparent whitespace-nowrap"
            >
              📢 ประกาศระบบ
            </Link>
            <button
              type="button"
              onClick={() => setActiveTab('settings')}
              className={`text-sm pb-2 border-b-2 whitespace-nowrap cursor-pointer transition ${
                activeTab === 'settings'
                  ? 'font-semibold text-blue-600 dark:text-blue-400 border-blue-500'
                  : 'font-medium text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200 border-transparent'
              }`}
            >
              ⚙️ ตั้งค่าระบบ (Central IAM SSO)
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('blueprint')}
              className={`text-sm pb-2 border-b-2 whitespace-nowrap cursor-pointer transition ${
                activeTab === 'blueprint'
                  ? 'font-semibold text-blue-600 dark:text-blue-400 border-blue-500'
                  : 'font-medium text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200 border-transparent'
              }`}
            >
              📐 System Blueprint (Admin)
            </button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="max-w-6xl mx-auto px-4 py-8 space-y-8">
        {activeTab === 'blueprint' ? (
          <SystemBlueprintViewer />
        ) : (
          <>
        {/* Messages */}
        {error && (
          <div className="bg-red-50 dark:bg-red-900/30 border-l-4 border-red-500 rounded-r-lg p-4 shadow-sm">
            <p className="text-red-700 dark:text-red-400 text-sm font-medium">{error}</p>
          </div>
        )}
        {success && (
          <div className="bg-green-50 dark:bg-green-900/30 border-l-4 border-green-500 rounded-r-lg p-4 shadow-sm">
            <p className="text-green-700 dark:text-green-400 text-sm font-medium">{success}</p>
          </div>
        )}

        {/* 1. Health & Connection Test Banner */}
        <section className="bg-white dark:bg-slate-800 rounded-2xl shadow-sm border border-slate-200 dark:border-slate-700 p-6">
          <div className="flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
            <div>
              <div className="flex items-center gap-3">
                <span className="text-xl">📡</span>
                <h2 className="text-lg font-bold text-gray-900 dark:text-white">
                  สถานะการเชื่อมต่อ Central IAM Engine
                </h2>
                {testResult ? (
                  testResult.status === 'connected' ? (
                    <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold bg-green-100 text-green-800 dark:bg-green-900/40 dark:text-green-300">
                      🟢 เชื่อมต่อปกติ (Online)
                    </span>
                  ) : (
                    <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-300">
                      🔴 ไม่สามารถเชื่อมต่อได้ (Offline)
                    </span>
                  )
                ) : (
                  <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold bg-gray-100 text-gray-800 dark:bg-slate-700 dark:text-gray-300">
                    ⚪ ยังไม่ได้ทดสอบ
                  </span>
                )}
              </div>
              <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
                ทดสอบการเชื่อมต่อไปยัง OIDC Discovery และ JWKS Endpoint จากเซิร์ฟเวอร์
              </p>
            </div>

            <button
              type="button"
              onClick={handleTestConnection}
              disabled={isTesting}
              className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 disabled:bg-indigo-400 text-white rounded-xl text-sm font-medium transition-all shadow-sm flex items-center gap-2 cursor-pointer"
            >
              {isTesting ? (
                <>
                  <svg className="animate-spin h-4 w-4" viewBox="0 0 24 24" fill="none">
                    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"/>
                    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8z"/>
                  </svg>
                  กำลังทดสอบ...
                </>
              ) : (
                <>
                  <span>⚡</span> ทดสอบการเชื่อมต่อไปยัง Central IAM
                </>
              )}
            </button>
          </div>

          {testResult && (
            <div className={`mt-4 p-4 rounded-xl text-xs space-y-1.5 border ${
              testResult.status === 'connected'
                ? 'bg-green-50 dark:bg-green-950/30 border-green-200 dark:border-green-800 text-green-800 dark:text-green-300'
                : 'bg-red-50 dark:bg-red-950/30 border-red-200 dark:border-red-800 text-red-800 dark:text-red-300'
            }`}>
              <div className="font-semibold">{testResult.message}</div>
              {testResult.latency_ms !== undefined && (
                <div className="grid grid-cols-1 md:grid-cols-3 gap-2 pt-1 font-mono text-[11px]">
                  <div>⏱️ Latency: <strong>{testResult.latency_ms} ms</strong></div>
                  <div>🔑 JWKS Key ID: <strong>{testResult.key_id || '-'}</strong></div>
                  <div>🏢 Issuer: <strong>{testResult.ciam_issuer || '-'}</strong></div>
                </div>
              )}
            </div>
          )}
        </section>

        {/* 2. Break-Glass Emergency Card */}
        <section className={`rounded-2xl border p-6 transition-all ${
          settings.ciam_break_glass_active
            ? 'bg-amber-50 dark:bg-amber-950/30 border-amber-300 dark:border-amber-700/70'
            : 'bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700'
        }`}>
          <div className="flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
            <div>
              <div className="flex items-center gap-2">
                <span className="text-xl">🚨</span>
                <h2 className="text-lg font-bold text-gray-900 dark:text-white">
                  โหมดปลดระบบฉุกเฉิน (Break-Glass Emergency Panel)
                </h2>
                {settings.ciam_break_glass_active ? (
                  <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-amber-200 text-amber-900 dark:bg-amber-900/60 dark:text-amber-200 animate-pulse">
                    ACTIVE (กำลังใช้งาน)
                  </span>
                ) : (
                  <span className="px-2.5 py-0.5 rounded-full text-xs font-medium bg-gray-100 text-gray-700 dark:bg-slate-700 dark:text-gray-300">
                    STANDBY (ปกติ)
                  </span>
                )}
              </div>
              <p className="text-xs text-gray-500 dark:text-gray-400 mt-1 max-w-2xl">
                เมื่อเปิดโหมดนี้ หน้าจอล็อกอินจะอนุญาตให้พนักงานเข้าใช้งานด้วยรหัสผ่าน Windows Active Directory หรือ Local Admin โดยส่งตรงไปยัง AD Gateway สำรอง เพื่อความต่อเนื่องทางธุรกิจ
              </p>
            </div>

            <button
              type="button"
              onClick={() => setShowBreakGlassModal(true)}
              className={`px-4 py-2 rounded-xl text-sm font-semibold transition-all shadow-sm flex items-center gap-2 cursor-pointer ${
                settings.ciam_break_glass_active
                  ? 'bg-green-600 hover:bg-green-700 text-white'
                  : 'bg-amber-600 hover:bg-amber-700 text-white'
              }`}
            >
              <span>{settings.ciam_break_glass_active ? '✅ ปิดโหมดฉุกเฉิน (คืนค่าปกติ)' : '⚠️ เปิดโหมดฉุกเฉิน (Break-Glass)'}</span>
            </button>
          </div>
        </section>

        {/* 2. ตั้งค่าการส่งอีเมล (SMTP Config) - Strict Screenshot Matching */}
        <section className="bg-white dark:bg-slate-800 rounded-2xl shadow-sm border border-slate-200 dark:border-slate-700 p-6">
          <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 mb-5 pb-3 border-b border-gray-100 dark:border-slate-700">
            <div className="flex items-center gap-2">
              <span className="text-blue-500 text-xl">✉️</span>
              <h2 className="text-base font-bold text-gray-900 dark:text-white">
                2. ตั้งค่าการส่งอีเมล (SMTP Config)
              </h2>
            </div>

            <div className="flex items-center gap-2 w-full sm:w-auto">
              <input
                type="email"
                placeholder="อีเมลผู้รับทดสอบ"
                value={testRecipient}
                onChange={(e) => setTestRecipient(e.target.value)}
                className="px-3.5 py-1.5 text-xs border border-gray-200 dark:border-slate-600 rounded-xl bg-gray-50/70 dark:bg-slate-900 text-gray-900 dark:text-gray-100 placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-blue-500 w-full sm:w-56"
              />
              <button
                type="button"
                onClick={handleTestSmtp}
                disabled={isTestingSmtp}
                className="px-4 py-1.5 text-xs font-semibold text-blue-600 dark:text-blue-400 bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-800 hover:bg-blue-100 dark:hover:bg-blue-900/40 rounded-xl transition-all whitespace-nowrap flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                {isTestingSmtp ? (
                  <>
                    <svg className="animate-spin h-3.5 w-3.5" viewBox="0 0 24 24" fill="none">
                      <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                      <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8z" />
                    </svg>
                    กำลังส่ง...
                  </>
                ) : (
                  <>
                    <span>✉️</span> ทดสอบส่ง Email
                  </>
                )}
              </button>
            </div>
          </div>

          {smtpSuccess && (
            <div className="mb-4 p-3 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 rounded-xl text-xs text-emerald-800 dark:text-emerald-300 flex items-center gap-2">
              <span>✅</span> {smtpSuccess}
            </div>
          )}

          {smtpError && (
            <div className="mb-4 p-3 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 rounded-xl text-xs text-red-800 dark:text-red-300 flex items-center gap-2">
              <span>⚠️</span> {smtpError}
            </div>
          )}

          <form onSubmit={handleSaveSmtp} className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {/* Row 1: Host & Port */}
              <div>
                <label className="block text-xs font-semibold text-gray-700 dark:text-gray-300 mb-1.5">
                  SMTP Host
                </label>
                <input
                  type="text"
                  required
                  value={smtpSettings.smtp_host}
                  onChange={(e) => setSmtpSettings({ ...smtpSettings, smtp_host: e.target.value })}
                  placeholder="smtp.gmail.com"
                  className="w-full px-3.5 py-2 text-sm border border-gray-200 dark:border-slate-600 rounded-xl bg-gray-50/50 dark:bg-slate-900 text-gray-900 dark:text-gray-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-gray-700 dark:text-gray-300 mb-1.5">
                  SMTP Port
                </label>
                <input
                  type="number"
                  required
                  value={smtpSettings.smtp_port}
                  onChange={(e) => setSmtpSettings({ ...smtpSettings, smtp_port: parseInt(e.target.value, 10) || 587 })}
                  placeholder="587"
                  className="w-full px-3.5 py-2 text-sm border border-gray-200 dark:border-slate-600 rounded-xl bg-gray-50/50 dark:bg-slate-900 text-gray-900 dark:text-gray-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>

              {/* Row 2: Sender & Password */}
              <div>
                <label className="block text-xs font-semibold text-gray-700 dark:text-gray-300 mb-1.5">
                  Sender Email
                </label>
                <input
                  type="email"
                  required
                  value={smtpSettings.smtp_sender_email}
                  onChange={(e) => setSmtpSettings({ ...smtpSettings, smtp_sender_email: e.target.value })}
                  placeholder="itwindowasia@gmail.com"
                  className="w-full px-3.5 py-2 text-sm border border-gray-200 dark:border-slate-600 rounded-xl bg-gray-50/50 dark:bg-slate-900 text-gray-900 dark:text-gray-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="text-xs font-semibold text-gray-700 dark:text-gray-300">
                    SMTP Password / App Password
                  </label>
                  <button
                    type="button"
                    onClick={() => setShowSmtpPassword(!showSmtpPassword)}
                    className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline flex items-center gap-1 cursor-pointer"
                  >
                    {showSmtpPassword ? '🙈 ซ่อน' : '👁️ แสดง'}
                  </button>
                </div>
                <input
                  type={showSmtpPassword ? 'text' : 'password'}
                  value={smtpPassword}
                  onChange={(e) => setSmtpPassword(e.target.value)}
                  placeholder={smtpSettings.smtp_password_masked || '••••••••••••••••'}
                  className="w-full px-3.5 py-2 text-sm border border-gray-200 dark:border-slate-600 rounded-xl bg-gray-50/50 dark:bg-slate-900 text-gray-900 dark:text-gray-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>
            </div>

            <div className="flex justify-end pt-2">
              <button
                type="submit"
                disabled={isSavingSmtp}
                className="px-5 py-2 bg-blue-600 hover:bg-blue-700 disabled:bg-blue-400 text-white rounded-xl text-xs font-semibold transition-all shadow-sm cursor-pointer flex items-center gap-1.5"
              >
                {isSavingSmtp ? 'กำลังบันทึก...' : '💾 บันทึกการตั้งค่า SMTP'}
              </button>
            </div>
          </form>
        </section>

        {/* 3. ตั้งค่าผู้ช่วย AI Copilot (Section 11 / v2.8.0 / v2.12.0) */}
        <section className="bg-white dark:bg-slate-800 rounded-2xl shadow-sm border border-slate-200 dark:border-slate-700 p-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-6 pb-3 border-b border-gray-100 dark:border-slate-700">
            <div>
              <h2 className="text-lg font-bold text-gray-900 dark:text-white flex items-center gap-2">
                <span>🤖</span> 3. ผู้ช่วยอัจฉริยะส่วนตัว (In-App AI Copilot)
              </h2>
              <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
                กำหนดค่าผู้ช่วย AI ประจำระบบ WorkSync (ทำงานภายใต้นโยบาย Strict Read-Only & Zero-Training ตามมาตรฐาน ISO 27001)
              </p>
            </div>

            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={handleTestAi}
                disabled={isTestingAi}
                className="px-3.5 py-1.5 bg-indigo-50 dark:bg-indigo-950/60 hover:bg-indigo-100 dark:hover:bg-indigo-900/60 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 rounded-xl text-xs font-semibold transition-all shadow-xs cursor-pointer flex items-center gap-1.5 disabled:opacity-50"
              >
                {isTestingAi ? (
                  <span className="flex items-center gap-1.5">
                    <span className="animate-spin text-xs">⏳</span> กำลังทดสอบ...
                  </span>
                ) : (
                  <>
                    <span>⚡</span> ทดสอบเชื่อมต่อ AI API
                  </>
                )}
              </button>
            </div>
          </div>

          {aiSuccess && (
            <div className="mb-4 bg-green-50 dark:bg-green-950/40 border border-green-200 dark:border-green-800 text-green-700 dark:text-green-300 text-xs p-3 rounded-xl flex items-center gap-2">
              <span>✅</span> {aiSuccess}
            </div>
          )}

          {aiError && (
            <div className="mb-4 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 text-red-700 dark:text-red-300 text-xs p-3 rounded-xl flex items-center gap-2">
              <span>⚠️</span> {aiError}
            </div>
          )}

          <form onSubmit={handleSaveAi} className="space-y-4">
            {/* Toggle Enable */}
            <div className="flex items-center justify-between p-3.5 bg-slate-50 dark:bg-slate-900/60 rounded-xl border border-slate-200 dark:border-slate-700">
              <div>
                <label className="text-xs font-bold text-gray-900 dark:text-white flex items-center gap-2">
                  เปิดใช้งาน WorkSync AI Copilot (Floating Widget)
                </label>
                <p className="text-[11px] text-gray-500 dark:text-gray-400 mt-0.5">
                  เมื่อปิดสวิตช์นี้ ไอคอนแชท AI จะถูกซ่อนออกจากหน้าจอผู้ใช้งานทุกคนโดยอัตโนมัติ 100%
                </p>
              </div>
              <label className="relative inline-flex items-center cursor-pointer">
                <input
                  type="checkbox"
                  checked={aiSettings.enabled}
                  onChange={(e) => setAiSettings({ ...aiSettings, enabled: e.target.checked })}
                  className="sr-only peer"
                />
                <div className="w-11 h-6 bg-gray-200 peer-focus:outline-none rounded-full peer dark:bg-slate-700 peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all dark:border-gray-600 peer-checked:bg-blue-600"></div>
              </label>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-gray-700 dark:text-gray-300 mb-1.5">
                  AI Provider
                </label>
                <select
                  value={aiSettings.provider}
                  onChange={(e) => setAiSettings({ ...aiSettings, provider: e.target.value })}
                  className="w-full px-3.5 py-2 text-sm border border-gray-200 dark:border-slate-600 rounded-xl bg-gray-50/50 dark:bg-slate-900 text-gray-900 dark:text-gray-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
                >
                  <option value="google">Google Gemini (Enterprise API)</option>
                  <option value="openai">OpenAI (ChatGPT Enterprise)</option>
                  <option value="anthropic">Anthropic Claude</option>
                  <option value="ollama">Ollama (On-Prem Local LLM)</option>
                  <option value="custom">Custom Private LLM Proxy</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-gray-700 dark:text-gray-300 mb-1.5">
                  AI Model
                </label>
                <input
                  type="text"
                  value={aiSettings.model}
                  onChange={(e) => setAiSettings({ ...aiSettings, model: e.target.value })}
                  placeholder="gemini-2.5-flash"
                  className="w-full px-3.5 py-2 text-sm border border-gray-200 dark:border-slate-600 rounded-xl bg-gray-50/50 dark:bg-slate-900 text-gray-900 dark:text-gray-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>
            </div>

            {/* API Key */}
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="text-xs font-semibold text-gray-700 dark:text-gray-300">
                  AI API Key (Zero .env & Masked)
                </label>
                <button
                  type="button"
                  onClick={() => setShowAiApiKey(!showAiApiKey)}
                  className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline flex items-center gap-1 cursor-pointer"
                >
                  {showAiApiKey ? '🙈 ซ่อน' : '👁️ แสดง'}
                </button>
              </div>
              <input
                type={showAiApiKey ? 'text' : 'password'}
                value={aiApiKey}
                onChange={(e) => setAiApiKey(e.target.value)}
                placeholder={aiSettings.api_key_masked || 'ใส่ AI API Key เพื่อเปิดใช้งาน External LLM'}
                className="w-full px-3.5 py-2 text-sm border border-gray-200 dark:border-slate-600 rounded-xl bg-gray-50/50 dark:bg-slate-900 text-gray-900 dark:text-gray-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
              <span className="text-[11px] text-gray-400 mt-1 block">
                หากเว้นว่างไว้ ระบบจะใช้ Local Intelligence Function ประมวลผลและตอบคำถามภายในองค์กร 100% โดยไม่มีค่าใช้จ่าย
              </span>
            </div>

            {/* Base URL & MCP Tools */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-gray-700 dark:text-gray-300 mb-1.5">
                  AI Base URL (Optional — สำหรับ Ollama / Private Proxy)
                </label>
                <input
                  type="text"
                  value={aiSettings.base_url}
                  onChange={(e) => setAiSettings({ ...aiSettings, base_url: e.target.value })}
                  placeholder="เช่น http://localhost:11434 หรือ https://api.openai.com/v1"
                  className="w-full px-3.5 py-2 text-sm border border-gray-200 dark:border-slate-600 rounded-xl bg-gray-50/50 dark:bg-slate-900 text-gray-900 dark:text-gray-100 font-mono focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>

              <div className="flex items-center justify-between p-3.5 bg-slate-50 dark:bg-slate-900/60 rounded-xl border border-slate-200 dark:border-slate-700">
                <div>
                  <label className="text-xs font-bold text-gray-900 dark:text-white block">
                    อนุญาตใช้งาน MCP Tools (Read-Only)
                  </label>
                  <p className="text-[11px] text-gray-500 dark:text-gray-400 mt-0.5">
                    อนุญาตให้ AI Copilot ดึงข้อมูลวิเคราะห์ตามสิทธิ์ RBAC
                  </p>
                </div>
                <label className="relative inline-flex items-center cursor-pointer">
                  <input
                    type="checkbox"
                    checked={aiSettings.allow_mcp_tools}
                    onChange={(e) => setAiSettings({ ...aiSettings, allow_mcp_tools: e.target.checked })}
                    className="sr-only peer"
                  />
                  <div className="w-11 h-6 bg-gray-200 peer-focus:outline-none rounded-full peer dark:bg-slate-700 peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all dark:border-gray-600 peer-checked:bg-blue-600"></div>
                </label>
              </div>
            </div>

            {/* System Prompt */}
            <div>
              <label className="block text-xs font-semibold text-gray-700 dark:text-gray-300 mb-1.5">
                System Prompt (คำสั่งกำกับบทบาท AI)
              </label>
              <textarea
                rows={3}
                value={aiSettings.system_prompt}
                onChange={(e) => setAiSettings({ ...aiSettings, system_prompt: e.target.value })}
                className="w-full px-3.5 py-2 text-xs border border-gray-200 dark:border-slate-600 rounded-xl bg-gray-50/50 dark:bg-slate-900 text-gray-900 dark:text-gray-100 focus:outline-none focus:ring-2 focus:ring-blue-500 font-mono"
              />
            </div>

            <div className="flex justify-end pt-2">
              <button
                type="submit"
                disabled={isSavingAi}
                className="px-5 py-2 bg-blue-600 hover:bg-blue-700 disabled:bg-blue-400 text-white rounded-xl text-xs font-semibold transition-all shadow-sm cursor-pointer flex items-center gap-1.5"
              >
                {isSavingAi ? 'กำลังบันทึก...' : '💾 บันทึกการตั้งค่า AI Copilot'}
              </button>
            </div>
          </form>
        </section>

        {/* 4. Settings Form (Zero .env) */}
        <section className="bg-white dark:bg-slate-800 rounded-2xl shadow-sm border border-slate-200 dark:border-slate-700 p-6">
          <div className="flex items-center justify-between mb-6 pb-3 border-b border-gray-100 dark:border-slate-700">
            <div>
              <h2 className="text-lg font-bold text-gray-900 dark:text-white flex items-center gap-2">
                <span>🛡️</span> การตั้งค่า Central IAM SSO (Zero .env Standard)
              </h2>
              <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
                การตั้งค่าทั้งหมดถูกจัดเก็บในตาราง <code>system_settings</code> และมีผลทันทีโดยไม่ต้อง Restart Container
              </p>
            </div>
            {settings.updated_at && (
              <span className="text-[11px] text-gray-400">
                อัปเดตล่าสุด: {new Date(settings.updated_at).toLocaleString('th-TH')}
              </span>
            )}
          </div>

          <form onSubmit={handleSaveSettings} className="space-y-5">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
              <div>
                <label className="block text-xs font-semibold text-gray-700 dark:text-gray-300 mb-1">
                  Central IAM Base URL
                </label>
                <input
                  type="url"
                  required
                  value={settings.ciam_base_url}
                  onChange={(e) => setSettings({ ...settings, ciam_base_url: e.target.value })}
                  placeholder="https://ciam.windowasia.com"
                  className="w-full px-3.5 py-2 text-sm border border-gray-300 dark:border-slate-600 rounded-lg bg-white dark:bg-slate-700 text-gray-900 dark:text-gray-100 font-mono focus:ring-2 focus:ring-blue-500 focus:outline-none"
                />
                <span className="text-[11px] text-gray-400 mt-1 block">URL หลักของ Central IAM Engine (ห้ามมี / ต่อท้าย)</span>
              </div>

              <div>
                <label className="block text-xs font-semibold text-gray-700 dark:text-gray-300 mb-1">
                  OIDC Client ID
                </label>
                <input
                  type="text"
                  required
                  value={settings.ciam_client_id}
                  onChange={(e) => setSettings({ ...settings, ciam_client_id: e.target.value })}
                  placeholder="worksync-spoke-client"
                  className="w-full px-3.5 py-2 text-sm border border-gray-300 dark:border-slate-600 rounded-lg bg-white dark:bg-slate-700 text-gray-900 dark:text-gray-100 font-mono focus:ring-2 focus:ring-blue-500 focus:outline-none"
                />
                <span className="text-[11px] text-gray-400 mt-1 block">Client ID ที่ลงทะเบียนไว้ใน Central IAM Portal</span>
              </div>

              <div>
                <label className="block text-xs font-semibold text-gray-700 dark:text-gray-300 mb-1">
                  OIDC Client Secret
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    readOnly
                    value={settings.ciam_client_secret_masked || 'ยังไม่ได้กำหนด'}
                    className="flex-1 px-3.5 py-2 text-sm border border-gray-200 dark:border-slate-700 rounded-lg bg-gray-100 dark:bg-slate-800/80 text-gray-500 dark:text-gray-400 font-mono select-all"
                  />
                  <button
                    type="button"
                    onClick={() => setShowSecretInput(!showSecretInput)}
                    className="px-3 py-2 text-xs font-medium bg-gray-100 hover:bg-gray-200 dark:bg-slate-700 dark:hover:bg-slate-600 rounded-lg text-gray-700 dark:text-gray-200 transition-colors whitespace-nowrap cursor-pointer"
                  >
                    {showSecretInput ? 'ยกเลิก' : '🔑 เปลี่ยน Secret'}
                  </button>
                </div>
                {showSecretInput && (
                  <div className="mt-2">
                    <input
                      type="password"
                      value={newSecret}
                      onChange={(e) => setNewSecret(e.target.value)}
                      placeholder="ใส่ Secret ใหม่ที่คัดลอกมาจาก Central IAM"
                      className="w-full px-3.5 py-2 text-sm border border-blue-400 rounded-lg bg-white dark:bg-slate-700 text-gray-900 dark:text-gray-100 font-mono focus:ring-2 focus:ring-blue-500 focus:outline-none"
                    />
                    <span className="text-[11px] text-amber-600 dark:text-amber-400 mt-1 block">
                      ระบุเฉพาะเมื่อต้องการเปลี่ยนรหัสลับใหม่
                    </span>
                  </div>
                )}
              </div>

              <div>
                <label className="block text-xs font-semibold text-gray-700 dark:text-gray-300 mb-1">
                  Central IAM Management API Key (M2M Key)
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    readOnly
                    value={settings.ciam_m2m_key_masked || 'ยังไม่ได้กำหนด'}
                    className="flex-1 px-3.5 py-2 text-sm border border-gray-200 dark:border-slate-700 rounded-lg bg-gray-100 dark:bg-slate-800/80 text-gray-500 dark:text-gray-400 font-mono select-all"
                  />
                  <button
                    type="button"
                    onClick={() => setShowM2mKeyInput(!showM2mKeyInput)}
                    className="px-3 py-2 text-xs font-medium bg-gray-100 hover:bg-gray-200 dark:bg-slate-700 dark:hover:bg-slate-600 rounded-lg text-gray-700 dark:text-gray-200 transition-colors whitespace-nowrap cursor-pointer"
                  >
                    {showM2mKeyInput ? 'ยกเลิก' : '🔑 เปลี่ยน M2M Key'}
                  </button>
                </div>
                {showM2mKeyInput && (
                  <div className="mt-2">
                    <input
                      type="password"
                      value={newM2mKey}
                      onChange={(e) => setNewM2mKey(e.target.value)}
                      placeholder="ใส่ Management API Key สำหรับ CIAM M2M"
                      className="w-full px-3.5 py-2 text-sm border border-blue-400 rounded-lg bg-white dark:bg-slate-700 text-gray-900 dark:text-gray-100 font-mono focus:ring-2 focus:ring-blue-500 focus:outline-none"
                    />
                    <span className="text-[11px] text-amber-600 dark:text-amber-400 mt-1 block">
                      ระบุเฉพาะเมื่อต้องการเปลี่ยน M2M Key ใหม่ (Header: X-Management-API-Key)
                    </span>
                  </div>
                )}
                <span className="text-[11px] text-gray-400 mt-1 block">
                  ใช้สำหรับยืนยันตัวตนเมื่อ Central IAM ยิงคำสั่ง Directory/Reconciliation เข้ามา (หมวด C)
                </span>
              </div>

              <div>
                <label className="block text-xs font-semibold text-gray-700 dark:text-gray-300 mb-1">
                  Active Directory Gateway URL (Fallback)
                </label>
                <input
                  type="text"
                  required
                  value={settings.ciam_ad_gateway_url}
                  onChange={(e) => setSettings({ ...settings, ciam_ad_gateway_url: e.target.value })}
                  placeholder="http://192.168.12.11:3100"
                  className="w-full px-3.5 py-2 text-sm border border-gray-300 dark:border-slate-600 rounded-lg bg-white dark:bg-slate-700 text-gray-900 dark:text-gray-100 font-mono focus:ring-2 focus:ring-blue-500 focus:outline-none"
                />
                <span className="text-[11px] text-gray-400 mt-1 block">สำหรับเชื่อมต่อไปยัง AD Gateway เมื่อเกิดเหตุฉุกเฉิน</span>
              </div>

              <div>
                <label className="block text-xs font-semibold text-gray-700 dark:text-gray-300 mb-1">
                  กลุ่มสิทธิ์เริ่มต้นสำหรับพนักงานใหม่ (Auto-Provision Group)
                </label>
                <select
                  value={settings.ciam_auto_provision_group}
                  onChange={(e) => setSettings({ ...settings, ciam_auto_provision_group: e.target.value })}
                  className="w-full px-3.5 py-2 text-sm border border-gray-300 dark:border-slate-600 rounded-lg bg-white dark:bg-slate-700 text-gray-900 dark:text-gray-100 focus:ring-2 focus:ring-blue-500 focus:outline-none cursor-pointer"
                >
                  <option value="User">User (ผู้ใช้งานทั่วไป)</option>
                  <option value="Admin">Administrator (ผู้ดูแลระบบ)</option>
                </select>
                <span className="text-[11px] text-gray-400 mt-1 block">สิทธิ์เริ่มต้นสำหรับบัญชีที่ล็อกอินผ่าน SSO เป็นครั้งแรก</span>
              </div>

              <div>
                <label className="block text-xs font-semibold text-gray-700 dark:text-gray-300 mb-1">
                  อายุ Session Token (นาที)
                </label>
                <input
                  type="number"
                  min="30"
                  max="1440"
                  value={settings.ciam_session_ttl_minutes}
                  onChange={(e) => setSettings({ ...settings, ciam_session_ttl_minutes: parseInt(e.target.value, 10) || 480 })}
                  className="w-full px-3.5 py-2 text-sm border border-gray-300 dark:border-slate-600 rounded-lg bg-white dark:bg-slate-700 text-gray-900 dark:text-gray-100 focus:ring-2 focus:ring-blue-500 focus:outline-none"
                />
                <span className="text-[11px] text-gray-400 mt-1 block">ค่ามาตรฐานแนะนำ: 480 นาที (8 ชั่วโมง Hard Limit)</span>
              </div>

              <div>
                <label className="block text-xs font-semibold text-gray-700 dark:text-gray-300 mb-1">
                  ระยะเวลาตัดเซสชันเมื่อไม่มีการใช้งาน (Idle Timeout — นาที)
                </label>
                <input
                  type="number"
                  min="1"
                  max="1440"
                  value={settings.ciam_idle_timeout_minutes}
                  onChange={(e) => setSettings({ ...settings, ciam_idle_timeout_minutes: parseInt(e.target.value, 10) || 30 })}
                  className="w-full px-3.5 py-2 text-sm border border-gray-300 dark:border-slate-600 rounded-lg bg-white dark:bg-slate-700 text-gray-900 dark:text-gray-100 focus:ring-2 focus:ring-blue-500 focus:outline-none"
                />
                <span className="text-[11px] text-gray-400 mt-1 block">มาตรฐาน ISO 27001 / NIST SP 800-63B: 30 นาที (ปรับได้ 1–1440 นาที)</span>
              </div>

              <div>
                <label className="block text-xs font-semibold text-gray-700 dark:text-gray-300 mb-1">
                  เวลาแจ้งเตือนนับถอยหลังก่อนตัดเซสชัน (วินาที)
                </label>
                <input
                  type="number"
                  min="10"
                  max="300"
                  value={settings.ciam_idle_warning_seconds}
                  onChange={(e) => setSettings({ ...settings, ciam_idle_warning_seconds: parseInt(e.target.value, 10) || 60 })}
                  className="w-full px-3.5 py-2 text-sm border border-gray-300 dark:border-slate-600 rounded-lg bg-white dark:bg-slate-700 text-gray-900 dark:text-gray-100 focus:ring-2 focus:ring-blue-500 focus:outline-none"
                />
                <span className="text-[11px] text-gray-400 mt-1 block">ค่าแนะนำ: 60 วินาที (แสดง Modal เตือนล่วงหน้า 1 นาที)</span>
              </div>
            </div>

            {/* Enforce SSO Switch */}
            <div className="pt-3 border-t border-gray-100 dark:border-slate-700 flex items-center justify-between">
              <div>
                <span className="text-sm font-semibold text-gray-900 dark:text-white block">
                  เปิดใช้งาน Central IAM SSO (Enforce SSO Toggle)
                </span>
                <span className="text-xs text-gray-500 dark:text-gray-400">
                  หากปิดสวิตช์นี้ หน้าจอล็อกอินจะเข้าสู่โหมด Clean Standard Login ตามข้อกำหนด Zero-Confusion
                </span>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={Boolean(settings.ciam_sso_enabled)}
                onClick={handleToggleSsoInstant}
                className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none focus:ring-2 focus:ring-blue-600 focus:ring-offset-2 ${
                  settings.ciam_sso_enabled ? 'bg-blue-600' : 'bg-gray-300 dark:bg-slate-600'
                }`}
              >
                <span
                  className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow-md ring-0 transition duration-200 ease-in-out ${
                    settings.ciam_sso_enabled ? 'translate-x-5' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>


            <div className="flex justify-end pt-4">
              <button
                type="submit"
                disabled={isSaving}
                className="px-6 py-2.5 bg-blue-600 hover:bg-blue-700 disabled:bg-blue-400 text-white rounded-xl text-sm font-medium transition-colors shadow-sm cursor-pointer"
              >
                {isSaving ? 'กำลังบันทึก...' : '💾 บันทึกการตั้งค่า'}
              </button>
            </div>
          </form>
        </section>

        {/* 4. Security Audit Logs Table (ISO 27001) */}
        <section className="bg-white dark:bg-slate-800 rounded-2xl shadow-sm border border-slate-200 dark:border-slate-700 p-6">
          <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 mb-5 pb-3 border-b border-gray-100 dark:border-slate-700">
            <div>
              <h2 className="text-lg font-bold text-gray-900 dark:text-white flex items-center gap-2">
                <span>📋</span> Security Audit Trail (ISO 27001 Logs)
              </h2>
              <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
                ประวัติการทำรายการที่เกี่ยวข้องกับ Central IAM SSO, Break-Glass และการเปลี่ยนแปลงคอนฟิก
              </p>
            </div>

            <div className="flex items-center gap-2">
              <select
                value={logCategory}
                onChange={(e) => {
                  setLogCategory(e.target.value);
                  const token = getAuthToken();
                  if (token) admin.getCiamLogs(token, e.target.value, 30).then((res) => setLogs(res?.data || []));
                }}
                className="px-3 py-1.5 text-xs border border-gray-300 dark:border-slate-600 rounded-lg bg-white dark:bg-slate-700 text-gray-800 dark:text-gray-200 focus:outline-none"
              >
                <option value="">ทั้งหมด (All Categories)</option>
                <option value="ciam_sso">ciam_sso (SSO Events)</option>
                <option value="security_break_glass">security_break_glass (Break-Glass)</option>
                <option value="security_bot">security_bot (Bot Defense)</option>
                <option value="security_password">security_password (Password Policy)</option>
                <option value="system_setting">system_setting (Config Changes)</option>
                <option value="system_blueprint">system_blueprint (Blueprint Audit)</option>
              </select>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-gray-50 dark:bg-slate-700/50 text-gray-600 dark:text-gray-300 font-semibold border-b border-gray-200 dark:border-slate-700">
                <tr>
                  <th className="py-2.5 px-3">เวลา (Timestamp)</th>
                  <th className="py-2.5 px-3">หมวดหมู่ (Category)</th>
                  <th className="py-2.5 px-3">การกระทำ (Action)</th>
                  <th className="py-2.5 px-3">สถานะ</th>
                  <th className="py-2.5 px-3">Client IP</th>
                  <th className="py-2.5 px-3">ข้อความ (Message)</th>
                  <th className="py-2.5 px-3">ดำเนินการโดย</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100 dark:divide-slate-700/60">
                {logs.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-8 text-center text-gray-400">
                      ยังไม่มีบันทึก Transaction Logs ในระบบ
                    </td>
                  </tr>
                ) : (
                  logs.map((log) => {
                    const logTs = log.createdAt || log.created_at;
                    const logIp = log.ipAddress || log.ip_address || '127.0.0.1 (SYSTEM)';
                    const logActor = log.triggeredBy || log.triggered_by || '-';
                    return (
                    <tr key={log.id} className="hover:bg-gray-50/50 dark:hover:bg-slate-700/30">
                      <td className="py-2.5 px-3 text-gray-500 dark:text-gray-400 whitespace-nowrap font-mono text-[11px]">
                        {logTs ? new Date(logTs).toLocaleString('th-TH') : '-'}
                      </td>
                      <td className="py-2.5 px-3">
                        <span className="px-2 py-0.5 rounded bg-gray-100 dark:bg-slate-700 text-gray-700 dark:text-gray-300 font-mono text-[10px]">
                          {log.category}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 font-medium text-gray-800 dark:text-gray-200 font-mono text-[11px]">
                        {log.action}
                      </td>
                      <td className="py-2.5 px-3">
                        <span className={`px-2 py-0.5 rounded text-[10px] font-semibold uppercase ${
                          log.status === 'success'
                            ? 'bg-green-100 text-green-700 dark:bg-green-950/40 dark:text-green-400'
                            : log.status === 'failed'
                            ? 'bg-red-100 text-red-700 dark:bg-red-950/40 dark:text-red-400'
                            : log.status === 'warning'
                            ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300'
                            : 'bg-blue-100 text-blue-700 dark:bg-blue-950/40 dark:text-blue-400'
                        }`}>
                          {log.status}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 font-mono text-[11px] text-slate-600 dark:text-slate-300 whitespace-nowrap">
                        {logIp}
                      </td>
                      <td className="py-2.5 px-3 text-gray-700 dark:text-gray-300 max-w-xs truncate" title={log.message}>
                        {log.message}
                      </td>
                      <td className="py-2.5 px-3 font-mono text-[11px] text-gray-500 dark:text-gray-400">
                        {logActor}
                      </td>
                    </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </section>
          </>
        )}
      </main>

      {/* Break-Glass Confirmation Modal */}
      {showBreakGlassModal && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 z-50">
          <div className="bg-white dark:bg-slate-800 rounded-2xl max-w-md w-full p-6 shadow-2xl border border-slate-200 dark:border-slate-700">
            <div className="flex items-center gap-3 text-amber-600 dark:text-amber-400 mb-3">
              <span className="text-2xl">⚠️</span>
              <h3 className="text-lg font-bold text-gray-900 dark:text-white">
                ยืนยันการสลับโหมด Break-Glass
              </h3>
            </div>
            <p className="text-xs text-gray-600 dark:text-gray-300 leading-relaxed mb-4">
              คุณกำลังจะ {settings.ciam_break_glass_active ? 'ปิดโหมดฉุกเฉิน และคืนสู่ระบบ SSO ปกติ' : 'เปิดโหมดฉุกเฉิน เพื่ออนุญาตให้เข้าใช้งานด้วยรหัสผ่านตรงผ่าน AD Gateway'}
              <br />
              <strong className="text-red-600 dark:text-red-400">เหตุการณ์นี้จะถูกบันทึกเป็น Security Audit Trail</strong>
            </p>

            <div className="mb-5">
              <label className="block text-xs font-semibold text-gray-700 dark:text-gray-300 mb-1">
                เหตุผลในการดำเนินการ (Required Reason):
              </label>
              <textarea
                required
                rows={3}
                value={breakGlassReason}
                onChange={(e) => setBreakGlassReason(e.target.value)}
                placeholder="เช่น เซิร์ฟเวอร์ Central IAM อยู่ระหว่างบำรุงรักษาฉุกเฉิน..."
                className="w-full px-3 py-2 text-xs border border-gray-300 dark:border-slate-600 rounded-lg bg-white dark:bg-slate-700 text-gray-900 dark:text-gray-100 focus:outline-none focus:ring-2 focus:ring-amber-500"
              />
            </div>

            <div className="flex justify-end gap-3">
              <button
                type="button"
                onClick={() => { setShowBreakGlassModal(false); setBreakGlassReason(''); }}
                className="px-4 py-2 text-xs font-medium text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-slate-700 rounded-lg transition-colors cursor-pointer"
              >
                ยกเลิก
              </button>
              <button
                type="button"
                disabled={isTogglingBg || !breakGlassReason.trim()}
                onClick={handleToggleBreakGlass}
                className="px-4 py-2 text-xs font-semibold bg-amber-600 hover:bg-amber-700 disabled:bg-amber-400 text-white rounded-lg transition-colors shadow-sm cursor-pointer"
              >
                {isTogglingBg ? 'กำลังดำเนินการ...' : 'ยืนยันการสลับโหมด'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
