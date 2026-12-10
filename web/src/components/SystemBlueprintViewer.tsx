'use client';

import React, { useEffect, useState, useMemo, useRef } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { admin, getAuthToken } from '@/lib/auth';

interface BlueprintSection {
  id: string;
  filename: string;
  title: string;
  content: string;
  updated_at: string;
  has_mermaid: boolean;
  line_count: number;
}

interface BlueprintData {
  app_code: string;
  app_name: string;
  framework_version: string;
  last_updated_at: string;
  sections: BlueprintSection[];
}

function MermaidBlock({ chart }: { chart: string }) {
  const [svg, setSvg] = useState<string>('');
  const [failed, setFailed] = useState<boolean>(false);
  const idRef = useRef(`mermaid-${Math.random().toString(36).slice(2, 10)}`);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const mermaid = (await import('mermaid')).default;
        const isDark =
          typeof document !== 'undefined' && document.documentElement.classList.contains('dark');
        mermaid.initialize({
          startOnLoad: false,
          theme: isDark ? 'dark' : 'default',
          securityLevel: 'loose',
        });
        const { svg: rendered } = await mermaid.render(idRef.current, chart);
        if (active) {
          setSvg(rendered);
          setFailed(false);
        }
      } catch {
        if (active) setFailed(true);
      }
    })();
    return () => {
      active = false;
    };
  }, [chart]);

  if (failed || !svg) {
    return (
      <pre className="p-4 rounded-xl bg-slate-900 text-slate-100 text-xs overflow-x-auto border border-slate-700 my-3">
        <code>{chart}</code>
      </pre>
    );
  }

  return (
    <div
      className="my-4 p-4 rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-700 overflow-x-auto flex justify-center"
      dangerouslySetInnerHTML={{ __html: svg }}
    />
  );
}

