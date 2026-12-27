'use client';

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { getMe, getAuthToken, logout as authLogout } from '@/lib/auth';
import AuditLogExplorer from '@/components/AuditLogExplorer';
import SystemBlueprintViewer from '@/components/SystemBlueprintViewer';

const ADMIN_ROLE_ID = 'f9826f7f-a8b9-4fe0-9d61-3047fbc101f0';

export default function AuditLogsPage() {
  const router = useRouter();
  const [roleKind, setRoleKind] = useState<'admin' | 'auditor' | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<'logs' | 'blueprint'>('logs');

  useEffect(() => {
    if (typeof window !== 'undefined') {
      const tabParam = new URLSearchParams(window.location.search).get('tab');
      if (tabParam === 'blueprint') {
        setActiveTab('blueprint');
      }
    }
    checkAccess();
  }, []);

  const checkAccess = async () => {
    const token = getAuthToken();
    if (!token) {
      router.push('/login');
      return;
    }

    try {
      const me = await getMe(token);
      const roleId = typeof me.role === 'object' ? me.role?.id : me.role;
      const roleName = typeof me.role === 'object' ? me.role?.name : '';

      if (roleId === ADMIN_ROLE_ID || roleName === 'Administrator') {
        setRoleKind('admin');
      } else if (roleId === 'auditor' || roleName === 'Auditor') {
        setRoleKind('auditor');
      } else {
        router.push('/');
        return;
      }
    } catch {
      router.push('/login');
      return;
    } finally {
      setIsLoading(false);
    }
  };

  if (isLoading || !roleKind) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-50 dark:bg-slate-900 text-gray-500">
        กำลังตรวจสอบสิทธิ์การเข้าถึง...
      </div>
    );
  }

  const isAdmin = roleKind === 'admin';

  return (
    <div className="min-h-screen bg-gray-50 dark:bg-slate-900">
      {/* Header */}
      <header className="no-print bg-white dark:bg-slate-800 border-b border-gray-200 dark:border-slate-700 sticky top-0 z-10 shadow-sm">
        <div className="max-w-7xl mx-auto px-4 py-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-4">
              <Link href="/" className="text-sm text-blue-600 hover:text-blue-700 dark:text-blue-400 font-medium">
                &larr; กลับหน้าหลัก
              </Link>
              <h1 className="text-2xl font-bold text-gray-900 dark:text-gray-100">
                🛡️ Security Audit Logs {!isAdmin && <span className="text-xs font-semibold px-2 py-0.5 rounded bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200 ml-2 align-middle">Read-Only</span>}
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

          {/* Navigation Tabs — Strict Admin-Only Settings Visibility (§17.1) */}
          <div className="flex gap-6 mt-4 border-t border-gray-100 dark:border-slate-700 pt-3 overflow-x-auto scrollbar-none">
            {isAdmin && (
              <Link
                href="/admin/users"
                className="text-sm font-medium text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200 pb-2 border-b-2 border-transparent whitespace-nowrap"
              >
                👥 ผู้ใช้งานในระบบ
              </Link>
            )}
            <Link
              href="/admin/login-logs"
              className="text-sm font-medium text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200 pb-2 border-b-2 border-transparent whitespace-nowrap"
            >
              📋 ประวัติการเข้าใช้งาน
            </Link>
            {isAdmin && (
              <Link
                href="/admin/announce"
                className="text-sm font-medium text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200 pb-2 border-b-2 border-transparent whitespace-nowrap"
              >
                📢 ประกาศระบบ
              </Link>
            )}
            <button
              type="button"
              onClick={() => setActiveTab('logs')}
              className={`text-sm pb-2 border-b-2 whitespace-nowrap cursor-pointer transition ${
                activeTab === 'logs'
                  ? 'font-semibold text-blue-600 dark:text-blue-400 border-blue-500'
                  : 'font-medium text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200 border-transparent'
              }`}
            >
              🛡️ Security Audit Logs
            </button>
            {!isAdmin && (
              <button
                type="button"
                onClick={() => setActiveTab('blueprint')}
                className={`text-sm pb-2 border-b-2 whitespace-nowrap cursor-pointer transition ${
                  activeTab === 'blueprint'
                    ? 'font-semibold text-blue-600 dark:text-blue-400 border-blue-500'
                    : 'font-medium text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200 border-transparent'
                }`}
              >
                📐 System Blueprint
              </button>
            )}
            {isAdmin && (
              <Link
                href="/admin/settings"
                className="text-sm font-medium text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200 pb-2 border-b-2 border-transparent whitespace-nowrap"
              >
                ⚙️ ตั้งค่าระบบ (Settings)
              </Link>
            )}
          </div>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-4 py-8">
        {activeTab === 'blueprint' && !isAdmin ? (
          <SystemBlueprintViewer />
        ) : (
          <section className="bg-white dark:bg-slate-800 rounded-2xl shadow-sm border border-slate-200 dark:border-slate-700 p-6">
            <div className="mb-5 pb-3 border-b border-gray-100 dark:border-slate-700">
              <h2 className="text-lg font-bold text-gray-900 dark:text-white">
                Audit Log Explorer (Windows-Aligned Event IDs — v2.20.0)
              </h2>
              <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
                ตรวจสอบประวัติความปลอดภัยทั้งหมดพร้อมตัวกรอง Event ID, Category, Severity, สถานะ และช่วงเวลา รวมถึงส่งออกเป็น CSV, JSON (ECS 8.11) และ CEF
              </p>
            </div>
            <AuditLogExplorer />
          </section>
        )}
      </main>
    </div>
  );
}
