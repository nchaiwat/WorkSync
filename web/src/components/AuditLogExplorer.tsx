'use client';

import React, { useState, useEffect, useCallback } from 'react';
import { getAuthToken, admin } from '@/lib/auth';

export interface AuditLogRow {
  id: number;
  category: string;
  action: string;
  eventId?: number | null;
  event_id?: number | null;
  severity?: string;
  status: string;
  ipAddress?: string;
  ip_address?: string;
  message: string;
  details?: string | null;
  recordsCount?: number;
  records_count?: number;
  durationMs?: number;
  duration_ms?: number;
  triggeredBy?: string;
  triggered_by?: string;
  createdAt?: string;
  created_at?: string;
}

const EVENT_ID_OPTIONS: { value: string; label: string }[] = [
  { value: '', label: 'ทุก Event ID' },
  { value: '4624', label: '4624 — เข้าสู่ระบบสำเร็จ (Local/AD/PIN)' },
  { value: '4625', label: '4625 — เข้าสู่ระบบล้มเหลว / ถูกปฏิเสธ' },
  { value: '4634', label: '4634 — ออกจากระบบ (Manual Logout)' },
  { value: '4647', label: '4647 — ตัดเซสชันอัตโนมัติ (Idle Timeout)' },
  { value: '4648', label: '4648 — ยืนยันตัวตนข้ามระบบ (SSO/OIDC)' },
  { value: '4719', label: '4719 — แก้ไขการตั้งค่าระบบ / นโยบาย' },
  { value: '4720', label: '4720 — สร้างบัญชีผู้ใช้ / Provisioning' },
  { value: '4722', label: '4722 — เปิดใช้งานบัญชีผู้ใช้' },
  { value: '4723', label: '4723 — ผู้ใช้เปลี่ยนรหัสผ่านเอง' },
  { value: '4724', label: '4724 — ผู้ดูแลรีเซ็ตรหัสผ่าน' },
  { value: '4725', label: '4725 — ปิดใช้งาน / ระงับสิทธิ์บัญชี' },
  { value: '4726', label: '4726 — ลบบัญชีผู้ใช้' },
  { value: '4728', label: '4728 — เปลี่ยนบทบาท / สิทธิ์ผู้ดูแล' },
  { value: '4738', label: '4738 — แก้ไขโปรไฟล์ผู้ใช้' },
  { value: '4740', label: '4740 — ล็อกบัญชี / บล็อกบอท & Rate Limit' },
  { value: '5105', label: '5105 — เปิดดู System Blueprint' },
  { value: '5501', label: '5501 — ส่ง Daily Email Digest' },
  { value: '5502', label: '5502 — ส่งแจ้งเตือน / ประกาศ Telegram' },
  { value: '5601', label: '5601 — Break-Glass ฉุกเฉิน' },
  { value: '5602', label: '5602 — ส่งออกข้อมูล / รายงาน' },
  { value: '5603', label: '5603 — เหตุการณ์ทั่วไปในระบบ' },
];

const CATEGORY_OPTIONS: { value: string; label: string }[] = [
  { value: '', label: 'ทุกหมวดหมู่' },
  { value: 'ciam_sso', label: 'ciam_sso' },
  { value: 'auth_local', label: 'auth_local' },
  { value: 'identity', label: 'identity' },
  { value: 'security_break_glass', label: 'security_break_glass' },
  { value: 'security_bot', label: 'security_bot' },
  { value: 'security_pin', label: 'security_pin' },
  { value: 'security_password', label: 'security_password' },
  { value: 'system_setting', label: 'system_setting' },
  { value: 'system_blueprint', label: 'system_blueprint' },
  { value: 'system_alert', label: 'system_alert' },
  { value: 'audit_logs', label: 'audit_logs' },
];

const SEVERITY_BADGE: Record<string, string> = {
  CRITICAL: 'bg-rose-100 text-rose-800 border-rose-300 dark:bg-rose-950/60 dark:text-rose-300 dark:border-rose-800',
  HIGH: 'bg-orange-100 text-orange-800 border-orange-300 dark:bg-orange-950/60 dark:text-orange-300 dark:border-orange-800',
  MEDIUM: 'bg-amber-100 text-amber-800 border-amber-300 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800',
  LOW: 'bg-sky-100 text-sky-800 border-sky-300 dark:bg-sky-950/60 dark:text-sky-300 dark:border-sky-800',
  INFO: 'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-700/70 dark:text-slate-200 dark:border-slate-600',
};

