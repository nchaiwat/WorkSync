'use client';

import { useState, useEffect, useMemo, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import TeamDashboard from '@/components/TeamDashboard';
import DashboardView from '@/components/DashboardView';
import KanbanView from '@/components/KanbanView';
import CalendarView from '@/components/CalendarView';
import GanttView from '@/components/GanttView';
import CommandPalette from '@/components/CommandPalette';
import NotificationCenter from '@/components/NotificationCenter';
import Link from 'next/link';
import { api } from '@/lib/api';
import { getAuthToken, getAuthUsername, logout as authLogout, getMe, formatUserDisplayName, admin } from '@/lib/auth';
import type { Task, TeamMember, User } from '@/types';
import { DEPARTMENTS } from '@/types';
import UserDisplay from '@/components/UserDisplay';
import ThemeToggle from '@/components/ThemeToggle';
import { isCurrentUserMatch, isSamePerson } from '@/lib/userMatch';
import * as XLSX from 'xlsx';

export default function Home() {
  const router = useRouter();
  const [tasks, setTasks] = useState<Task[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  // Tab filter: 'dash' | 'my_tasks' | 'assigned_by_me' | 'involved_tasks' | 'roadmap'
  const [filter, setFilter] = useState<'dash' | 'my_tasks' | 'assigned_by_me' | 'involved_tasks' | 'roadmap'>('dash');
  // View mode for tasks: 'members' | 'kanban' | 'calendar'
  const [viewMode, setViewMode] = useState<'members' | 'kanban' | 'calendar'>('members');
  const [isCommandPaletteOpen, setIsCommandPaletteOpen] = useState(false);
  const [selectedProject, setSelectedProject] = useState<string>('all');

  useEffect(() => {
    if (typeof window !== 'undefined') {
      const saved = sessionStorage.getItem('worksync_tab_filter');
      if (saved === 'my_tasks' || saved === 'involved_tasks' || saved === 'assigned_by_me' || saved === 'dash' || saved === 'roadmap') {
        setFilter(saved as any);
      }
    }
  }, []);
  const [isLoggedIn, setIsLoggedIn] = useState(false);
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [userName, setUserName] = useState('');
  const [users, setUsers] = useState<User[]>([]);
  
  // UI States
  const [showUserDropdown, setShowUserDropdown] = useState(false);
  const [isPinModalOpen, setIsPinModalOpen] = useState(false);
  const [unfilteredTasks, setUnfilteredTasks] = useState<Task[]>([]);
  
  // PIN Setup States
  const [setupPin, setSetupPin] = useState('');
  const [isSavingPin, setIsSavingPin] = useState(false);
  const [pinError, setPinError] = useState('');
  const [pinSuccess, setPinSuccess] = useState('');

  // Edit Profile States
  const [isProfileModalOpen, setIsProfileModalOpen] = useState(false);
  const [profileData, setProfileData] = useState({
    firstName: '',
    lastName: '',
    nickname: '',
    email: '',
    telegramId: '',
    department: '',
    password: '',
    emailDigestEnabled: false,
    emailDigestTime: '08:30',
    emailDigestTypes: ['my_tasks', 'involved_tasks', 'assigned_by_me'] as string[],
  });
  const [profileAvatarFile, setProfileAvatarFile] = useState<File | null>(null);
  const [profileAvatarPreview, setProfileAvatarPreview] = useState<string>('');
  const [isSavingProfile, setIsSavingProfile] = useState(false);
  const [profileError, setProfileError] = useState('');
  const [profileSuccess, setProfileSuccess] = useState('');

  const handleOpenProfileModal = () => {
    if (!currentUser) return;
    setProfileData({
      firstName: currentUser.first_name || '',
      lastName: currentUser.last_name || '',
      nickname: currentUser.nickname || '',
      email: currentUser.email || '',
      telegramId: currentUser.telegram_id || '',
      department: currentUser.department || '',
      password: '',
      emailDigestEnabled: Boolean(currentUser.email_digest_enabled),
      emailDigestTime: currentUser.email_digest_time || '08:30',
      emailDigestTypes: Array.isArray(currentUser.email_digest_types)
        ? currentUser.email_digest_types
        : ['my_tasks', 'involved_tasks', 'assigned_by_me'],
    });
    setProfileAvatarFile(null);
    setProfileAvatarPreview(currentUser.avatar_url || '');
    setProfileError('');
    setProfileSuccess('');
    setIsProfileModalOpen(true);
  };

  const handleSaveProfile = async () => {
    if (!currentUser) return;
    setIsSavingProfile(true);
    setProfileError('');
    setProfileSuccess('');

    try {
      // 1. Update text fields
      const updates: any = {
        first_name: profileData.firstName,
        last_name: profileData.lastName,
        nickname: profileData.nickname,
        email: profileData.email,
        telegram_id: profileData.telegramId,
        department: profileData.department,
        email_digest_enabled: profileData.emailDigestEnabled,
        email_digest_time: profileData.emailDigestTime,
        email_digest_types: profileData.emailDigestTypes,
      };
      
      if (profileData.password) {
        if (!currentUser.is_ad_auth) {
          const pwd = profileData.password.trim();
          const uname = (currentUser.username || '').trim().toLowerCase();
          if (pwd.length < 8 || pwd.length > 16) {
            throw new Error('รหัสผ่านใหม่ต้องมีความยาวระหว่าง 8 ถึง 16 ตัวอักษร');
          }
          if (!/[A-Z]/.test(pwd)) {
            throw new Error('รหัสผ่านต้องมีตัวอักษรพิมพ์ใหญ่ (A-Z) อย่างน้อย 1 ตัว');
          }
          if (!/[a-z]/.test(pwd)) {
            throw new Error('รหัสผ่านต้องมีตัวอักษรพิมพ์เล็ก (a-z) อย่างน้อย 1 ตัว');
          }
          if (!/[0-9]/.test(pwd)) {
            throw new Error('รหัสผ่านต้องมีตัวเลข (0-9) อย่างน้อย 1 ตัว');
          }
          if (!/[!@#$%^&*()_+\-=\[\]{}|;:,.<>?/~`]/.test(pwd)) {
            throw new Error('รหัสผ่านต้องมีอักขระพิเศษ (!@#$%^&*...) อย่างน้อย 1 ตัว');
          }
          if (uname.length >= 3 && pwd.toLowerCase().includes(uname)) {
            throw new Error('รหัสผ่านต้องไม่มีชื่อผู้ใช้ (Username) ปะปนอยู่');
          }
        }
        updates.password = profileData.password;
      }

      const updatedUser = await api.updateUser(currentUser.id, updates);

      // 2. Upload avatar if selected
      let finalAvatarUrl = updatedUser.avatar_url;
      if (profileAvatarFile) {
        const uploadRes = await api.uploadAvatar(currentUser.id, profileAvatarFile);
        finalAvatarUrl = uploadRes.avatar_url;
      }

      // Update current user state with all new data
      setCurrentUser({
        ...updatedUser,
        avatar_url: finalAvatarUrl,
      });

      // Update displayName
      setUserName(formatUserDisplayName({
        ...updatedUser,
        avatar_url: finalAvatarUrl,
      }));

      // Reload users list to update dashboard immediately
      const usersList = await api.getUsers();
      setUsers(usersList);

      setProfileSuccess('บันทึกโปรไฟล์สำเร็จแล้ว!');
      setTimeout(() => {
        setIsProfileModalOpen(false);
      }, 1500);
    } catch (err: any) {
      setProfileError(err.message || 'บันทึกข้อมูลไม่สำเร็จ');
    } finally {
      setIsSavingProfile(false);
    }
  };

  useEffect(() => {
    const token = getAuthToken();
    const username = getAuthUsername();
    if (!token || !username) {
      router.push('/login');
      return;
    }
    setIsLoggedIn(true);
    getMe(token)
      .then((user) => {
        setCurrentUser(user);
        setUserName(formatUserDisplayName(user));
        
        // Redirect Admin to User Management Page
        const ADMIN_ROLE_ID = 'f9826f7f-a8b9-4fe0-9d61-3047fbc101f0';
        const roleId = typeof user.role === 'object' ? user.role?.id : user.role;
        if (roleId === ADMIN_ROLE_ID) {
          router.push('/admin/users');
        }
      })
      .catch(() => {
        document.cookie = 'directus_token=; path=/; max-age=0';
        document.cookie = 'directus_refresh=; path=/; max-age=0';
        document.cookie = 'directus_username=; path=/; max-age=0';
        router.push('/login');
      });

    api.getUsers().then(setUsers).catch(console.error);
  }, []);

  useEffect(() => {
    const closeDropdown = () => setShowUserDropdown(false);
    if (showUserDropdown) {
      window.addEventListener('click', closeDropdown);
    }
    return () => window.removeEventListener('click', closeDropdown);
  }, [showUserDropdown]);

  useEffect(() => {
    // Wait until currentUser is resolved before loading tasks
    // This prevents showing empty results while getMe() is still in-flight
    if (!currentUser) return;
    loadTasks();
  }, [currentUser, filter]);

  const loadTasks = useCallback(async () => {
    if (!currentUser) return; // safety guard
    setIsLoading(true);       // reset spinner on every reload
    try {
      const result = await api.getTasks();
      
      const formattedName = formatUserDisplayName(currentUser);
      const isUserMatch = (taskField: string | null | undefined) => {
        if (!taskField) return false;
        if (taskField === formattedName) return true;
        if (currentUser.first_name && taskField.includes(`(${currentUser.first_name})`)) return true;
        if (currentUser.username && taskField.includes(`(${currentUser.username})`)) return true;
        if (taskField === currentUser.first_name || taskField === currentUser.username) return true;
        return false;
      };

       // SECURITY: Users should only ever see tasks they created OR are related to.
       const allRelatedTasks = result.data.filter(
         (t) =>
           !t.is_archived &&
           (t.creator_id === currentUser?.id ||
           isCurrentUserMatch(t.created_by_name, currentUser) ||
           isCurrentUserMatch(t.assignee, currentUser) ||
           isCurrentUserMatch(t.manager, currentUser) ||
           (t.collaborators && t.collaborators.some(col => isCurrentUserMatch(col, currentUser))))
       );
 
       setUnfilteredTasks(allRelatedTasks);

      // Auto-archive Done tasks (hide if status is 'done' and updated_at/created_at is older than 7 days)
      const activeTasks = allRelatedTasks.filter((t) => {
        if (t.status !== 'done') return true;
        const lastUpdate = new Date(t.updated_at || t.created_at);
        const sevenDaysAgo = new Date();
        sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7);
        return lastUpdate >= sevenDaysAgo;
      });

      if (filter === 'dash') {
        // Dashboard shows all active related tasks
        setTasks(activeTasks);
      } else if (filter === 'my_tasks') {
        // "งานของฉัน" (My Tasks) shows tasks where I am the assignee
        const filtered = activeTasks.filter((t) => isCurrentUserMatch(t.assignee, currentUser));
        setTasks(filtered);
      } else if (filter === 'assigned_by_me') {
        // "งานที่ฉันมอบหมาย" (Assigned by Me): ONLY tasks where currentUser created and assigned to someone else.
        // Subordinates choosing currentUser as manager are NOT assigned by me!
        const filtered = activeTasks.filter(
          (t) =>
            !isCurrentUserMatch(t.assignee, currentUser) &&
            Boolean(t.assignee && t.assignee.trim()) &&
            (t.creator_id === currentUser?.id || isCurrentUserMatch(t.created_by_name, currentUser))
        );
        setTasks(filtered);
      } else if (filter === 'roadmap') {
        // Roadmap / Gantt shows all active tasks
        setTasks(activeTasks);
      } else {
        // "งานที่เกี่ยวข้อง" (Related Tasks): Tasks where currentUser is involved (as manager or collaborator),
        // but NOT the creator and NOT the assignee.
        const filtered = activeTasks.filter(
          (t) =>
            !isCurrentUserMatch(t.assignee, currentUser) &&
            t.creator_id !== currentUser?.id &&
            !isCurrentUserMatch(t.created_by_name, currentUser) &&
            (isCurrentUserMatch(t.manager, currentUser) ||
              (t.collaborators && t.collaborators.some(col => isCurrentUserMatch(col, currentUser))))
        );
        setTasks(filtered);
      }
    } catch (err) {
      console.error('Error loading tasks:', err);
      setTasks([]);
    } finally {
      setIsLoading(false);
    }
  }, [isLoggedIn, currentUser, filter]);

  // Real-time EventSource Stream & Visibility Auto-Refresh
  useEffect(() => {
    if (!currentUser) return;

    let es: EventSource | null = null;
    try {
      es = new EventSource('/api/items/tasks/stream');
      es.onmessage = () => {
        loadTasks();
      };
      es.onerror = () => {
        // will auto-reconnect
      };
    } catch {
      // ignore
    }

    const handleFocus = () => {
      loadTasks();
    };
    window.addEventListener('focus', handleFocus);

    return () => {
      es?.close();
      window.removeEventListener('focus', handleFocus);
    };
  }, [currentUser, loadTasks]);

  const handleExportExcel = () => {
    const statusMap: Record<string, string> = {
      todo: 'To Do',
      in_progress: 'Doing',
      review: 'Review',
      done: 'Done',
    };

    const rows = unfilteredTasks.map((t) => {
      let latestUpdate = t.latest_update || '';
      const sections = latestUpdate.split(/---\r?\n|---/g).map((s) => s.trim()).filter(Boolean);
      const firstSec = sections[0] || '';
      const cleanUpdate = firstSec.replace(/\[attachment:([^|\]]+)\|name:([^\]]+)\]/g, '').trim();

      return {
        'หัวข้อภารกิจ': t.title || '',
        'รายละเอียด': t.description || '',
        'เจ้าของโครงการ': t.project_owner || '',
        'สถานะ': statusMap[t.status] || t.status,
        'ความคืบหน้า': `${t.progress || 0}%`,
        'ผู้รับผิดชอบ': t.assignee || '',
        'ผู้จัดการ': t.manager || '',
        'ผู้ร่วมงาน': (t.collaborators || []).join(', '),
        'กำหนดส่ง': t.deadline ? new Date(t.deadline).toLocaleDateString('th-TH') : '—',
        'ผู้สร้างงาน': t.created_by_name || '',
        'วันที่สร้างงาน': t.created_at ? new Date(t.created_at).toLocaleString('th-TH') : '—',
        'อัปเดตล่าสุด': t.updated_at ? new Date(t.updated_at).toLocaleString('th-TH') : '—',
        'อัปเดตความคืบหน้าล่าสุด': cleanUpdate,
      };
    });

    const worksheet = XLSX.utils.json_to_sheet(rows);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, 'Tasks');

    worksheet['!cols'] = [
      { wch: 30 },
      { wch: 35 },
      { wch: 20 },
      { wch: 12 },
      { wch: 12 },
      { wch: 20 },
      { wch: 20 },
      { wch: 25 },
      { wch: 15 },
      { wch: 20 },
      { wch: 20 },
      { wch: 20 },
      { wch: 40 },
    ];

    XLSX.writeFile(workbook, `WorkSync_Tasks_${new Date().toISOString().slice(0, 10)}.xlsx`);
  };

  const getUserTelegramId = (nameOrId: string) => {
    if (!nameOrId || !users) return undefined;
    const user = users.find(u => {
      if (u.id === nameOrId || u.username === nameOrId || u.first_name === nameOrId) return true;
      if (formatUserDisplayName(u) === nameOrId) return true;
      if (u.first_name && nameOrId.includes(`(${u.first_name})`)) return true;
      if (u.username && nameOrId.includes(`(${u.username})`)) return true;
      return false;
    });
    return user?.telegram_id || undefined;
  };

  const getUserAvatarUrl = (nameOrId: string) => {
    if (!nameOrId || !users) return undefined;
    const user = users.find(u => {
      if (u.id === nameOrId || u.username === nameOrId || u.first_name === nameOrId) return true;
      if (formatUserDisplayName(u) === nameOrId) return true;
      if (u.first_name && nameOrId.includes(`(${u.first_name})`)) return true;
      if (u.username && nameOrId.includes(`(${u.username})`)) return true;
      return false;
    });
    return user?.avatar_url || undefined;
  };

  const formatAccessDate = (dateString?: string | null) => {
    if (!dateString) return 'เข้าใช้งานครั้งแรก';
    const date = new Date(dateString);
    return date.toLocaleString('th-TH', {
      timeZone: 'Asia/Bangkok',
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  };

  const handleLogout = () => {
    authLogout();
  };

  const handlePinPress = (num: string) => {
    if (isSavingPin) return;
    setPinError('');
    setPinSuccess('');

    if (num === 'back') {
      setSetupPin((prev) => prev.slice(0, -1));
      return;
    }

    if (setupPin.length >= 6) return;
    setSetupPin((prev) => prev + num);
  };

  const handleSavePin = async () => {
    if (setupPin.length !== 6) {
      setPinError('กรุณากรอก PIN ให้ครบ 6 หลัก');
      return;
    }

    setIsSavingPin(true);
    setPinError('');
    setPinSuccess('');

    try {
      const token = getAuthToken();
      if (!token || !currentUser) throw new Error('Session Expired');

      await admin.updateUser(token, currentUser.id, {
        pin_code: setupPin,
      });

      setPinSuccess('ตั้งค่า PIN Code สำเร็จแล้ว!');
      setTimeout(() => {
        setIsPinModalOpen(false);
        setSetupPin('');
        setPinSuccess('');
      }, 1500);
    } catch (err: any) {
      setPinError(err.message || 'บันทึก PIN ไม่สำเร็จ');
    } finally {
      setIsSavingPin(false);
    }
  };

  const projectOwners = useMemo(() => {
    const set = new Set<string>();
    tasks.forEach(t => {
      if (t.project_owner && t.project_owner.trim()) {
        set.add(t.project_owner.trim());
      }
    });
    return Array.from(set).sort();
  }, [tasks]);

  const displayedTasks = useMemo(() => {
    if (selectedProject === 'all') return tasks;
    return tasks.filter(t => (t.project_owner || '').trim() === selectedProject);
  }, [tasks, selectedProject]);

  const handleStatusChange = async (taskId: string, newStatus: 'todo' | 'in_progress' | 'review' | 'done') => {
    try {
      const target = tasks.find(t => t.id === taskId);
      const newProgress = newStatus === 'done' ? 100 : target && target.progress === 100 ? 50 : target?.progress || 0;
      await api.updateTask(taskId, { status: newStatus, progress: newProgress });
      await loadTasks();
    } catch (err: any) {
      alert('เปลี่ยนสถานะไม่สำเร็จ: ' + (err?.message || err));
    }
  };

  const members = useMemo((): TeamMember[] => {
    const memberMap = new Map<string, Task[]>();
    for (const task of displayedTasks) {
      // In "Assigned by Me" mode, group columns by the assignee (each team member doing the delegated tasks)
      const groupKey = filter === 'assigned_by_me'
        ? (task.assignee || 'ไม่ระบุผู้รับผิดชอบ')
        : (task.created_by_name || task.assignee || 'System');
      const list = memberMap.get(groupKey) || [];
      list.push(task);
      memberMap.set(groupKey, list);
    }
    
    return Array.from(memberMap.entries()).map(([name, memberTasks]) => {
      const nicknameMatch = name.match(/^([^\s(]+)/);
      const nickname = nicknameMatch ? nicknameMatch[1] : name.charAt(0);
      
      let latestTime = '';
      if (memberTasks.length > 0) {
        const times = memberTasks.map(t => new Date(t.updated_at).getTime());
        const maxTime = Math.max(...times);
        latestTime = new Date(maxTime).toISOString();
      }

      return {
        name,
        avatar_url: getUserAvatarUrl(name) || '',
        tasks: memberTasks,
        totalTasks: memberTasks.length,
        completedTasks: memberTasks.filter((t) => t.status === 'done').length,
        overallProgress: Math.round(
          memberTasks.reduce((sum, t) => sum + (t.progress || 0), 0) / (memberTasks.length || 1)
        ),
        telegram_id: getUserTelegramId(name),
        last_update: latestTime || undefined,
      };
    });
  }, [displayedTasks, users, filter]);

  return (
    <div className="min-h-screen bg-[#F2F2F7] dark:bg-[#0B0F19] text-slate-900 dark:text-slate-100 transition-colors">
      {/* iOS Translucent Frosted Glass Header */}
      <header className="sticky top-0 z-30 backdrop-blur-xl bg-white/85 dark:bg-[#151E2E]/85 border-b border-slate-200/80 dark:border-slate-800/80 shadow-[0_1px_12px_rgba(0,0,0,0.03)] dark:shadow-[0_4px_20px_rgba(0,0,0,0.3)] transition-colors">
        <div className="max-w-6xl mx-auto px-4 py-3 sm:py-3.5">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            {/* Logo and Mobile Avatar / Dark mode Toggle */}
            <div className="flex items-center justify-between w-full sm:w-auto">
              <Link href="/" className="flex items-center gap-2.5 group">
                <div className="w-9 h-9 rounded-xl bg-gradient-to-tr from-[#007AFF] to-[#5856D6] flex items-center justify-center text-white shadow-[0_2px_10px_rgba(0,122,255,0.3)] group-hover:scale-105 transition-transform flex-shrink-0">
                  <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
                  </svg>
                </div>
                <div className="flex flex-col">
                  <span className="text-lg font-black tracking-tight text-slate-900 dark:text-white leading-none">WorkSync</span>
                  <span className="text-[10px] text-slate-400 dark:text-slate-500 font-medium tracking-wider uppercase leading-none mt-0.5">Task Collaboration</span>
                </div>
              </Link>

              {/* Mobile Actions */}
              {isLoggedIn && (
                <div className="flex items-center gap-1.5 sm:hidden">
                  <button
                    type="button"
                    onClick={() => setIsCommandPaletteOpen(true)}
                    className="w-9 h-9 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 rounded-xl text-xs font-bold transition-all active:scale-95 shadow-sm flex items-center justify-center cursor-pointer"
                    title="ค้นหาภารกิจ"
                  >
                    🔍
                  </button>
                  <NotificationCenter onSelectTaskId={(id) => router.push(`/tasks/${id}`)} />
                  <ThemeToggle />
                  <button
                    onClick={handleExportExcel}
                    className="w-9 h-9 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 text-emerald-600 dark:text-emerald-400 rounded-xl transition-all active:scale-95 shadow-sm flex items-center justify-center cursor-pointer group"
                    title="ส่งออก Excel (.xlsx)"
                    aria-label="Export to Excel"
                  >
                    <svg className="w-4 h-4 transition-transform group-hover:scale-110" viewBox="0 0 24 24" fill="currentColor">
                      <path d="M14 2H6C4.9 2 4 2.9 4 4V20C4 21.1 4.9 22 6 22H18C19.1 22 20 21.1 20 20V8L14 2ZM15.8 17.5L14 14.5L12.2 17.5H10.5L13.1 13.5L10.7 9.5H12.4L14 12.5L15.6 9.5H17.3L14.9 13.5L17.5 17.5H15.8ZM13 9V3.5L18.5 9H13Z" />
                    </svg>
                  </button>
                  <div className="relative">
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        setShowUserDropdown(!showUserDropdown);
                      }}
                      className="w-9 h-9 rounded-full overflow-hidden ring-2 ring-blue-500/30 flex items-center justify-center text-white text-sm font-bold shadow-md active:scale-95 transition-transform"
                    >
                      {currentUser?.avatar_url ? (
                        <img src={currentUser.avatar_url} alt="Profile" className="w-full h-full object-cover" />
                      ) : (
                        currentUser?.nickname?.charAt(0).toUpperCase() || currentUser?.first_name?.charAt(0).toUpperCase() || 'U'
                      )}
                    </button>

                    {showUserDropdown && (
                      <div className="absolute right-0 mt-2.5 w-60 bg-white dark:bg-slate-800 rounded-xl border border-slate-250 dark:border-slate-700 shadow-xl py-3 px-4 z-50 animate-in fade-in slide-in-from-top-2 duration-150">
                        <div className="border-b border-slate-100 dark:border-slate-700 pb-2 mb-2">
                          <p className="text-[10px] text-gray-400 uppercase font-semibold mb-1">ผู้เข้าใช้งาน</p>
                          <UserDisplay name={userName} size="sm" telegramId={getUserTelegramId(userName)} />
                          {currentUser?.previous_access && (
                            <p className="text-[10px] text-gray-400 mt-2 flex items-center gap-1">
                              🕒 เข้าใช้ล่าสุด: <span className="font-medium text-slate-600 dark:text-slate-300">{formatAccessDate(currentUser.previous_access)}</span>
                            </p>
                          )}
                        </div>
                        <div className="space-y-1">
                          <button
                            onClick={() => {
                              setShowUserDropdown(false);
                              handleOpenProfileModal();
                            }}
                            className="w-full text-left py-2 px-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 rounded-lg transition-colors flex items-center gap-2"
                          >
                            👤 แก้ไขโปรไฟล์
                          </button>
                          {currentUser?.role?.name !== 'Administrator' &&
                            currentUser?.role?.id !== 'f9826f7f-a8b9-4fe0-9d61-3047fbc101f0' && (
                              <button
                                onClick={() => {
                                  setShowUserDropdown(false);
                                  setIsPinModalOpen(true);
                                }}
                                className="w-full text-left py-2 px-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 rounded-lg transition-colors flex items-center gap-2"
                              >
                                🔑 ตั้งค่า PIN Code
                              </button>
                            )}
                          {(currentUser?.role?.name === 'Auditor' ||
                            currentUser?.role?.id === 'auditor') && (
                            <Link
                              href="/audit-logs"
                              onClick={() => setShowUserDropdown(false)}
                              className="w-full text-left py-2 px-2 text-xs font-semibold text-indigo-700 dark:text-indigo-300 hover:bg-indigo-50 dark:hover:bg-indigo-950/30 rounded-lg transition-colors flex items-center gap-2"
                            >
                              🛡️ Audit Logs &amp; Blueprint (Read-Only)
                            </Link>
                          )}
                          <Link
                            href="/tasks/archive"
                            onClick={() => setShowUserDropdown(false)}
                            className="w-full text-left py-2 px-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 rounded-lg transition-colors flex items-center gap-2"
                          >
                            📦 คลังเอกสาร / Archive
                          </Link>
                          <button
                            onClick={handleLogout}
                            className="w-full text-left py-2 px-2 text-xs font-semibold text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/20 rounded-lg transition-colors flex items-center gap-2"
                          >
                            🚪 ออกจากระบบ
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* iOS-style Segmented Navigation & Filters */}
            <div className="flex items-center justify-between sm:justify-end gap-2 w-full sm:w-auto">
              <div className="inline-flex p-1 bg-slate-200/70 dark:bg-slate-800/90 rounded-2xl overflow-x-auto max-w-full shadow-inner scrollbar-none">
                <button
                  onClick={() => {
                    setFilter('dash');
                    sessionStorage.setItem('worksync_tab_filter', 'dash');
                  }}
                  className={`px-3 py-1.5 rounded-xl text-xs sm:text-sm font-semibold transition-all whitespace-nowrap flex items-center gap-1.5 ${
                    filter === 'dash'
                      ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-[0_2px_8px_rgba(0,0,0,0.08)]'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  <span>📊</span>
                  <span>ภาพรวม</span>
                </button>
                <button
                  onClick={() => {
                    setFilter('my_tasks');
                    sessionStorage.setItem('worksync_tab_filter', 'my_tasks');
                  }}
                  className={`hidden sm:inline-flex px-3 py-1.5 rounded-xl text-xs sm:text-sm font-semibold transition-all whitespace-nowrap items-center gap-1.5 ${
                    filter === 'my_tasks'
                      ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-[0_2px_8px_rgba(0,0,0,0.08)]'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  <span>👤</span>
                  <span>งานฉัน</span>
                </button>
                <button
                  onClick={() => {
                    setFilter('assigned_by_me');
                    sessionStorage.setItem('worksync_tab_filter', 'assigned_by_me');
                  }}
                  className={`hidden sm:inline-flex px-3 py-1.5 rounded-xl text-xs sm:text-sm font-semibold transition-all whitespace-nowrap items-center gap-1.5 ${
                    filter === 'assigned_by_me'
                      ? 'bg-white dark:bg-slate-700 text-[#007AFF] dark:text-blue-400 shadow-[0_2px_8px_rgba(0,0,0,0.08)] font-bold'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  <span>🎯</span>
                  <span>มอบหมาย</span>
                </button>
                <button
                  onClick={() => {
                    setFilter('involved_tasks');
                    sessionStorage.setItem('worksync_tab_filter', 'involved_tasks');
                  }}
                  className={`hidden sm:inline-flex px-3 py-1.5 rounded-xl text-xs sm:text-sm font-semibold transition-all whitespace-nowrap items-center gap-1.5 ${
                    filter === 'involved_tasks'
                      ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-[0_2px_8px_rgba(0,0,0,0.08)]'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  <span>👥</span>
                  <span>เกี่ยวข้อง</span>
                </button>
                <button
                  onClick={() => {
                    setFilter('roadmap');
                    sessionStorage.setItem('worksync_tab_filter', 'roadmap');
                  }}
                  className={`px-3 py-1.5 rounded-xl text-xs sm:text-sm font-semibold transition-all whitespace-nowrap flex items-center gap-1.5 ${
                    filter === 'roadmap'
                      ? 'bg-white dark:bg-slate-700 text-purple-600 dark:text-purple-400 shadow-[0_2px_8px_rgba(0,0,0,0.08)] font-bold'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  <span>📈</span>
                  <span>Roadmap</span>
                </button>
              </div>

              {/* Desktop-only elements */}
              {isLoggedIn ? (
                <div className="hidden sm:flex items-center gap-2 ml-2">
                  <button
                    type="button"
                    onClick={() => setIsCommandPaletteOpen(true)}
                    className="px-2.5 py-1.5 bg-white dark:bg-slate-800 border border-slate-200/90 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 rounded-xl text-xs font-semibold transition-all shadow-xs flex items-center gap-1.5 cursor-pointer active:scale-95"
                    title="Quick Search & Command (Ctrl+K / ⌘K)"
                  >
                    <span>🔍</span>
                    <span className="hidden lg:inline text-xs">ค้นหา</span>
                    <kbd className="hidden lg:inline px-1.5 py-0.2 bg-slate-100 dark:bg-slate-900 rounded text-[10px] font-mono border border-slate-200 dark:border-slate-700 text-slate-400">⌘K</kbd>
                  </button>
                  <NotificationCenter onSelectTaskId={(id) => router.push(`/tasks/${id}`)} />
                  <ThemeToggle />
                  <button
                    onClick={handleExportExcel}
                    className="w-9 h-9 bg-white dark:bg-slate-800 border border-slate-200/90 dark:border-slate-700 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 text-emerald-600 dark:text-emerald-400 rounded-xl transition-all shadow-xs flex items-center justify-center cursor-pointer active:scale-95 group"
                    title="ส่งออก Excel (.xlsx)"
                    aria-label="Export to Excel"
                  >
                    <svg className="w-5 h-5 transition-transform group-hover:scale-110" viewBox="0 0 24 24" fill="currentColor">
                      <path d="M14 2H6C4.9 2 4 2.9 4 4V20C4 21.1 4.9 22 6 22H18C19.1 22 20 21.1 20 20V8L14 2ZM15.8 17.5L14 14.5L12.2 17.5H10.5L13.1 13.5L10.7 9.5H12.4L14 12.5L15.6 9.5H17.3L14.9 13.5L17.5 17.5H15.8ZM13 9V3.5L18.5 9H13Z" />
                    </svg>
                  </button>
                  <Link
                    href="/tasks/new"
                    className="px-3.5 py-1.5 bg-[#007AFF] hover:bg-[#0062cc] text-white rounded-xl text-xs sm:text-sm font-semibold transition-all whitespace-nowrap shadow-[0_2px_8px_rgba(0,122,255,0.3)] active:scale-95 flex items-center gap-1"
                  >
                    <span>+</span>
                    <span>เพิ่มงาน</span>
                  </Link>

                  <div className="relative">
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        setShowUserDropdown(!showUserDropdown);
                      }}
                      className="w-9 h-9 rounded-full overflow-hidden ring-2 ring-blue-500/30 flex items-center justify-center text-white text-sm font-bold shadow-md hover:brightness-105 active:scale-95 transition-transform"
                    >
                      {currentUser?.avatar_url ? (
                        <img src={currentUser.avatar_url} alt="Profile" className="w-full h-full object-cover" />
                      ) : (
                        currentUser?.nickname?.charAt(0).toUpperCase() || currentUser?.first_name?.charAt(0).toUpperCase() || 'U'
                      )}
                    </button>

                    {showUserDropdown && (
                      <div className="absolute right-0 mt-2.5 w-60 bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 shadow-xl py-3 px-4 z-50 animate-in fade-in slide-in-from-top-2 duration-150">
                        <div className="border-b border-slate-100 dark:border-slate-700 pb-2 mb-2">
                          <p className="text-[10px] text-gray-400 uppercase font-semibold mb-1">ผู้เข้าใช้งาน</p>
                          <UserDisplay name={userName} size="sm" telegramId={getUserTelegramId(userName)} />
                          {currentUser?.previous_access && (
                            <p className="text-[10px] text-gray-400 mt-2 flex items-center gap-1">
                              🕒 เข้าใช้ล่าสุด: <span className="font-medium text-slate-600 dark:text-slate-300">{formatAccessDate(currentUser.previous_access)}</span>
                            </p>
                          )}
                        </div>
                        <div className="space-y-1">
                          <button
                            onClick={() => {
                              setShowUserDropdown(false);
                              handleOpenProfileModal();
                            }}
                            className="w-full text-left py-2 px-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 rounded-lg transition-colors flex items-center gap-2"
                          >
                            👤 แก้ไขโปรไฟล์
                          </button>
                          {currentUser?.role?.name !== 'Administrator' &&
                            currentUser?.role?.id !== 'f9826f7f-a8b9-4fe0-9d61-3047fbc101f0' && (
                              <button
                                onClick={() => {
                                  setShowUserDropdown(false);
                                  setIsPinModalOpen(true);
                                }}
                                className="w-full text-left py-2 px-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 rounded-lg transition-colors flex items-center gap-2"
                              >
                                🔑 ตั้งค่า PIN Code
                              </button>
                            )}
                          {(currentUser?.role?.name === 'Auditor' ||
                            currentUser?.role?.id === 'auditor') && (
                            <Link
                              href="/audit-logs"
                              onClick={() => setShowUserDropdown(false)}
                              className="w-full text-left py-2 px-2 text-xs font-semibold text-indigo-700 dark:text-indigo-300 hover:bg-indigo-50 dark:hover:bg-indigo-950/30 rounded-lg transition-colors flex items-center gap-2"
                            >
                              🛡️ Audit Logs &amp; Blueprint (Read-Only)
                            </Link>
                          )}
                          <Link
                            href="/tasks/archive"
                            onClick={() => setShowUserDropdown(false)}
                            className="w-full text-left py-2 px-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 rounded-lg transition-colors flex items-center gap-2"
                          >
                            📦 คลังเอกสาร / Archive
                          </Link>
                          <button
                            onClick={handleLogout}
                            className="w-full text-left py-2 px-2 text-xs font-semibold text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/20 rounded-lg transition-colors flex items-center gap-2"
                          >
                            🚪 ออกจากระบบ
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              ) : (
                <Link
                  href="/login"
                  className="px-3 py-1.5 bg-green-600 hover:bg-green-700 text-white rounded-lg text-sm font-semibold transition-colors"
                >
                  🔐 เข้าสู่ระบบ
                </Link>
              )}
            </div>
          </div>
        </div>
      </header>



      {/* Content */}
      <main className="max-w-6xl mx-auto px-4 py-6 pb-24 sm:pb-8">
        {filter !== 'dash' && filter !== 'roadmap' && !isLoading && (
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-6 bg-white/70 dark:bg-[#151D2A]/70 backdrop-blur-md p-2 sm:p-2.5 rounded-2xl border border-slate-200/80 dark:border-slate-800/80 shadow-xs">
            {/* View Mode Switcher */}
            <div className="flex items-center p-1 bg-slate-100 dark:bg-slate-800/80 rounded-xl">
              <button
                type="button"
                onClick={() => setViewMode('members')}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all flex items-center gap-1.5 ${
                  viewMode === 'members'
                    ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs font-bold'
                    : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
                }`}
              >
                <span>👥</span>
                <span>รายบุคคล</span>
              </button>
              <button
                type="button"
                onClick={() => setViewMode('kanban')}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all flex items-center gap-1.5 ${
                  viewMode === 'kanban'
                    ? 'bg-white dark:bg-slate-700 text-[#007AFF] dark:text-blue-400 shadow-xs font-bold'
                    : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
                }`}
              >
                <span>📌</span>
                <span>Kanban</span>
              </button>
              <button
                type="button"
                onClick={() => setViewMode('calendar')}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all flex items-center gap-1.5 ${
                  viewMode === 'calendar'
                    ? 'bg-white dark:bg-slate-700 text-[#5856D6] dark:text-purple-400 shadow-xs font-bold'
                    : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
                }`}
              >
                <span>📅</span>
                <span>ปฏิทิน</span>
              </button>
            </div>

            {/* Project Filter */}
            <div className="flex items-center gap-2 self-end sm:self-auto">
              <span className="text-xs text-slate-400 font-medium hidden sm:inline">โครงการ:</span>
              <select
                value={selectedProject}
                onChange={(e) => setSelectedProject(e.target.value)}
                className="px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-medium text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-[#007AFF] shadow-xs"
              >
                <option value="all">📂 ทุกโครงการ ({tasks.length})</option>
                {projectOwners.map((p) => (
                  <option key={p} value={p}>
                    📂 {p} ({tasks.filter(t => (t.project_owner || '').trim() === p).length})
                  </option>
                ))}
              </select>
            </div>
          </div>
        )}

        {isLoading ? (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4 animate-pulse">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="bg-white dark:bg-[#151D2A] h-24 rounded-2xl border border-slate-200 dark:border-slate-800" />
            ))}
          </div>
        ) : filter === 'dash' ? (
          <DashboardView tasks={unfilteredTasks} users={users} currentUserName={currentUser?.first_name || currentUser?.username} />
        ) : filter === 'roadmap' ? (
          <GanttView tasks={displayedTasks} onSelectTask={(t) => router.push(`/tasks/${t.id}`)} />
        ) : viewMode === 'kanban' ? (
          <KanbanView
            tasks={displayedTasks}
            onStatusChange={handleStatusChange}
            currentUserName={userName}
            users={users}
          />
        ) : viewMode === 'calendar' ? (
          <CalendarView tasks={displayedTasks} />
        ) : (
          <TeamDashboard members={members} loading={isLoading} filterMode={filter} isMyTasks={filter === 'my_tasks'} />
        )}
      </main>

      {/* iOS Mobile Bottom Tab Bar */}
      <nav className="sm:hidden fixed bottom-0 left-0 right-0 z-40 backdrop-blur-xl bg-white/90 dark:bg-[#151D2A]/90 border-t border-slate-200/80 dark:border-slate-800/80 px-2 py-1.5 flex items-center justify-around shadow-[0_-4px_16px_rgba(0,0,0,0.04)]">
        <button
          onClick={() => {
            setFilter('dash');
            sessionStorage.setItem('worksync_tab_filter', 'dash');
          }}
          className={`flex flex-col items-center gap-0.5 py-1 px-2.5 rounded-xl text-[10px] font-semibold transition-colors ${
            filter === 'dash' ? 'text-[#007AFF]' : 'text-slate-500 dark:text-slate-400'
          }`}
        >
          <span className="text-lg">📊</span>
          <span>ภาพรวม</span>
        </button>
        <button
          onClick={() => {
            setFilter('my_tasks');
            sessionStorage.setItem('worksync_tab_filter', 'my_tasks');
          }}
          className={`flex flex-col items-center gap-0.5 py-1 px-2.5 rounded-xl text-[10px] font-semibold transition-colors ${
            filter === 'my_tasks' ? 'text-[#007AFF]' : 'text-slate-500 dark:text-slate-400'
          }`}
        >
          <span className="text-lg">👤</span>
          <span>งานฉัน</span>
        </button>
        <Link
          href="/tasks/new"
          className="flex flex-col items-center justify-center w-11 h-11 -mt-4 rounded-full bg-[#007AFF] text-white shadow-[0_4px_12px_rgba(0,122,255,0.4)] active:scale-95 transition-transform"
          title="เพิ่มงานใหม่"
        >
          <span className="text-2xl leading-none font-bold">+</span>
        </Link>
        <button
          onClick={() => {
            setFilter('assigned_by_me');
            sessionStorage.setItem('worksync_tab_filter', 'assigned_by_me');
          }}
          className={`flex flex-col items-center gap-0.5 py-1 px-2.5 rounded-xl text-[10px] font-semibold transition-colors ${
            filter === 'assigned_by_me' ? 'text-[#007AFF]' : 'text-slate-500 dark:text-slate-400'
          }`}
        >
          <span className="text-lg">🎯</span>
          <span>มอบหมาย</span>
        </button>
        <button
          onClick={() => {
            setFilter('involved_tasks');
            sessionStorage.setItem('worksync_tab_filter', 'involved_tasks');
          }}
          className={`flex flex-col items-center gap-0.5 py-1 px-2.5 rounded-xl text-[10px] font-semibold transition-colors ${
            filter === 'involved_tasks' ? 'text-[#007AFF]' : 'text-slate-500 dark:text-slate-400'
          }`}
        >
          <span className="text-lg">👥</span>
          <span>เกี่ยวข้อง</span>
        </button>
      </nav>

      {/* PIN Setup Modal */}
      {isPinModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4">
          <div className="bg-white dark:bg-slate-800 rounded-2xl w-full max-w-sm shadow-2xl border border-slate-100 dark:border-slate-700/60 overflow-hidden animate-in zoom-in duration-200">
            <div className="p-5 border-b border-slate-100 dark:border-slate-700 flex justify-between items-center">
              <h2 className="text-base font-bold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                <span>🔑</span> ตั้งค่า PIN Code ของคุณ
              </h2>
              <button
                disabled={isSavingPin}
                onClick={() => {
                  setIsPinModalOpen(false);
                  setSetupPin('');
                  setPinError('');
                }}
                className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-350 p-1 hover:bg-slate-50 dark:hover:bg-slate-700 rounded-full transition-colors"
              >
                ✕
              </button>
            </div>

            <div className="p-5 space-y-5">
              {pinError && (
                <div className="bg-red-50 dark:bg-red-900/30 text-red-600 dark:text-red-400 text-xs py-2 px-3 rounded-lg border border-red-100 dark:border-red-800 text-center font-medium">
                  {pinError}
                </div>
              )}
              {pinSuccess && (
                <div className="bg-green-50 dark:bg-green-900/30 text-green-600 dark:text-green-400 text-xs py-2 px-3 rounded-lg border border-green-100 dark:border-green-800 text-center font-medium">
                  {pinSuccess}
                </div>
              )}

              {/* Dots */}
              <div className="flex justify-center gap-4 py-1">
                {Array.from({ length: 6 }).map((_, i) => (
                  <div
                    key={i}
                    className={`w-3.5 h-3.5 rounded-full border-2 transition-all duration-150 ${
                      i < setupPin.length
                        ? 'bg-blue-600 border-blue-600 scale-110 shadow-sm'
                        : 'border-gray-300 dark:border-slate-600 bg-transparent'
                    }`}
                  />
                ))}
              </div>

              {/* Numeric Keypad */}
              <div className="grid grid-cols-3 gap-3 max-w-[240px] mx-auto pt-2 justify-items-center">
                {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((num) => (
                  <button
                    key={num}
                    type="button"
                    disabled={isSavingPin}
                    onClick={() => handlePinPress(num)}
                    className="w-14 h-14 rounded-full flex items-center justify-center text-lg font-bold text-slate-800 dark:text-slate-100 bg-slate-50 hover:bg-slate-100 dark:bg-slate-700/60 dark:hover:bg-slate-700 border border-slate-150 dark:border-slate-650 active:scale-95 shadow-sm transition-all"
                  >
                    {num}
                  </button>
                ))}
                <div className="w-14 h-14" /> {/* Empty spacing */}
                <button
                  type="button"
                  disabled={isSavingPin}
                  onClick={() => handlePinPress('0')}
                  className="w-14 h-14 rounded-full flex items-center justify-center text-lg font-bold text-slate-800 dark:text-slate-100 bg-slate-50 hover:bg-slate-100 dark:bg-slate-700/60 dark:hover:bg-slate-700 border border-slate-150 dark:border-slate-650 active:scale-95 shadow-sm transition-all"
                >
                  0
                </button>
                <button
                  type="button"
                  disabled={isSavingPin}
                  onClick={() => handlePinPress('back')}
                  className="w-14 h-14 rounded-full flex items-center justify-center text-slate-500 hover:text-slate-700 dark:text-slate-400 dark:hover:text-slate-200 bg-slate-50 hover:bg-slate-100 dark:bg-slate-700/60 dark:hover:bg-slate-700 border border-slate-150 dark:border-slate-650 active:scale-95 shadow-sm transition-all"
                >
                  ⌫
                </button>
              </div>
            </div>

            <div className="bg-slate-50 dark:bg-slate-800/80 p-4 border-t border-slate-100 dark:border-slate-700 flex gap-2">
              <button
                disabled={isSavingPin || setupPin.length !== 6}
                onClick={handleSavePin}
                className="flex-1 bg-blue-600 hover:bg-blue-700 disabled:bg-blue-400 text-white py-2 rounded-lg text-sm font-semibold transition-colors shadow-sm"
              >
                {isSavingPin ? 'กำลังบันทึก...' : 'บันทึก PIN Code'}
              </button>
              <button
                disabled={isSavingPin}
                onClick={() => {
                  setIsPinModalOpen(false);
                  setSetupPin('');
                  setPinError('');
                }}
                className="px-4 py-2 border border-slate-200 dark:border-slate-600 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700 rounded-lg text-sm font-semibold transition-colors"
              >
                ยกเลิก
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Edit Profile Modal */}
      {isProfileModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4 overflow-y-auto">
          <div className="bg-white dark:bg-slate-800 rounded-2xl w-full max-w-md shadow-2xl border border-slate-100 dark:border-slate-700/60 overflow-hidden my-8 animate-in zoom-in duration-200">
            <div className="p-5 border-b border-slate-100 dark:border-slate-700 flex justify-between items-center">
              <h2 className="text-base font-bold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                <span>👤</span> แก้ไขโปรไฟล์ส่วนตัว
              </h2>
              <button
                disabled={isSavingProfile}
                onClick={() => setIsProfileModalOpen(false)}
                className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-350 p-1 hover:bg-slate-50 dark:hover:bg-slate-700 rounded-full transition-colors"
              >
                ✕
              </button>
            </div>

            <div className="p-5 space-y-4 max-h-[75vh] overflow-y-auto">
              {profileError && (
                <div className="bg-red-50 dark:bg-red-900/30 text-red-600 dark:text-red-400 text-xs py-2 px-3 rounded-lg border border-red-100 dark:border-red-800 text-center font-medium">
                  {profileError}
                </div>
              )}
              {profileSuccess && (
                <div className="bg-green-50 dark:bg-green-900/30 text-green-600 dark:text-green-400 text-xs py-2 px-3 rounded-lg border border-green-100 dark:border-green-800 text-center font-medium">
                  {profileSuccess}
                </div>
              )}

              {/* Avatar Section */}
              <div className="flex flex-col items-center gap-2 pb-2">
                <div className="relative group">
                  <div className="w-20 h-20 rounded-full overflow-hidden bg-gradient-to-br from-blue-500 to-indigo-600 flex items-center justify-center text-white text-2xl font-bold shadow-md">
                    {profileAvatarPreview ? (
                      <img src={profileAvatarPreview} alt="Preview" className="w-full h-full object-cover" />
                    ) : (
                      profileData.nickname?.charAt(0).toUpperCase() || profileData.firstName?.charAt(0).toUpperCase() || 'U'
                    )}
                  </div>
                  <label className="absolute inset-0 bg-black/40 hover:bg-black/60 rounded-full flex items-center justify-center text-white text-xs opacity-0 group-hover:opacity-100 cursor-pointer transition-opacity font-semibold">
                    เปลี่ยนรูป
                    <input
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) {
                          if (file.size > 2 * 1024 * 1024) {
                            setProfileError('ขนาดไฟล์ภาพต้องไม่เกิน 2MB');
                            return;
                          }
                          setProfileError('');
                          setProfileAvatarFile(file);
                          const reader = new FileReader();
                          reader.onloadend = () => {
                            setProfileAvatarPreview(reader.result as string);
                          };
                          reader.readAsDataURL(file);
                        }
                      }}
                    />
                  </label>
                </div>
                <p className="text-[10px] text-gray-400 dark:text-gray-500">รองรับ JPG, PNG, WEBP (ขนาดไม่เกิน 2MB)</p>
              </div>

              {/* Fields */}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-gray-700 dark:text-gray-300 mb-1">ชื่อจริง</label>
                  <input
                    type="text"
                    value={profileData.firstName}
                    onChange={(e) => setProfileData({ ...profileData, firstName: e.target.value })}
                    className="w-full px-3 py-1.5 border border-gray-300 dark:border-slate-600 rounded-lg bg-white dark:bg-slate-700 text-gray-900 dark:text-gray-100 text-sm focus:ring-2 focus:ring-blue-500 focus:border-transparent outline-none transition-all"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-gray-700 dark:text-gray-300 mb-1">นามสกุล</label>
                  <input
                    type="text"
                    value={profileData.lastName}
                    onChange={(e) => setProfileData({ ...profileData, lastName: e.target.value })}
                    className="w-full px-3 py-1.5 border border-gray-300 dark:border-slate-600 rounded-lg bg-white dark:bg-slate-700 text-gray-900 dark:text-gray-100 text-sm focus:ring-2 focus:ring-blue-500 focus:border-transparent outline-none transition-all"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-gray-700 dark:text-gray-300 mb-1">ชื่อเล่น</label>
                  <input
                    type="text"
                    value={profileData.nickname}
                    onChange={(e) => setProfileData({ ...profileData, nickname: e.target.value })}
                    className="w-full px-3 py-1.5 border border-gray-300 dark:border-slate-600 rounded-lg bg-white dark:bg-slate-700 text-gray-900 dark:text-gray-100 text-sm focus:ring-2 focus:ring-blue-500 focus:border-transparent outline-none transition-all"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-gray-700 dark:text-gray-300 mb-1">แผนก</label>
                  <select
                    value={profileData.department}
                    onChange={(e) => setProfileData({ ...profileData, department: e.target.value })}
                    className="w-full px-3 py-1.5 border border-gray-300 dark:border-slate-600 rounded-lg bg-white dark:bg-slate-700 text-gray-900 dark:text-gray-100 text-sm focus:ring-2 focus:ring-blue-500 focus:border-transparent outline-none transition-all"
                  >
                    <option value="">เลือกแผนก</option>
                    {DEPARTMENTS.map((dept) => (
                      <option key={dept.value} value={dept.value}>
                        {dept.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-gray-700 dark:text-gray-300 mb-1">อีเมล</label>
                <input
                  type="email"
                  value={profileData.email}
                  onChange={(e) => setProfileData({ ...profileData, email: e.target.value })}
                  className="w-full px-3 py-1.5 border border-gray-300 dark:border-slate-600 rounded-lg bg-white dark:bg-slate-700 text-gray-900 dark:text-gray-100 text-sm focus:ring-2 focus:ring-blue-500 focus:border-transparent outline-none transition-all"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-gray-700 dark:text-gray-300 mb-1">Telegram Chat ID</label>
                <input
                  type="text"
                  value={profileData.telegramId}
                  onChange={(e) => setProfileData({ ...profileData, telegramId: e.target.value })}
                  className="w-full px-3 py-1.5 border border-gray-300 dark:border-slate-600 rounded-lg bg-white dark:bg-slate-700 text-gray-900 dark:text-gray-100 text-sm focus:ring-2 focus:ring-blue-500 focus:border-transparent outline-none transition-all"
                  placeholder="เช่น 123456789"
                />
              </div>

              {/* Email Daily Digest Settings */}
              <div className="p-3.5 bg-blue-50/60 dark:bg-slate-800/90 rounded-xl border border-blue-100 dark:border-slate-700 space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span className="text-base">✉️</span>
                    <div>
                      <span className="text-xs font-bold text-gray-900 dark:text-white block">อีเมลสรุปงานประจำวัน (Daily Digest)</span>
                      <span className="text-[11px] text-gray-500 dark:text-gray-400">ส่งอีเมลสรุปรายการงานในระบบไปยังอีเมลของคุณ</span>
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={profileData.emailDigestEnabled}
                    onChange={(e) => setProfileData({ ...profileData, emailDigestEnabled: e.target.checked })}
                    className="w-4 h-4 rounded text-blue-600 focus:ring-blue-500 cursor-pointer"
                  />
                </div>

                {profileData.emailDigestEnabled && (
                  <div className="pt-2 border-t border-blue-100/80 dark:border-slate-700 space-y-2.5">
                    <div>
                      <label className="block text-[11px] font-semibold text-gray-700 dark:text-gray-300 mb-1">
                        ⏰ เวลาที่ต้องการรับอีเมลสรุปทุกวัน (เวลาไทย)
                      </label>
                      <input
                        type="time"
                        value={profileData.emailDigestTime}
                        onChange={(e) => setProfileData({ ...profileData, emailDigestTime: e.target.value })}
                        className="px-3 py-1 text-xs border border-gray-300 dark:border-slate-600 rounded-lg bg-white dark:bg-slate-700 text-gray-900 dark:text-gray-100 focus:ring-2 focus:ring-blue-500 outline-none"
                      />
                    </div>

                    <div>
                      <label className="block text-[11px] font-semibold text-gray-700 dark:text-gray-300 mb-1.5">
                        📋 หมวดหมู่งานที่ต้องการให้สรุปในอีเมล:
                      </label>
                      <div className="space-y-1.5 pl-1">
                        {[
                          { key: 'my_tasks', label: '👤 งานของฉัน (My Tasks)' },
                          { key: 'involved_tasks', label: '👥 งานที่เกี่ยวข้อง / รายงานถึงฉัน' },
                          { key: 'assigned_by_me', label: '🎯 งานที่ฉันมอบหมายให้คนอื่น' },
                        ].map((item) => (
                          <label key={item.key} className="flex items-center gap-2 text-xs text-gray-700 dark:text-gray-300 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={profileData.emailDigestTypes.includes(item.key)}
                              onChange={(e) => {
                                const checked = e.target.checked;
                                const types = checked
                                  ? [...profileData.emailDigestTypes, item.key]
                                  : profileData.emailDigestTypes.filter((t) => t !== item.key);
                                setProfileData({ ...profileData, emailDigestTypes: types });
                              }}
                              className="rounded text-blue-600 focus:ring-blue-500"
                            />
                            <span>{item.label}</span>
                          </label>
                        ))}
                      </div>
                    </div>
                  </div>
                )}
              </div>

              <div>
                <label className="block text-xs font-semibold text-gray-700 dark:text-gray-300 mb-1">รหัสผ่านใหม่ (ปล่อยว่างหากไม่ต้องการเปลี่ยน)</label>
                <input
                  type="password"
                  value={profileData.password}
                  onChange={(e) => setProfileData({ ...profileData, password: e.target.value })}
                  className="w-full px-3 py-1.5 border border-gray-300 dark:border-slate-600 rounded-lg bg-white dark:bg-slate-700 text-gray-900 dark:text-gray-100 text-sm focus:ring-2 focus:ring-blue-500 focus:border-transparent outline-none transition-all"
                  placeholder="รหัสผ่านใหม่อย่างน้อย 6 ตัวอักษร"
                />
              </div>
            </div>

            <div className="bg-slate-50 dark:bg-slate-800/80 p-4 border-t border-slate-100 dark:border-slate-700 flex gap-2">
              <button
                disabled={isSavingProfile}
                onClick={handleSaveProfile}
                className="flex-1 bg-blue-600 hover:bg-blue-700 disabled:bg-blue-400 text-white py-2 rounded-lg text-sm font-semibold transition-colors shadow-sm"
              >
                {isSavingProfile ? 'กำลังบันทึก...' : 'บันทึกโปรไฟล์'}
              </button>
              <button
                disabled={isSavingProfile}
                onClick={() => setIsProfileModalOpen(false)}
                className="px-4 py-2 border border-slate-200 dark:border-slate-600 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700 rounded-lg text-sm font-semibold transition-colors"
              >
                ยกเลิก
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Global Quick Search & Command Palette */}
      <CommandPalette
        isOpen={isCommandPaletteOpen}
        onClose={() => setIsCommandPaletteOpen(false)}
        tasks={unfilteredTasks}
        users={users}
        onSelectTask={(t) => router.push(`/tasks/${t.id}`)}
        onCreateTask={() => router.push('/tasks/new')}
        onToggleTheme={() => {
          const isDark = document.documentElement.classList.contains('dark');
          if (isDark) {
            document.documentElement.classList.remove('dark');
            localStorage.setItem('worksync_theme', 'light');
          } else {
            document.documentElement.classList.add('dark');
            localStorage.setItem('worksync_theme', 'dark');
          }
        }}
        onSwitchView={(v) => {
          if (v === 'overview') setFilter('dash');
          else if (v === 'my') setFilter('my_tasks');
          else if (v === 'assigned') setFilter('assigned_by_me');
          else if (v === 'involved') setFilter('involved_tasks');
        }}
        onOpenProfile={handleOpenProfileModal}
      />
    </div>
  );
}