export default function SystemBlueprintViewer() {
  const [data, setData] = useState<BlueprintData | null>(null);
  const [activeId, setActiveId] = useState<string>('');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [loading, setLoading] = useState<boolean>(true);
  const [exporting, setExporting] = useState<boolean>(false);
  const [error, setError] = useState<string>('');

  useEffect(() => {
    const token = getAuthToken();
    if (!token) return;
    setLoading(true);
    setError('');
    admin
      .getSystemBlueprint(token)
      .then((res: BlueprintData) => {
        setData(res);
        if (res?.sections?.length > 0) {
          setActiveId(res.sections[0].id);
        }
      })
      .catch((err: any) => {
        setError(err.message || 'ไม่สามารถโหลด System Blueprint ได้');
      })
      .finally(() => setLoading(false));
  }, []);

  const filteredSections = useMemo(() => {
    if (!data?.sections) return [];
    const q = searchQuery.trim().toLowerCase();
    if (!q) return data.sections;
    return data.sections.filter(
      (s) =>
        s.title.toLowerCase().includes(q) ||
        s.filename.toLowerCase().includes(q) ||
        s.content.toLowerCase().includes(q),
    );
  }, [data, searchQuery]);

  const activeSection = useMemo(() => {
    if (!filteredSections.length) return null;
    return filteredSections.find((s) => s.id === activeId) || filteredSections[0];
  }, [filteredSections, activeId]);

  const handleExportMd = async () => {
    const token = getAuthToken();
    if (!token) return;
    setExporting(true);
    try {
      const { blob, filename } = await admin.exportSystemBlueprint(token);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err: any) {
      setError(err.message || 'ส่งออกไฟล์ไม่สำเร็จ');
    } finally {
      setExporting(false);
    }
  };

  const handlePrintPdf = () => {
    if (typeof window !== 'undefined') {
      window.print();
    }
  };

  if (loading) {
    return (
      <div className="bg-white dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-700 p-10 text-center text-sm text-gray-500 dark:text-gray-400">
        กำลังโหลดเอกสาร System Blueprint...
      </div>
    );
  }

  if (error) {
    return (
      <div className="bg-red-50 dark:bg-red-900/30 border-l-4 border-red-500 rounded-r-xl p-4 text-sm text-red-700 dark:text-red-300">
        {error}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Top Toolbar */}
      <div className="no-print bg-white dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-700 p-4 flex flex-col md:flex-row items-stretch md:items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <span className="text-lg">📐</span>
            <h2 className="text-base font-bold text-gray-900 dark:text-white">
              System Blueprint ({data?.app_name || 'WorkSync'})
            </h2>
            <span className="px-2 py-0.5 rounded-full text-[11px] font-mono bg-emerald-100 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300">
              CIAM v{data?.framework_version || '2.17.0'}
            </span>
          </div>
          <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
            เอกสารพิมพ์เขียวระบบ Docs-as-Code (ISO 27001 Zero-Secrets) • อัปเดตล่าสุด:{' '}
            {data?.last_updated_at
              ? new Date(data.last_updated_at).toLocaleString('th-TH')
              : '-'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="🔍 ค้นหาในเอกสาร..."
            className="px-3 py-1.5 text-xs border border-gray-300 dark:border-slate-600 rounded-lg bg-gray-50 dark:bg-slate-700 text-gray-900 dark:text-gray-100 focus:outline-none focus:ring-2 focus:ring-blue-500 min-w-[200px]"
          />
          <button
            type="button"
            onClick={handleExportMd}
            disabled={exporting}
            className="px-3.5 py-1.5 bg-blue-600 hover:bg-blue-700 disabled:bg-blue-400 text-white rounded-lg text-xs font-semibold transition cursor-pointer"
          >
            {exporting ? 'กำลังส่งออก...' : '⬇️ Export .md'}
          </button>
          <button
            type="button"
            onClick={handlePrintPdf}
            className="px-3.5 py-1.5 bg-slate-700 hover:bg-slate-600 text-white rounded-lg text-xs font-semibold transition cursor-pointer"
          >
            🖨️ พิมพ์ / Save PDF
          </button>
        </div>
      </div>

      {/* Main Grid: TOC Sidebar + Markdown/Mermaid Viewer */}
      <div className="grid grid-cols-1 lg:grid-cols-4 gap-5">
        {/* Table of Contents */}
        <aside className="no-print lg:col-span-1 bg-white dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-700 p-4 h-fit">
          <h3 className="text-xs font-bold uppercase tracking-wider text-gray-500 dark:text-gray-400 mb-3">
            สารบัญหมวดเอกสาร ({filteredSections.length})
          </h3>
          <nav className="space-y-1.5">
            {filteredSections.length === 0 ? (
              <p className="text-xs text-gray-400 py-3">ไม่พบหมวดที่ตรงกับคำค้นหา</p>
            ) : (
              filteredSections.map((sec) => {
                const isSelected = activeSection?.id === sec.id;
                return (
                  <button
                    key={sec.id}
                    type="button"
                    onClick={() => setActiveId(sec.id)}
                    className={`w-full text-left p-2.5 rounded-xl border transition cursor-pointer ${
                      isSelected
                        ? 'bg-blue-50 dark:bg-blue-950/40 border-blue-300 dark:border-blue-700 text-blue-700 dark:text-blue-300'
                        : 'bg-transparent border-transparent hover:bg-gray-50 dark:hover:bg-slate-700/40 text-gray-700 dark:text-gray-300'
                    }`}
                  >
                    <div className="text-xs font-bold line-clamp-2">{sec.title}</div>
                    <div className="flex items-center justify-between text-[10px] text-gray-400 mt-1">
                      <span className="font-mono">{sec.filename}</span>
                      <span>
                        {sec.has_mermaid ? '📊 ' : ''}
                        {sec.line_count} lines
                      </span>
                    </div>
                  </button>
                );
              })
            )}
          </nav>
        </aside>

        {/* Document Content */}
        <article className="lg:col-span-3 bg-white dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-700 p-6 sm:p-8 overflow-hidden">
          {!activeSection ? (
            <div className="text-center text-sm text-gray-400 py-12">
              ไม่พบเนื้อหาเอกสารที่ตรงกับเงื่อนไขการค้นหา
            </div>
          ) : (
            <div>
              <div className="flex flex-wrap items-center justify-between gap-2 pb-4 mb-6 border-b border-gray-100 dark:border-slate-700">
                <span className="font-mono text-xs px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-700 text-slate-700 dark:text-slate-300">
                  docs/blueprint/{activeSection.filename}
                </span>
                <span className="text-xs text-gray-400">
                  อัปเดตเมื่อ: {new Date(activeSection.updated_at).toLocaleString('th-TH')}
                </span>
              </div>

              <div className="prose prose-sm dark:prose-invert max-w-none space-y-3 text-gray-800 dark:text-gray-200 leading-relaxed">
                <ReactMarkdown
                  remarkPlugins={[remarkGfm]}
                  components={{
                    h1: ({ children }) => (
                      <h1 className="text-xl font-bold text-gray-900 dark:text-white mt-2 mb-4 pb-2 border-b border-gray-200 dark:border-slate-700">
                        {children}
                      </h1>
                    ),
                    h2: ({ children }) => (
                      <h2 className="text-base font-bold text-gray-900 dark:text-white mt-6 mb-3">
                        {children}
                      </h2>
                    ),
                    h3: ({ children }) => (
                      <h3 className="text-sm font-bold text-gray-800 dark:text-gray-100 mt-4 mb-2">
                        {children}
                      </h3>
                    ),
                    table: ({ children }) => (
                      <div className="overflow-x-auto my-4 rounded-xl border border-gray-200 dark:border-slate-700">
                        <table className="w-full text-xs text-left">{children}</table>
                      </div>
                    ),
                    thead: ({ children }) => (
                      <thead className="bg-gray-50 dark:bg-slate-700/60 text-gray-700 dark:text-gray-200">
                        {children}
                      </thead>
                    ),
                    th: ({ children }) => (
                      <th className="px-3 py-2 font-semibold border-b border-gray-200 dark:border-slate-700">
                        {children}
                      </th>
                    ),
                    td: ({ children }) => (
                      <td className="px-3 py-2 border-b border-gray-100 dark:border-slate-700/50 align-top">
                        {children}
                      </td>
                    ),
                    ul: ({ children }) => (
                      <ul className="list-disc pl-5 space-y-1 text-xs sm:text-sm">{children}</ul>
                    ),
                    ol: ({ children }) => (
                      <ol className="list-decimal pl-5 space-y-1 text-xs sm:text-sm">{children}</ol>
                    ),
                    p: ({ children }) => (
                      <p className="text-xs sm:text-sm leading-relaxed">{children}</p>
                    ),
                    blockquote: ({ children }) => (
                      <blockquote className="border-l-4 border-blue-500 pl-3 py-1 my-3 bg-blue-50/50 dark:bg-blue-950/20 rounded-r-lg text-xs">
                        {children}
                      </blockquote>
                    ),
                    code: ({ className, children }) => {
                      const match = /language-(\w+)/.exec(className || '');
                      const codeText = String(children || '').replace(/\n$/, '');
                      if (match?.[1]?.toLowerCase() === 'mermaid') {
                        return <MermaidBlock chart={codeText} />;
                      }
                      const isBlock = Boolean(match) || codeText.includes('\n');
                      if (isBlock) {
                        return (
                          <pre className="p-3.5 rounded-xl bg-slate-900 text-slate-100 text-xs overflow-x-auto border border-slate-700 my-3">
                            <code>{codeText}</code>
                          </pre>
                        );
                      }
                      return (
                        <code className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-700 text-blue-700 dark:text-blue-300 font-mono text-[11px]">
                          {children}
                        </code>
                      );
                    },
                  }}
                >
                  {activeSection.content}
                </ReactMarkdown>
              </div>
            </div>
          )}
        </article>
      </div>
    </div>
  );
}
