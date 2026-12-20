"use client";

import { Modal } from "@/components/ui/Primitives";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Activity,
  CheckCircle2,
  ClipboardCheck,
  Database,
  FileText,
  KeyRound,
  Loader2,
  Lock,
  RefreshCw,
  Save,
  Search,
  Server,
  Settings,
  Shield,
  ShieldAlert,
  Users,
  X,
} from "lucide-react";
import { useExamVision } from "@/context/ExamVisionContext";
import { DEFAULT_APP_CONFIG, GlobalAppConfig } from "@/lib/appConfig";
import {
  EmptyState,
  PageHeader,
  SectionCard,
  StatCard,
  StatusBadge,
} from "@/components/ui/Primitives";

type AdminSectionTab = "overview" | "users" | "health" | "settings";

interface AdminUserRow {
  id: string;
  name: string;
  email: string;
  role: string;
  department: string;
  plan: string;
  dailyPagesUsed: number;
  monthlyPagesUsed: number;
  customPageLimit: number | null;
  createdAt: string;
}

interface AdminExamRow {
  id: string;
  title: string;
  subject: string;
  gradeLevel: string;
  totalMarks: number;
  createdAt: string;
}

interface AdminSubmissionRow {
  id: string;
  examId: string;
  status: string;
  totalMarks: number;
  maxTotalMarks: number;
  createdAt: string;
}

interface AdminDataPayload {
  appConfig: GlobalAppConfig;
  tables: {
    users: AdminUserRow[];
    exams: AdminExamRow[];
    submissions: AdminSubmissionRow[];
  };
}

function maskEmail(email: string): string {
  const parts = email.split("@");
  if (parts.length !== 2) return "***";
  const local = parts[0];
  const visible = local.length <= 2 ? local[0] || "*" : local.slice(0, 2);
  return `${visible}***@${parts[1]}`;
}