const STATUS_BADGE: Record<string, string> = {
  success: 'bg-green-100 text-green-700 dark:bg-green-950/40 dark:text-green-400',
  failed: 'bg-red-100 text-red-700 dark:bg-red-950/40 dark:text-red-400',
  warning: 'bg-amber-100 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300',
  info: 'bg-blue-100 text-blue-700 dark:bg-blue-950/40 dark:text-blue-400',
};

function formatJsonDetails(raw?: string | null): string {
  if (!raw) return '— ไม่มีข้อมูลรายละเอียดเพิ่มเติม —';
  try {
    return JSON.stringify(JSON.parse(raw), null, 2);
  } catch {
    return raw;
  }
}

interface AuditLogExplorerProps {
  compact?: boolean;
  refreshSignal?: number;
}

export default function AuditLogExplorer({ compact = false, refreshSignal = 0 }: AuditLogExplorerProps) {
  const [logs, setLogs] = useState<AuditLogRow[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [exporting, setExporting] = useState<'csv' | 'json' | 'cef' | null>(null);
  const [expandedId, setExpandedId] = useState<number | null>(null);

  const [search, setSearch] = useState('');
  const [eventId, setEventId] = useState('');
  const [category, setCategory] = useState('');
  const [severity, setSeverity] = useState('');
  const [status, setStatus] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [offset, setOffset] = useState(0);

  const pageSize = compact ? 25 : 50;

  const fetchLogs = useCallback(async () => {
    const token = getAuthToken();
    if (!token) return;
    setLoading(true);
    setError('');
    try {
      const res = await admin.getAuditLogs(token, {
        category: category || undefined,
        event_id: eventId || undefined,
        severity: severity || undefined,
        status: status || undefined,
        search: search.trim() || undefined,
        date_from: dateFrom || undefined,
        date_to: dateTo || undefined,
        limit: pageSize,
        offset,
      });
      setLogs(res?.data || []);
      setTotal(res?.meta?.total ?? (res?.data?.length || 0));
    } catch (err: any) {
      setError(err.message || 'ไม่สามารถโหลดข้อมูล Audit Logs ได้');
      setLogs([]);
    } finally {
      setLoading(false);
    }
  }, [category, eventId, severity, status, search, dateFrom, dateTo, offset, pageSize]);

  useEffect(() => {
    void fetchLogs();
  }, [fetchLogs, refreshSignal]);

  const handleExport = async (format: 'csv' | 'json' | 'cef') => {
    const token = getAuthToken();
    if (!token) return;
    setExporting(format);
    setError('');
    try {
      const { blob, filename } = await admin.exportAuditLogs(token, format, {
        category: category || undefined,
        event_id: eventId || undefined,
        severity: severity || undefined,
        status: status || undefined,
        search: search.trim() || undefined,
        date_from: dateFrom || undefined,
        date_to: dateTo || undefined,
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      void fetchLogs();
    } catch (err: any) {
      setError(err.message || 'ไม่สามารถส่งออกไฟล์ Audit Logs ได้');
    } finally {
      setExporting(null);
    }
  };

  const resetFilters = () => {
    setSearch('');
    setEventId('');
    setCategory('');
    setSeverity('');
    setStatus('');
    setDateFrom('');
    setDateTo('');
    setOffset(0);
  };

  const currentPage = Math.floor(offset / pageSize) + 1;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  return (
    <div className="space-y-4">
      {/* Toolbar & Export */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="text-xs text-gray-500 dark:text-gray-400">
          พบทั้งหมด <strong className="text-gray-900 dark:text-white">{total.toLocaleString('th-TH')}</strong> รายการ
          {' · '}คลิกที่แถวเพื่อขยายดูรายละเอียด JSON (Expandable Drawer)
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => handleExport('csv')}
            disabled={exporting !== null}
            className="px-3 py-1.5 text-xs font-semibold rounded-lg border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 disabled:opacity-50 cursor-pointer"
          >
            {exporting === 'csv' ? 'กำลังส่งออก...' : 'Export CSV'}
          </button>
          <button
            type="button"
            onClick={() => handleExport('json')}
            disabled={exporting !== null}
            className="px-3 py-1.5 text-xs font-semibold rounded-lg border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 hover:bg-blue-100 disabled:opacity-50 cursor-pointer"
          >
            {exporting === 'json' ? 'กำลังส่งออก...' : 'Export JSON (ECS)'}
          </button>
          <button
            type="button"
            onClick={() => handleExport('cef')}
            disabled={exporting !== null}
            className="px-3 py-1.5 text-xs font-semibold rounded-lg border border-purple-200 dark:border-purple-800 bg-purple-50 dark:bg-purple-950/40 text-purple-700 dark:text-purple-300 hover:bg-purple-100 disabled:opacity-50 cursor-pointer"
          >
            {exporting === 'cef' ? 'กำลังส่งออก...' : 'Export CEF'}
          </button>
          <button
            type="button"
            onClick={() => void fetchLogs()}
            disabled={loading}
            className="px-3 py-1.5 text-xs font-semibold rounded-lg border border-gray-300 dark:border-slate-600 bg-white dark:bg-slate-700 text-gray-700 dark:text-gray-200 hover:bg-gray-50 disabled:opacity-50 cursor-pointer"
          >
            {loading ? 'กำลังโหลด...' : 'รีเฟรช'}
          </button>
        </div>
      </div>

      {/* Filters Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 bg-slate-50/80 dark:bg-slate-900/50 p-3 rounded-xl border border-slate-200 dark:border-slate-700">
        <input
          type="text"
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setOffset(0);
          }}
          placeholder="ค้นหาข้อความ / Action / IP / ผู้ใช้..."
          className="px-3 py-1.5 text-xs border border-gray-300 dark:border-slate-600 rounded-lg bg-white dark:bg-slate-800 text-gray-900 dark:text-gray-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
        />
        <select
          value={eventId}
          onChange={(e) => {
            setEventId(e.target.value);
            setOffset(0);
          }}
          className="px-3 py-1.5 text-xs border border-gray-300 dark:border-slate-600 rounded-lg bg-white dark:bg-slate-800 text-gray-900 dark:text-gray-100 focus:outline-none"
        >
          {EVENT_ID_OPTIONS.map((opt) => (
            <option key={opt.value || 'all'} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>
        <select
          value={category}
          onChange={(e) => {
            setCategory(e.target.value);
            setOffset(0);
          }}
          className="px-3 py-1.5 text-xs border border-gray-300 dark:border-slate-600 rounded-lg bg-white dark:bg-slate-800 text-gray-900 dark:text-gray-100 focus:outline-none"
        >
          {CATEGORY_OPTIONS.map((opt) => (
            <option key={opt.value || 'all'} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>
        <select
          value={severity}
          onChange={(e) => {
            setSeverity(e.target.value);
            setOffset(0);
          }}
          className="px-3 py-1.5 text-xs border border-gray-300 dark:border-slate-600 rounded-lg bg-white dark:bg-slate-800 text-gray-900 dark:text-gray-100 focus:outline-none"
        >
          <option value="">ทุก Severity</option>
          <option value="CRITICAL">CRITICAL</option>
          <option value="HIGH">HIGH</option>
          <option value="MEDIUM">MEDIUM</option>
          <option value="LOW">LOW</option>
          <option value="INFO">INFO</option>
        </select>
        <select
          value={status}
          onChange={(e) => {
            setStatus(e.target.value);
            setOffset(0);
          }}
          className="px-3 py-1.5 text-xs border border-gray-300 dark:border-slate-600 rounded-lg bg-white dark:bg-slate-800 text-gray-900 dark:text-gray-100 focus:outline-none"
        >
          <option value="">ทุกสถานะ</option>
          <option value="success">success</option>
          <option value="failed">failed</option>
          <option value="warning">warning</option>
          <option value="info">info</option>
        </select>
        <input
          type="date"
          value={dateFrom}
          onChange={(e) => {
            setDateFrom(e.target.value);
            setOffset(0);
          }}
          className="px-3 py-1.5 text-xs border border-gray-300 dark:border-slate-600 rounded-lg bg-white dark:bg-slate-800 text-gray-900 dark:text-gray-100 focus:outline-none"
          title="ตั้งแต่วันที่"
        />
        <input
          type="date"
          value={dateTo}
          onChange={(e) => {
            setDateTo(e.target.value);
            setOffset(0);
          }}
          className="px-3 py-1.5 text-xs border border-gray-300 dark:border-slate-600 rounded-lg bg-white dark:bg-slate-800 text-gray-900 dark:text-gray-100 focus:outline-none"
          title="ถึงวันที่"
        />
        <button
          type="button"
          onClick={resetFilters}
          className="px-3 py-1.5 text-xs font-medium rounded-lg border border-gray-300 dark:border-slate-600 bg-white dark:bg-slate-800 text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-slate-700 cursor-pointer"
        >
          ล้างตัวกรอง
        </button>
      </div>

      {error && (
        <div className="p-3 bg-red-50 dark:bg-red-900/30 border border-red-200 dark:border-red-800 rounded-xl text-xs text-red-700 dark:text-red-300">
          {error}
        </div>
      )}

      {/* Expandable Table */}
      <div className="overflow-x-auto border border-gray-200 dark:border-slate-700 rounded-xl">
        <table className="w-full text-left text-xs">
          <thead className="bg-gray-50 dark:bg-slate-700/50 text-gray-600 dark:text-gray-300 font-semibold border-b border-gray-200 dark:border-slate-700">
            <tr>
              <th className="py-2.5 px-2 w-7"></th>
              <th className="py-2.5 px-3 whitespace-nowrap">เวลา (Timestamp)</th>
              <th className="py-2.5 px-2 whitespace-nowrap">Event ID</th>
              <th className="py-2.5 px-2 whitespace-nowrap">Severity</th>
              <th className="py-2.5 px-2 whitespace-nowrap">หมวดหมู่</th>
              <th className="py-2.5 px-2 whitespace-nowrap">Action</th>
              <th className="py-2.5 px-2 whitespace-nowrap">สถานะ</th>
              <th className="py-2.5 px-2 whitespace-nowrap">Client IP</th>
              <th className="py-2.5 px-3">ข้อความ</th>
              <th className="py-2.5 px-3 whitespace-nowrap">ดำเนินการโดย</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100 dark:divide-slate-700/60 bg-white dark:bg-slate-800">
            {logs.length === 0 ? (
              <tr>
                <td colSpan={10} className="py-10 text-center text-gray-400">
                  {loading ? 'กำลังโหลดข้อมูล Audit Logs...' : 'ไม่พบบันทึก Transaction Logs ตามเงื่อนไขที่เลือก'}
                </td>
              </tr>
            ) : (
              logs.map((log) => {
                const isExpanded = expandedId === log.id;
                const logTs = log.createdAt || log.created_at;
                const logIp = log.ipAddress || log.ip_address || '127.0.0.1 (SYSTEM)';
                const logActor = log.triggeredBy || log.triggered_by || '-';
                const logEventId = log.eventId ?? log.event_id;
                const logSeverity = String(log.severity || 'INFO').toUpperCase();
                const sevClass = SEVERITY_BADGE[logSeverity] || SEVERITY_BADGE.INFO;
                const statusClass = STATUS_BADGE[log.status] || STATUS_BADGE.info;

                return (
                  <React.Fragment key={log.id}>
                    <tr
                      onClick={() => setExpandedId(isExpanded ? null : log.id)}
                      className={`cursor-pointer transition-colors ${
                        isExpanded
                          ? 'bg-blue-50/60 dark:bg-blue-950/30'
                          : 'hover:bg-gray-50/80 dark:hover:bg-slate-700/30'
                      }`}
                    >
                      <td className="py-2.5 px-2 text-center text-gray-400 select-none">
                        {isExpanded ? '▾' : '▸'}
                      </td>
                      <td className="py-2.5 px-3 text-gray-500 dark:text-gray-400 whitespace-nowrap font-mono text-[11px]">
                        {logTs ? new Date(logTs).toLocaleString('th-TH', { timeZone: 'Asia/Bangkok' }) : '-'}
                      </td>
                      <td className="py-2.5 px-2 whitespace-nowrap">
                        <span className="px-1.5 py-0.5 rounded bg-indigo-50 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 font-mono text-[10px] font-bold">
                          {logEventId ? `#${logEventId}` : '#5603'}
                        </span>
                      </td>
                      <td className="py-2.5 px-2 whitespace-nowrap">
                        <span className={`px-1.5 py-0.5 rounded border font-mono text-[10px] font-bold ${sevClass}`}>
                          {logSeverity}
                        </span>
                      </td>
                      <td className="py-2.5 px-2 whitespace-nowrap">
                        <span className="px-2 py-0.5 rounded bg-gray-100 dark:bg-slate-700 text-gray-700 dark:text-gray-300 font-mono text-[10px]">
                          {log.category}
                        </span>
                      </td>
                      <td className="py-2.5 px-2 font-medium text-gray-800 dark:text-gray-200 font-mono text-[11px] whitespace-nowrap">
                        {log.action}
                      </td>
                      <td className="py-2.5 px-2 whitespace-nowrap">
                        <span className={`px-2 py-0.5 rounded text-[10px] font-semibold uppercase ${statusClass}`}>
                          {log.status}
                        </span>
                      </td>
                      <td className="py-2.5 px-2 font-mono text-[11px] text-slate-600 dark:text-slate-300 whitespace-nowrap">
                        {logIp}
                      </td>
                      <td className="py-2.5 px-3 text-gray-700 dark:text-gray-300 max-w-xs truncate" title={log.message}>
                        {log.message}
                      </td>
                      <td className="py-2.5 px-3 font-mono text-[11px] text-gray-500 dark:text-gray-400 whitespace-nowrap">
                        {logActor}
                      </td>
                    </tr>
                    {isExpanded && (
                      <tr className="bg-slate-50 dark:bg-slate-900/70">
                        <td colSpan={10} className="px-6 py-4 border-b border-gray-200 dark:border-slate-700">
                          <div className="space-y-3 text-xs">
                            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 font-mono text-[11px]">
                              <div>
                                <span className="text-gray-400 block">External Event ID</span>
                                <span className="text-gray-800 dark:text-gray-200 font-semibold">
                                  worksync-tx-{log.id}
                                </span>
                              </div>
                              <div>
                                <span className="text-gray-400 block">Records Count</span>
                                <span className="text-gray-800 dark:text-gray-200 font-semibold">
                                  {log.recordsCount ?? log.records_count ?? 0}
                                </span>
                              </div>
                              <div>
                                <span className="text-gray-400 block">Duration (ms)</span>
                                <span className="text-gray-800 dark:text-gray-200 font-semibold">
                                  {log.durationMs ?? log.duration_ms ?? 0} ms
                                </span>
                              </div>
                              <div>
                                <span className="text-gray-400 block">ISO Timestamp (UTC)</span>
                                <span className="text-gray-800 dark:text-gray-200 font-semibold">
                                  {logTs ? new Date(logTs).toISOString() : '-'}
                                </span>
                              </div>
                            </div>
                            <div>
                              <span className="text-gray-400 font-semibold block mb-1">ข้อความเต็ม (Message)</span>
                              <div className="p-2.5 rounded-lg bg-white dark:bg-slate-800 border border-gray-200 dark:border-slate-700 text-gray-800 dark:text-gray-200">
                                {log.message}
                              </div>
                            </div>
                            <div>
                              <span className="text-gray-400 font-semibold block mb-1">รายละเอียด (Details JSON — Redacted)</span>
                              <pre className="p-3 rounded-lg bg-slate-900 text-emerald-300 font-mono text-[11px] overflow-x-auto max-h-64">
                                {formatJsonDetails(log.details)}
                              </pre>
                            </div>
                          </div>
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* Pagination */}
      <div className="flex items-center justify-between text-xs text-gray-500 dark:text-gray-400 pt-1">
        <div>
          หน้า <strong>{currentPage}</strong> จาก <strong>{totalPages}</strong> (ทั้งหมด {total.toLocaleString('th-TH')} รายการ)
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={offset === 0 || loading}
            onClick={() => setOffset(Math.max(0, offset - pageSize))}
            className="px-3 py-1 rounded-lg border border-gray-300 dark:border-slate-600 bg-white dark:bg-slate-800 disabled:opacity-40 cursor-pointer"
          >
            &larr; ก่อนหน้า
          </button>
          <button
            type="button"
            disabled={offset + pageSize >= total || loading}
            onClick={() => setOffset(offset + pageSize)}
            className="px-3 py-1 rounded-lg border border-gray-300 dark:border-slate-600 bg-white dark:bg-slate-800 disabled:opacity-40 cursor-pointer"
          >
            ถัดไป &rarr;
          </button>
        </div>
      </div>
    </div>
  );
}