export function OwnerAdminView() {
  const { refreshState, notify } = useExamVision();

  const [activeTab, setActiveTab] = useState<AdminSectionTab>("overview");
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [authorized, setAuthorized] = useState(false);
  const [accessCode, setAccessCode] = useState("");
  const [claiming, setClaiming] = useState(false);
  const [claimError, setClaimError] = useState<string | null>(null);

  const [data, setData] = useState<AdminDataPayload | null>(null);
  const [configDraft, setConfigDraft] = useState<GlobalAppConfig>(DEFAULT_APP_CONFIG);
  const [savingConfig, setSavingConfig] = useState(false);

  const [userSearch, setUserSearch] = useState("");
  const [editingUser, setEditingUser] = useState<AdminUserRow | null>(null);
  const [savingUser, setSavingUser] = useState(false);

  const [healthStatus, setHealthStatus] = useState<{
    checkedAt: string;
    available: boolean;
    latencyMs: number;
    error?: string;
  } | null>(null);
  const [checkingHealth, setCheckingHealth] = useState(false);

  const checkServiceHealth = useCallback(async () => {
    setCheckingHealth(true);
    const start = performance.now();
    try {
      const res = await fetch("/api/health", { cache: "no-store" });
      const latencyMs = Math.round(performance.now() - start);
      const body = await res.json().catch(() => ({}));
      setHealthStatus({
        checkedAt: new Date().toLocaleTimeString(),
        available: res.ok && Boolean(body?.available),
        latencyMs,
        error: res.ok ? undefined : body?.error || `HTTP ${res.status}`,
      });
    } catch {
      setHealthStatus({
        checkedAt: new Date().toLocaleTimeString(),
        available: false,
        latencyMs: Math.round(performance.now() - start),
        error: "Health endpoint unreachable",
      });
    } finally {
      setCheckingHealth(false);
    }
  }, []);

  const loadAdminData = useCallback(async () => {
    setLoading(true);
    setLoadError(false);
    try {
      const res = await fetch("/api/admin", { cache: "no-store" });
      if (res.status === 401 || res.status === 403) {
        setAuthorized(false);
        setData(null);
        return;
      }
      if (!res.ok) {
        setLoadError(true);
        return;
      }
      const payload = (await res.json()) as AdminDataPayload;
      setAuthorized(true);
      setData(payload);
      if (payload.appConfig) {
        setConfigDraft(payload.appConfig);
      }
    } catch {
      setLoadError(true);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAdminData();
    void checkServiceHealth();
  }, [loadAdminData, checkServiceHealth]);

  const handleClaimOwner = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!accessCode.trim()) return;
    setClaiming(true);
    setClaimError(null);
    try {
      const res = await fetch("/api/admin", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "claim_owner", accessCode: accessCode.trim() }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setClaimError(json.error || "Administrator verification failed.");
        return;
      }
      setAccessCode("");
      await refreshState();
      await loadAdminData();
      notify("Administrator access verified.");
    } catch {
      setClaimError("Could not reach administration service.");
    } finally {
      setClaiming(false);
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingConfig(true);
    try {
      const res = await fetch("/api/admin", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "save_app_config",
          config: configDraft,
        }),
      });
      if (!res.ok) {
        notify("Could not save application settings.");
        return;
      }
      const json = await res.json().catch(() => ({}));
      if (json.appConfig) setConfigDraft(json.appConfig);
      await refreshState();
      notify("Application settings saved.");
    } catch {
      notify("Network error while saving settings.");
    } finally {
      setSavingConfig(false);
    }
  };

  const handleSaveUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingUser) return;
    setSavingUser(true);
    try {
      const res = await fetch("/api/admin", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "update_user",
          id: editingUser.id,
          name: editingUser.name,
          department: editingUser.department,
          role: editingUser.role,
          plan: editingUser.plan,
          customPageLimit: editingUser.customPageLimit,
        }),
      });
      if (!res.ok) {
        notify("Could not update user account.");
        return;
      }
      setEditingUser(null);
      await loadAdminData();
      notify("User account updated.");
    } catch {
      notify("Network error while updating user.");
    } finally {
      setSavingUser(false);
    }
  };

  const filteredUsers = useMemo(() => {
    const list = data?.tables?.users || [];
    const q = userSearch.trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      (u) =>
        u.name.toLowerCase().includes(q) ||
        u.department.toLowerCase().includes(q) ||
        u.role.toLowerCase().includes(q)
    );
  }, [data, userSearch]);

  if (loadError) {
    return <SectionCard title="Administration unavailable">
      <p role="alert" className="text-sm text-slate-700">The administration service could not be reached.</p>
      <button className="ev-secondary mt-3" type="button" onClick={() => void loadAdminData()}>Retry administration</button>
    </SectionCard>;
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center py-20 text-sm text-slate-500 gap-2">
        <Loader2 className="w-4 h-4 animate-spin text-indigo-600" />
        <span>Verifying administrator permissions...</span>
      </div>
    );
  }

  if (!authorized) {
    return (
      <div className="max-w-md mx-auto py-10">
        <SectionCard
          title="Restricted Administration"
          description="Administrator privileges are required to view system health, users, and application settings."
        >
          <form onSubmit={handleClaimOwner} className="flex flex-col gap-4">
            <div className="flex items-center gap-2.5 p-3 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900">
              <ShieldAlert className="w-4 h-4 text-amber-600 shrink-0" />
              <span>
                Only authorized platform administrators may access this area.
              </span>
            </div>

            <div>
              <label
                htmlFor="admin-access-code"
                className="block text-xs font-semibold text-slate-700 mb-1.5"
              >
                Administrator Access Key
              </label>
              <div className="relative">
                <KeyRound className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  id="admin-access-code"
                  type="password"
                  value={accessCode}
                  onChange={(e) => setAccessCode(e.target.value)}
                  placeholder="Enter access key"
                  autoComplete="off"
                  className="w-full pl-9 pr-3 py-2 rounded-md border border-slate-300 text-sm text-slate-900 focus:border-indigo-500"
                />
              </div>
            </div>

            {claimError && (
              <p className="text-xs font-medium text-rose-600">{claimError}</p>
            )}

            <button
              type="submit"
              disabled={claiming || !accessCode.trim()}
              className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-md bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-sm font-semibold transition-colors"
            >
              {claiming ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Shield className="w-4 h-4" />
              )}
              <span>Verify Administrator Access</span>
            </button>
          </form>
        </SectionCard>
      </div>
    );
  }

  const usersList = data?.tables?.users || [];
  const examsList = data?.tables?.exams || [];
  const submissionsList = data?.tables?.submissions || [];
  const pendingCount = submissionsList.filter(
    (s) => s.status === "needs_review"
  ).length;

  const tabs: {
    id: AdminSectionTab;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
  }[] = [
    { id: "overview", label: "System Overview", icon: Activity },
    { id: "users", label: "User Management", icon: Users },
    { id: "health", label: "Service Health", icon: Server },
    { id: "settings", label: "Application Settings", icon: Settings },
  ];

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        eyebrow="Restricted Area"
        title="Administration"
        description="Monitor platform health, manage educator accounts, and configure global workspace settings."
        actions={
          <button
            type="button"
            onClick={() => {
              void loadAdminData();
              void checkServiceHealth();
            }}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-md border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold transition-colors"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Refresh</span>
          </button>
        }
      />

      {/* Section Tabs */}
      <div
        role="tablist"
        aria-label="Administration sections"
        className="flex flex-wrap items-center gap-1.5 border-b border-slate-200 pb-3"
      >
        {tabs.map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setActiveTab(tab.id)}
              className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-md text-sm font-semibold transition-colors ${
                active
                  ? "bg-indigo-600 text-white shadow-saas-sm"
                  : "text-slate-600 hover:text-slate-900 hover:bg-slate-100"
              }`}
            >
              <Icon className="w-4 h-4" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* 1. System Overview */}
      {activeTab === "overview" && (
        <div className="flex flex-col gap-6">
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            <StatCard
              label="Registered Accounts"
              value={usersList.length}
              icon={Users}
              tone="blue"
              subtext={`${usersList.filter((u) => u.role === "admin").length} admin · ${usersList.filter((u) => u.role !== "admin").length} educator`}
            />
            <StatCard
              label="Total Exams"
              value={examsList.length}
              icon={FileText}
              tone="indigo"
              subtext="Across all teacher workspaces"
            />
            <StatCard
              label="Graded Submissions"
              value={submissionsList.length}
              icon={ClipboardCheck}
              tone="emerald"
              subtext={`${pendingCount} currently in review queue`}
            />
            <StatCard
              label="Service Status"
              value={healthStatus?.available ? "Healthy" : "Check"}
              icon={Server}
              tone={healthStatus?.available ? "emerald" : "amber"}
              subtext={
                healthStatus
                  ? `Verified ${healthStatus.checkedAt} (${healthStatus.latencyMs}ms)`
                  : "Checking..."
              }
            />
          </div>

          <SectionCard
            title="Platform Architecture"
            description="Current production services active in ExamVision AI."
          >
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-sm">
              <div className="p-4 rounded-lg bg-slate-50 border border-slate-200/80">
                <p className="font-semibold text-slate-900">AI Grading Engine</p>
                <p className="text-xs text-slate-600 mt-1">
                  LLM-only evaluation via NVIDIA NIM API with evidence grounding, rubric version pins, and human review routing.
                </p>
              </div>
              <div className="p-4 rounded-lg bg-slate-50 border border-slate-200/80">
                <p className="font-semibold text-slate-900">Data &amp; Document Isolation</p>
                <p className="text-xs text-slate-600 mt-1">
                  Neon PostgreSQL database with owner-scoped queries and private Vercel Blob storage for all uploaded papers.
                </p>
              </div>
              <div className="p-4 rounded-lg bg-slate-50 border border-slate-200/80">
                <p className="font-semibold text-slate-900">Scheduled Maintenance</p>
                <p className="text-xs text-slate-600 mt-1">
                  Private daily Vercel Schedule automatically purges expired authentication sessions, OTP tokens, and rate-limit buckets.
                </p>
              </div>
            </div>
          </SectionCard>
        </div>
      )}

      {/* 2. User Management */}
      {activeTab === "users" && (
        <SectionCard
          title="Educator & Administrator Accounts"
          description="Sensitive identifiers are masked. Role changes take effect on the user's next request."
          headerRight={
            <div className="relative w-60 max-w-full">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="search"
                value={userSearch}
                onChange={(e) => setUserSearch(e.target.value)}
                placeholder="Search name, dept, role..."
                className="w-full pl-8 pr-3 py-1.5 rounded-md border border-slate-200 text-xs text-slate-900"
              />
            </div>
          }
          bodyClassName="p-0"
        >
          {filteredUsers.length === 0 ? (
            <EmptyState
              icon={Users}
              title="No matching accounts"
              description="Try adjusting your search query."
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/80 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    <th className="py-3 px-4">Name</th>
                    <th className="py-3 px-4">Email (Masked)</th>
                    <th className="py-3 px-4">Role</th>
                    <th className="py-3 px-4">Department</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredUsers.map((u) => (
                    <tr key={u.id} className="hover:bg-slate-50/70">
                      <td className="py-3 px-4 font-semibold text-slate-900">
                        {u.name}
                      </td>
                      <td className="py-3 px-4 font-mono text-xs text-slate-600">
                        {maskEmail(u.email)}
                      </td>
                      <td className="py-3 px-4">
                        <StatusBadge tone={u.role === "admin" ? "indigo" : "slate"}>
                          {u.role === "admin" ? "Admin" : "Teacher"}
                        </StatusBadge>
                      </td>
                      <td className="py-3 px-4 text-slate-600">
                        {u.department || "—"}
                      </td>
                      <td className="py-3 px-4 text-right">
                        <button
                          type="button"
                          onClick={() => setEditingUser({ ...u })}
                          className="px-3 py-1 rounded-md border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700"
                        >
                          Edit
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </SectionCard>
      )}

      {/* 3. Service Health */}
      {activeTab === "health" && (
        <SectionCard
          title="Live Service Health"
          description="Read-only health checks verifying database schema, private storage bindings, and security configuration."
          headerRight={
            <button
              type="button"
              disabled={checkingHealth}
              onClick={checkServiceHealth}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${checkingHealth ? "animate-spin" : ""}`} />
              <span>Run Check</span>
            </button>
          }
        >
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="p-4 rounded-lg border border-slate-200 flex items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                <Database className="w-5 h-5 text-indigo-600 mt-0.5 shrink-0" />
                <div>
                  <p className="text-sm font-semibold text-slate-900">
                    Neon PostgreSQL &amp; Schema Contract
                  </p>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Verified via /api/health schema object check
                  </p>
                </div>
              </div>
              <StatusBadge tone={healthStatus?.available ? "emerald" : "rose"}>
                {healthStatus?.available ? "Operational" : "Issue"}
              </StatusBadge>
            </div>

            <div className="p-4 rounded-lg border border-slate-200 flex items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                <Lock className="w-5 h-5 text-emerald-600 mt-0.5 shrink-0" />
                <div>
                  <p className="text-sm font-semibold text-slate-900">
                    Private Vercel Blob &amp; Secrets
                  </p>
                  <p className="text-xs text-slate-500 mt-0.5">
                    OIDC private storage binding and signing keys verified
                  </p>
                </div>
              </div>
              <StatusBadge tone={healthStatus?.available ? "emerald" : "amber"}>
                {healthStatus?.available ? "Verified" : "Pending"}
              </StatusBadge>
            </div>
          </div>

          {healthStatus && (
            <div className="mt-4 p-3.5 rounded-lg bg-slate-50 border border-slate-200/80 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
              <span className="inline-flex items-center gap-1.5 font-medium">
                <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                Last checked at {healthStatus.checkedAt} · Response latency{" "}
                <strong className="font-mono">{healthStatus.latencyMs}ms</strong>
              </span>
              {healthStatus.error && (
                <span className="text-rose-600 font-semibold">{healthStatus.error}</span>
              )}
            </div>
          )}
        </SectionCard>
      )}

      {/* 4. Application Settings (No Wallets / Payments / Pricing / Raw DB) */}
      {activeTab === "settings" && (
        <SectionCard
          title="Application Settings"
          description="Global workspace banner and operational settings. Legacy payment, wallet, and model-training controls are disabled."
        >
          <form onSubmit={handleSaveSettings} className="flex flex-col gap-5 max-w-2xl">
            <div>
              <label
                htmlFor="announcement-banner"
                className="block text-xs font-semibold text-slate-700 mb-1.5"
              >
                Workspace Announcement Banner
              </label>
              <input
                id="announcement-banner"
                type="text"
                value={configDraft.announcementBanner || ""}
                onChange={(e) =>
                  setConfigDraft((prev) => ({
                    ...prev,
                    announcementBanner: e.target.value,
                  }))
                }
                placeholder="Optional notice displayed at the top of teacher workspaces"
                className="w-full px-3.5 py-2 rounded-md border border-slate-300 text-sm text-slate-900"
              />
            </div>

            <div className="flex items-center justify-between gap-4 p-4 rounded-lg border border-slate-200 bg-slate-50/70">
              <div>
                <p className="text-sm font-semibold text-slate-900">
                  Maintenance Mode
                </p>
                <p className="text-xs text-slate-500 mt-0.5">
                  Temporarily display a maintenance notice for non-admin sessions.
                </p>
              </div>
              <input
                type="checkbox"
                aria-label="Enable maintenance mode"
                checked={Boolean(configDraft.maintenanceMode)}
                onChange={(e) =>
                  setConfigDraft((prev) => ({
                    ...prev,
                    maintenanceMode: e.target.checked,
                  }))
                }
                className="w-4 h-4 accent-indigo-600 rounded"
              />
            </div>

            <div>
              <button
                type="submit"
                disabled={savingConfig}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-md bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-sm font-semibold transition-colors shadow-saas-sm"
              >
                {savingConfig ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Save className="w-4 h-4" />
                )}
                <span>Save Settings</span>
              </button>
            </div>
          </form>
        </SectionCard>
      )}

      {/* Edit User Modal */}
      {editingUser && (
        <Modal label="Edit user account" onDismiss={() => setEditingUser(null)} className="!max-w-md">
          <div className="bg-white rounded-xl border border-slate-200 shadow-2xl w-full max-w-md overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
              <h3 className="font-headline text-base font-semibold text-slate-900">
                Edit User Account
              </h3>
              <button
                type="button"
                onClick={() => setEditingUser(null)}
                aria-label="Close modal"
                className="p-1 rounded-md text-slate-400 hover:text-slate-700 hover:bg-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveUser} className="p-5 flex flex-col gap-4">
              <div>
                <label htmlFor="admin-user-name" className="block text-xs font-semibold text-slate-700 mb-1">
                  Name
                </label>
                <input id="admin-user-name"
                  type="text"
                  value={editingUser.name}
                  onChange={(e) =>
                    setEditingUser({ ...editingUser, name: e.target.value })
                  }
                  className="w-full px-3 py-2 rounded-md border border-slate-300 text-sm"
                />
              </div>

              <div>
                <label htmlFor="admin-user-department" className="block text-xs font-semibold text-slate-700 mb-1">
                  Department
                </label>
                <input id="admin-user-department"
                  type="text"
                  value={editingUser.department}
                  onChange={(e) =>
                    setEditingUser({ ...editingUser, department: e.target.value })
                  }
                  className="w-full px-3 py-2 rounded-md border border-slate-300 text-sm"
                />
              </div>

              <div>
                <label htmlFor="admin-user-role" className="block text-xs font-semibold text-slate-700 mb-1">
                  Role
                </label>
                <select id="admin-user-role"
                  value={editingUser.role}
                  onChange={(e) =>
                    setEditingUser({ ...editingUser, role: e.target.value })
                  }
                  className="w-full px-3 py-2 rounded-md border border-slate-300 text-sm bg-white"
                >
                  <option value="teacher">Teacher</option>
                  <option value="admin">Administrator</option>
                </select>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEditingUser(null)}
                  className="px-3.5 py-2 rounded-md border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingUser}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-md bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-semibold"
                >
                  {savingUser ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Save className="w-3.5 h-3.5" />
                  )}
                  <span>Save Changes</span>
                </button>
              </div>
            </form>
          </div>
        </Modal>
      )}
    </div>
  );
}
