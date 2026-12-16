"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  Database,
  DollarSign,
  Edit3,
  KeyRound,
  Loader2,
  RefreshCw,
  Save,
  Search,
  Settings,
  ShieldAlert,
  Trash2,
  Users,
  X,
} from "lucide-react";
import { useExamVision } from "@/context/ExamVisionContext";
import {
  DEFAULT_APP_CONFIG,
  GlobalAppConfig,
  SubscriptionPlanId,
} from "@/lib/appConfig";
import {
  useAnimatedNumber,
  useVintraModalEntrance,
  useVintraRiseIn,
} from "@/lib/motion";

type AdminTab = "database" | "settings" | "requests";
type DbTableName =
  | "users"
  | "exams"
  | "questions"
  | "submissions"
  | "gradedAnswers"
  | "subscriptionRequests";

interface AdminPayload {
  appConfig: GlobalAppConfig;
  tables: {
    users: {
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
    }[];
    exams: {
      id: string;
      title: string;
      subject: string;
      gradeLevel: string;
      totalMarks: number;
      createdBy: string | null;
      createdAt: string;
    }[];
    questions: {
      id: string;
      examId: string;
      questionNumber: number;
      type: string;
      prompt: string;
      maxMarks: number;
      referenceAnswer: string;
    }[];
    submissions: {
      id: string;
      examId: string;
      studentName: string;
      studentRollNo: string;
      status: string;
      totalMarks: number;
      maxTotalMarks: number;
      createdAt: string;
    }[];
    gradedAnswers: {
      id: string;
      submissionId: string;
      questionId: string;
      ocrText: string;
      awardedMarks: number;
      needsReview: boolean;
      teacherOverridden: boolean;
    }[];
    subscriptionRequests: {
      id: string;
      userId: string;
      userEmail: string;
      userName: string;
      requestedPlan: string;
      organizationName: string;
      notes: string;
      status: string;
      createdAt: string;
    }[];
  };
}

const TABLE_LABELS: Record<DbTableName, string> = {
  users: "Users & Quotas",
  exams: "Exams",
  questions: "Questions",
  submissions: "Submissions",
  gradedAnswers: "Graded Answers",
  subscriptionRequests: "Plan Requests",
};

export function OwnerAdminView() {
  const { refreshState, notify } = useExamVision();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const editModalRef = useRef<HTMLDivElement | null>(null);

  const [loading, setLoading] = useState(true);
  const [needsClaim, setNeedsClaim] = useState(false);
  const [zeroAdmins, setZeroAdmins] = useState(false);
  const [accessCode, setAccessCode] = useState("");
  const [claimError, setClaimError] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<AdminTab>("database");
  const [selectedTable, setSelectedTable] = useState<DbTableName>("users");
  const [searchQuery, setSearchQuery] = useState("");
  const [adminData, setAdminData] = useState<AdminPayload | null>(null);
  const [configDraft, setConfigDraft] = useState<GlobalAppConfig>(DEFAULT_APP_CONFIG);
  const [busyAction, setBusyAction] = useState(false);

  const [editingRow, setEditingRow] = useState<{
    table: DbTableName;
    data: Record<string, unknown>;
  } | null>(null);

  useVintraRiseIn(containerRef, [loading, needsClaim, activeTab]);
  useVintraModalEntrance(editModalRef, Boolean(editingRow));

  const fetchAdminData = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/admin", { cache: "no-store" });
      const data = await res.json();
      if (res.status === 403 && data.canClaimOwner) {
        setNeedsClaim(true);
        setZeroAdmins(Boolean(data.zeroAdminsInDb));
        return;
      }
      if (res.ok) {
        setNeedsClaim(false);
        setAdminData(data);
        setConfigDraft(data.appConfig || DEFAULT_APP_CONFIG);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchAdminData();
  }, [fetchAdminData]);

  const handleClaimOwner = async (e: React.FormEvent) => {
    e.preventDefault();
    setClaimError(null);
    setBusyAction(true);
    try {
      const res = await fetch("/api/admin", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "claim_owner", accessCode }),
      });
      const data = await res.json();
      if (!res.ok) {
        setClaimError(data.error || "Could not unlock Owner Console.");
        return;
      }
      await refreshState();
      await fetchAdminData();
      notify("Owner privileges activated on your account.");
    } finally {
      setBusyAction(false);
    }
  };

  const handleDeleteRow = async (table: DbTableName, id: string) => {
    setBusyAction(true);
    try {
      const res = await fetch("/api/admin", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "delete_row", table, id }),
      });
      const data = await res.json();
      if (!res.ok) {
        notify(data.error || "Could not delete record.");
        return;
      }
      notify(`Deleted record ${id} from ${TABLE_LABELS[table]}.`);
      await Promise.all([fetchAdminData(), refreshState()]);
    } finally {
      setBusyAction(false);
    }
  };

  const handleSaveEditedRow = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingRow) return;
    setBusyAction(true);
    const actionMap: Record<DbTableName, string> = {
      users: "update_user",
      exams: "update_exam",
      questions: "update_question",
      submissions: "update_submission",
      gradedAnswers: "update_graded_answer",
      subscriptionRequests: "handle_subscription_request",
    };

    try {
      const res = await fetch("/api/admin", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: actionMap[editingRow.table],
          ...editingRow.data,
        }),
      });
      if (res.ok) {
        notify(`Saved changes to ${TABLE_LABELS[editingRow.table]}.`);
        setEditingRow(null);
        await Promise.all([fetchAdminData(), refreshState()]);
      }
    } finally {
      setBusyAction(false);
    }
  };

  const handleSaveAppConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyAction(true);
    try {
      const res = await fetch("/api/admin", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "save_app_config", config: configDraft }),
      });
      if (res.ok) {
        notify("Live app settings & subscription limits updated!");
        await Promise.all([fetchAdminData(), refreshState()]);
      }
    } finally {
      setBusyAction(false);
    }
  };

  const handleSubscriptionDecision = async (
    id: string,
    decision: "approved" | "rejected"
  ) => {
    setBusyAction(true);
    try {
      const res = await fetch("/api/admin", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "handle_subscription_request",
          id,
          decision,
        }),
      });
      if (res.ok) {
        notify(
          decision === "approved"
            ? "Approved & activated user subscription!"
            : "Marked request as rejected."
        );
        await Promise.all([fetchAdminData(), refreshState()]);
      }
    } finally {
      setBusyAction(false);
    }
  };

  const tables = adminData?.tables;
  const totalUsers = tables?.users.length ?? 0;
  const paidUsers =
    tables?.users.filter((u) => u.plan && u.plan !== "free").length ?? 0;
  const estimatedMrr = useMemo(() => {
    if (!tables) return 0;
    return tables.users.reduce((sum, u) => {
      if (u.plan === "pro_monthly") return sum + configDraft.plans.pro_monthly.priceUsd;
      if (u.plan === "pro_yearly")
        return sum + configDraft.plans.pro_yearly.priceUsd / 12;
      if (u.plan === "organization") return sum + configDraft.plans.organization.priceUsd;
      return sum;
    }, 0);
  }, [tables, configDraft]);
  const pendingReqCount =
    tables?.subscriptionRequests.filter((r) => r.status === "pending").length ?? 0;

  const animUsers = useAnimatedNumber(totalUsers, 650, 0);
  const animPaid = useAnimatedNumber(paidUsers, 650, 0);
  const animMrr = useAnimatedNumber(estimatedMrr, 750, 0);
  const animPapers = useAnimatedNumber(tables?.submissions.length ?? 0, 750, 0);

  const filteredTableRows = useMemo(() => {
    if (!tables) return [];
    const list = tables[selectedTable] as Record<string, unknown>[];
    const q = searchQuery.trim().toLowerCase();
    if (!q) return list;
    return list.filter((row) =>
      Object.values(row).some((val) =>
        String(val ?? "")
          .toLowerCase()
          .includes(q)
      )
    );
  }, [tables, selectedTable, searchQuery]);

  if (loading) {
    return (
      <div className="py-16 flex items-center justify-center gap-2 text-sm font-semibold text-light-on-surface-variant">
        <Loader2 className="w-4 h-4 animate-spin text-light-primary" />
        <span>Loading Owner Control Center...</span>
      </div>
    );
  }

  if (needsClaim) {
    return (
      <div
        ref={containerRef}
        className="max-w-md mx-auto my-10 bg-light-surface-container-lowest border border-light-outline-variant rounded-lg p-6 shadow-md flex flex-col gap-4"
      >
        <div className="flex items-center gap-2.5">
          <span className="w-10 h-10 rounded-md bg-sidebar text-sky-300 flex items-center justify-center">
            <KeyRound className="w-5 h-5" />
          </span>
          <div>
            <h2 className="font-headline text-lg font-bold">Owner Control Center</h2>
            <p className="text-xs text-light-on-surface-variant">
              {zeroAdmins
                ? "No owner account has been claimed yet. Activate Owner access below."
                : "Enter your Owner Access Key (AUTH_SECRET) to unlock database & app controls."}
            </p>
          </div>
        </div>

        <form onSubmit={handleClaimOwner} className="flex flex-col gap-3">
          {!zeroAdmins && (
            <input
              type="password"
              required
              value={accessCode}
              onChange={(e) => setAccessCode(e.target.value)}
              placeholder="Enter Owner Access Key..."
              className="px-3.5 py-2.5 rounded border border-light-outline-variant text-sm"
            />
          )}
          {claimError && (
            <p className="text-xs text-light-error bg-red-50 border border-red-200 px-3 py-2 rounded">
              {claimError}
            </p>
          )}
          <button
            type="submit"
            disabled={busyAction}
            className="w-full py-2.5 rounded bg-light-primary text-white hover:bg-light-primary-container text-sm font-semibold shadow-sm"
          >
            {busyAction ? "Activating..." : "Activate Owner Access"}
          </button>
        </form>
      </div>
    );
  }

  return (
    <div ref={containerRef} className="flex flex-col gap-6">
      {/* Executive KPI Header */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <article
          data-vintra-rise
          className="vintra-glass-card bg-light-surface-container-lowest border border-light-outline-variant rounded-md p-5 shadow-sm flex flex-col gap-2"
        >
          <div className="flex items-center justify-between text-xs font-semibold text-light-on-surface-variant">
            <span>Registered Users</span>
            <Users className="w-4 h-4 text-light-primary" />
          </div>
          <p className="font-headline text-3xl font-bold tabular-nums">{animUsers}</p>
        </article>

        <article
          data-vintra-rise
          data-vintra-delay="60"
          className="vintra-glass-card bg-light-surface-container-lowest border border-light-outline-variant rounded-md p-5 shadow-sm flex flex-col gap-2"
        >
          <div className="flex items-center justify-between text-xs font-semibold text-light-on-surface-variant">
            <span>Paid Subscribers</span>
            <Check className="w-4 h-4 text-light-emerald" />
          </div>
          <p className="font-headline text-3xl font-bold tabular-nums">{animPaid}</p>
        </article>

        <article
          data-vintra-rise
          data-vintra-delay="120"
          className="vintra-glass-card bg-light-surface-container-lowest border border-light-outline-variant rounded-md p-5 shadow-sm flex flex-col gap-2"
        >
          <div className="flex items-center justify-between text-xs font-semibold text-light-on-surface-variant">
            <span>Est. Monthly Revenue</span>
            <DollarSign className="w-4 h-4 text-light-emerald" />
          </div>
          <p className="font-headline text-3xl font-bold tabular-nums">${animMrr}</p>
        </article>

        <article
          data-vintra-rise
          data-vintra-delay="180"
          className="vintra-glass-card bg-light-surface-container-lowest border border-light-outline-variant rounded-md p-5 shadow-sm flex flex-col gap-2"
        >
          <div className="flex items-center justify-between text-xs font-semibold text-light-on-surface-variant">
            <span>Total Graded Papers</span>
            <Database className="w-4 h-4 text-light-primary" />
          </div>
          <p className="font-headline text-3xl font-bold tabular-nums">{animPapers}</p>
        </article>
      </section>

      {/* Sub-Navigation Bar */}
      <div
        data-vintra-rise
        data-vintra-delay="120"
        className="bg-light-surface-container-lowest border border-light-outline-variant rounded-md p-3 shadow-sm flex flex-wrap items-center justify-between gap-3"
      >
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setActiveTab("database")}
            className={`inline-flex items-center gap-2 px-3.5 py-2 rounded text-xs sm:text-sm font-semibold transition-colors ${
              activeTab === "database"
                ? "bg-light-primary text-white"
                : "bg-light-surface-container-low text-light-on-surface hover:bg-light-surface-container"
            }`}
          >
            <Database className="w-4 h-4" />
            <span>Database Explorer &amp; Editor</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab("settings")}
            className={`inline-flex items-center gap-2 px-3.5 py-2 rounded text-xs sm:text-sm font-semibold transition-colors ${
              activeTab === "settings"
                ? "bg-light-primary text-white"
                : "bg-light-surface-container-low text-light-on-surface hover:bg-light-surface-container"
            }`}
          >
            <Settings className="w-4 h-4" />
            <span>Live App &amp; Pricing Settings</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab("requests")}
            className={`inline-flex items-center gap-2 px-3.5 py-2 rounded text-xs sm:text-sm font-semibold transition-colors ${
              activeTab === "requests"
                ? "bg-light-primary text-white"
                : "bg-light-surface-container-low text-light-on-surface hover:bg-light-surface-container"
            }`}
          >
            <ShieldAlert className="w-4 h-4" />
            <span>Subscription Requests</span>
            {pendingReqCount > 0 && (
              <span className="px-2 py-0.5 rounded-full bg-amber-400 text-slate-950 font-mono text-xs font-bold">
                {pendingReqCount}
              </span>
            )}
          </button>
        </div>

        <button
          type="button"
          onClick={fetchAdminData}
          className="inline-flex items-center gap-1.5 px-3 py-2 rounded border border-light-outline-variant text-xs font-semibold hover:bg-light-surface-container-low"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          <span>Refresh Database</span>
        </button>
      </div>

      {/* TAB 1: Live Database Explorer & Direct Row Editor */}
      {activeTab === "database" && tables && (
        <section
          data-vintra-rise
          className="bg-light-surface-container-lowest border border-light-outline-variant rounded-md shadow-sm flex flex-col"
        >
          <div className="p-4 border-b border-light-outline-variant flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1.5">
              {(Object.keys(TABLE_LABELS) as DbTableName[]).map((tbl) => (
                <button
                  key={tbl}
                  type="button"
                  onClick={() => setSelectedTable(tbl)}
                  className={`px-3 py-1.5 rounded text-xs font-semibold transition-colors ${
                    selectedTable === tbl
                      ? "bg-sidebar text-white"
                      : "bg-light-surface-container-low text-light-on-surface-variant hover:bg-light-surface-container"
                  }`}
                >
                  {TABLE_LABELS[tbl]} ({tables[tbl].length})
                </button>
              ))}
            </div>

            <div className="relative min-w-[230px]">
              <Search className="w-3.5 h-3.5 text-light-outline absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={`Filter ${TABLE_LABELS[selectedTable]}...`}
                className="w-full pl-8 pr-3 py-1.5 rounded border border-light-outline-variant text-xs"
              />
            </div>
          </div>

          <div className="overflow-x-auto">
            {filteredTableRows.length === 0 ? (
              <div className="p-10 text-center text-sm text-light-on-surface-variant">
                No records found in <strong>{TABLE_LABELS[selectedTable]}</strong>.
              </div>
            ) : (
              <table className="w-full text-left border-collapse text-xs min-w-[760px]">
                <thead className="bg-light-surface-container-low border-b border-light-outline-variant text-light-on-surface-variant">
                  <tr>
                    {Object.keys(filteredTableRows[0]).map((col) => (
                      <th key={col} className="px-3.5 py-2.5 font-semibold">
                        {col}
                      </th>
                    ))}
                    <th className="px-3.5 py-2.5 font-semibold text-right">
                      Direct Actions
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-light-outline-variant">
                  {filteredTableRows.map((row) => {
                    const rowId = String(row.id || "");
                    return (
                      <tr key={rowId} className="hover:bg-light-surface-container-low">
                        {Object.entries(row).map(([col, val]) => (
                          <td
                            key={col}
                            className="px-3.5 py-2.5 max-w-[220px] truncate font-mono text-[11px]"
                            title={String(val ?? "")}
                          >
                            {typeof val === "boolean"
                              ? val
                                ? "true"
                                : "false"
                              : String(val ?? "—")}
                          </td>
                        ))}
                        <td className="px-3.5 py-2.5 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            {selectedTable !== "subscriptionRequests" && (
                              <button
                                type="button"
                                onClick={() =>
                                  setEditingRow({
                                    table: selectedTable,
                                    data: { ...row, resetUsage: false },
                                  })
                                }
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-light-primary/10 text-light-primary hover:bg-light-primary hover:text-white font-semibold transition-colors"
                              >
                                <Edit3 className="w-3 h-3" />
                                <span>Edit</span>
                              </button>
                            )}
                            <button
                              type="button"
                              disabled={busyAction}
                              onClick={() => handleDeleteRow(selectedTable, rowId)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-red-50 text-light-error hover:bg-light-error hover:text-white font-semibold transition-colors"
                            >
                              <Trash2 className="w-3 h-3" />
                              <span>Delete</span>
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        </section>
      )}

      {/* TAB 2: Live App & Pricing Settings */}
      {activeTab === "settings" && (
        <form
          data-vintra-rise
          onSubmit={handleSaveAppConfig}
          className="bg-light-surface-container-lowest border border-light-outline-variant rounded-md p-6 shadow-sm flex flex-col gap-6"
        >
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-light-outline-variant pb-4">
            <div>
              <h3 className="font-headline text-lg font-bold text-light-on-surface">
                Live Application &amp; Subscription Controls
              </h3>
              <p className="text-xs text-light-on-surface-variant">
                Changes saved here apply immediately across the entire live app without
                redeploying.
              </p>
            </div>
            <button
              type="submit"
              disabled={busyAction}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded bg-light-primary text-white hover:bg-light-primary-container text-xs sm:text-sm font-semibold shadow-sm"
            >
              <Save className="w-4 h-4" />
              <span>{busyAction ? "Saving..." : "Save Live Settings"}</span>
            </button>
          </div>

          {/* Global Switches & Announcement Banner */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="md:col-span-2 flex flex-col gap-1">
              <label className="text-xs font-semibold">
                Global Top Announcement Banner (leave blank to hide)
              </label>
              <input
                type="text"
                value={configDraft.announcementBanner}
                onChange={(e) =>
                  setConfigDraft((prev) => ({
                    ...prev,
                    announcementBanner: e.target.value,
                  }))
                }
                placeholder="e.g. Midterm Exam Season Discount: 34% off Annual Educator Pro!"
                className="px-3 py-2 rounded border border-light-outline-variant text-sm"
              />
            </div>

            <div className="flex flex-col justify-center gap-2 bg-light-surface-container-low p-3 rounded border border-light-outline-variant">
              <label className="inline-flex items-center gap-2 text-xs font-semibold cursor-pointer">
                <input
                  type="checkbox"
                  checked={configDraft.signupsEnabled}
                  onChange={(e) =>
                    setConfigDraft((prev) => ({
                      ...prev,
                      signupsEnabled: e.target.checked,
                    }))
                  }
                />
                <span>Allow New User Sign-Ups</span>
              </label>
              <label className="inline-flex items-center gap-2 text-xs font-semibold cursor-pointer">
                <input
                  type="checkbox"
                  checked={configDraft.maintenanceMode}
                  onChange={(e) =>
                    setConfigDraft((prev) => ({
                      ...prev,
                      maintenanceMode: e.target.checked,
                    }))
                  }
                />
                <span>Maintenance Mode Banner</span>
              </label>
            </div>
          </div>

          {/* Plan Prices & Page Limits */}
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
            {/* Free */}
            <div className="p-4 rounded border border-light-outline-variant bg-light-surface flex flex-col gap-3">
              <h4 className="text-sm font-bold">Free Starter</h4>
              <div className="flex flex-col gap-1">
                <label className="text-[11px] font-semibold">Daily Free Page Limit</label>
                <input
                  type="number"
                  min={1}
                  value={configDraft.plans.free.dailyPageLimit}
                  onChange={(e) =>
                    setConfigDraft((prev) => ({
                      ...prev,
                      plans: {
                        ...prev.plans,
                        free: {
                          ...prev.plans.free,
                          dailyPageLimit: Number(e.target.value) || 10,
                        },
                      },
                    }))
                  }
                  className="px-2.5 py-1.5 rounded border border-light-outline-variant text-sm font-mono"
                />
              </div>
            </div>

            {/* Monthly */}
            <div className="p-4 rounded border border-light-outline-variant bg-light-surface flex flex-col gap-3">
              <h4 className="text-sm font-bold">Educator Pro (Monthly)</h4>
              <div className="flex flex-col gap-1">
                <label className="text-[11px] font-semibold">Monthly Price ($ USD)</label>
                <input
                  type="number"
                  min={1}
                  value={configDraft.plans.pro_monthly.priceUsd}
                  onChange={(e) =>
                    setConfigDraft((prev) => ({
                      ...prev,
                      plans: {
                        ...prev.plans,
                        pro_monthly: {
                          ...prev.plans.pro_monthly,
                          priceUsd: Number(e.target.value) || 10,
                        },
                      },
                    }))
                  }
                  className="px-2.5 py-1.5 rounded border border-light-outline-variant text-sm font-mono"
                />
              </div>
              <div className="flex flex-col gap-1">
                <label className="text-[11px] font-semibold">Monthly Page Limit</label>
                <input
                  type="number"
                  min={10}
                  value={configDraft.plans.pro_monthly.monthlyPageLimit}
                  onChange={(e) =>
                    setConfigDraft((prev) => ({
                      ...prev,
                      plans: {
                        ...prev.plans,
                        pro_monthly: {
                          ...prev.plans.pro_monthly,
                          monthlyPageLimit: Number(e.target.value) || 1200,
                        },
                      },
                    }))
                  }
                  className="px-2.5 py-1.5 rounded border border-light-outline-variant text-sm font-mono"
                />
              </div>
            </div>

            {/* Yearly */}
            <div className="p-4 rounded border border-light-outline-variant bg-light-surface flex flex-col gap-3">
              <h4 className="text-sm font-bold">Educator Pro (Yearly)</h4>
              <div className="flex flex-col gap-1">
                <label className="text-[11px] font-semibold">Annual Price ($ USD)</label>
                <input
                  type="number"
                  min={1}
                  value={configDraft.plans.pro_yearly.priceUsd}
                  onChange={(e) => {
                    const yr = Number(e.target.value) || 79;
                    setConfigDraft((prev) => ({
                      ...prev,
                      plans: {
                        ...prev.plans,
                        pro_yearly: {
                          ...prev.plans.pro_yearly,
                          priceUsd: yr,
                          monthlyEquivalentUsd: Number((yr / 12).toFixed(2)),
                        },
                      },
                    }));
                  }}
                  className="px-2.5 py-1.5 rounded border border-light-outline-variant text-sm font-mono"
                />
              </div>
              <div className="flex flex-col gap-1">
                <label className="text-[11px] font-semibold">Monthly Page Limit</label>
                <input
                  type="number"
                  min={10}
                  value={configDraft.plans.pro_yearly.monthlyPageLimit}
                  onChange={(e) =>
                    setConfigDraft((prev) => ({
                      ...prev,
                      plans: {
                        ...prev.plans,
                        pro_yearly: {
                          ...prev.plans.pro_yearly,
                          monthlyPageLimit: Number(e.target.value) || 1500,
                        },
                      },
                    }))
                  }
                  className="px-2.5 py-1.5 rounded border border-light-outline-variant text-sm font-mono"
                />
              </div>
            </div>

            {/* Organization */}
            <div className="p-4 rounded border border-light-outline-variant bg-light-surface flex flex-col gap-3">
              <h4 className="text-sm font-bold">School &amp; Organization</h4>
              <div className="grid grid-cols-2 gap-2">
                <div className="flex flex-col gap-1">
                  <label className="text-[11px] font-semibold">$/Mo</label>
                  <input
                    type="number"
                    min={1}
                    value={configDraft.plans.organization.priceUsd}
                    onChange={(e) =>
                      setConfigDraft((prev) => ({
                        ...prev,
                        plans: {
                          ...prev.plans,
                          organization: {
                            ...prev.plans.organization,
                            priceUsd: Number(e.target.value) || 29,
                          },
                        },
                      }))
                    }
                    className="px-2 py-1.5 rounded border border-light-outline-variant text-sm font-mono"
                  />
                </div>
                <div className="flex flex-col gap-1">
                  <label className="text-[11px] font-semibold">$/Yr</label>
                  <input
                    type="number"
                    min={1}
                    value={configDraft.plans.organization.yearlyPriceUsd}
                    onChange={(e) =>
                      setConfigDraft((prev) => ({
                        ...prev,
                        plans: {
                          ...prev.plans,
                          organization: {
                            ...prev.plans.organization,
                            yearlyPriceUsd: Number(e.target.value) || 279,
                          },
                        },
                      }))
                    }
                    className="px-2 py-1.5 rounded border border-light-outline-variant text-sm font-mono"
                  />
                </div>
              </div>
              <div className="flex flex-col gap-1">
                <label className="text-[11px] font-semibold">Shared Monthly Pages</label>
                <input
                  type="number"
                  min={100}
                  value={configDraft.plans.organization.monthlyPageLimit}
                  onChange={(e) =>
                    setConfigDraft((prev) => ({
                      ...prev,
                      plans: {
                        ...prev.plans,
                        organization: {
                          ...prev.plans.organization,
                          monthlyPageLimit: Number(e.target.value) || 6000,
                        },
                      },
                    }))
                  }
                  className="px-2.5 py-1.5 rounded border border-light-outline-variant text-sm font-mono"
                />
              </div>
            </div>
          </div>

          {/* Optional Direct Payment / Checkout Links */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 border-t border-light-outline-variant pt-4">
            <div className="flex flex-col gap-1">
              <label className="text-xs font-semibold">
                Monthly Checkout Link (optional Stripe / Payoneer URL)
              </label>
              <input
                type="url"
                value={configDraft.checkoutUrls.pro_monthly}
                onChange={(e) =>
                  setConfigDraft((prev) => ({
                    ...prev,
                    checkoutUrls: {
                      ...prev.checkoutUrls,
                      pro_monthly: e.target.value,
                    },
                  }))
                }
                placeholder="https://buy.stripe.com/..."
                className="px-3 py-2 rounded border border-light-outline-variant text-xs font-mono"
              />
            </div>
            <div className="flex flex-col gap-1">
              <label className="text-xs font-semibold">
                Annual Checkout Link (optional)
              </label>
              <input
                type="url"
                value={configDraft.checkoutUrls.pro_yearly}
                onChange={(e) =>
                  setConfigDraft((prev) => ({
                    ...prev,
                    checkoutUrls: {
                      ...prev.checkoutUrls,
                      pro_yearly: e.target.value,
                    },
                  }))
                }
                placeholder="https://buy.stripe.com/..."
                className="px-3 py-2 rounded border border-light-outline-variant text-xs font-mono"
              />
            </div>
            <div className="flex flex-col gap-1">
              <label className="text-xs font-semibold">
                Organization Checkout Link (optional)
              </label>
              <input
                type="url"
                value={configDraft.checkoutUrls.organization}
                onChange={(e) =>
                  setConfigDraft((prev) => ({
                    ...prev,
                    checkoutUrls: {
                      ...prev.checkoutUrls,
                      organization: e.target.value,
                    },
                  }))
                }
                placeholder="https://buy.stripe.com/..."
                className="px-3 py-2 rounded border border-light-outline-variant text-xs font-mono"
              />
            </div>
          </div>
        </form>
      )}

      {/* TAB 3: Subscription Upgrade Requests */}
      {activeTab === "requests" && tables && (
        <section
          data-vintra-rise
          className="bg-light-surface-container-lowest border border-light-outline-variant rounded-md p-5 shadow-sm flex flex-col gap-4"
        >
          <h3 className="font-headline text-base font-bold">
            Teacher &amp; School Subscription Requests ({tables.subscriptionRequests.length})
          </h3>
          {tables.subscriptionRequests.length === 0 ? (
            <p className="text-sm text-light-on-surface-variant py-6 text-center">
              No subscription upgrade requests yet.
            </p>
          ) : (
            <div className="flex flex-col gap-3">
              {tables.subscriptionRequests.map((req) => (
                <div
                  key={req.id}
                  className="p-4 rounded border border-light-outline-variant bg-light-surface flex flex-wrap items-center justify-between gap-4"
                >
                  <div className="flex flex-col gap-0.5">
                    <div className="flex items-center gap-2">
                      <span className="font-semibold text-sm">{req.userName}</span>
                      <span className="text-xs font-mono text-light-on-surface-variant">
                        ({req.userEmail})
                      </span>
                      <span className="px-2 py-0.5 rounded-full bg-light-secondary-container text-light-primary text-[11px] font-bold uppercase">
                        {req.requestedPlan}
                      </span>
                    </div>
                    {req.organizationName && (
                      <span className="text-xs text-light-on-surface-variant">
                        Organization: <strong>{req.organizationName}</strong>
                      </span>
                    )}
                    {req.notes && (
                      <span className="text-xs text-light-on-surface-variant">
                        Note: {req.notes}
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-2">
                    {req.status === "pending" ? (
                      <>
                        <button
                          type="button"
                          disabled={busyAction}
                          onClick={() => handleSubscriptionDecision(req.id, "approved")}
                          className="px-3.5 py-1.5 rounded bg-light-emerald text-white text-xs font-semibold shadow-xs"
                        >
                          Approve &amp; Activate Plan
                        </button>
                        <button
                          type="button"
                          disabled={busyAction}
                          onClick={() => handleSubscriptionDecision(req.id, "rejected")}
                          className="px-3 py-1.5 rounded border border-red-200 text-light-error text-xs font-semibold"
                        >
                          Reject
                        </button>
                      </>
                    ) : (
                      <span className="px-2.5 py-1 rounded-full bg-light-surface-container text-xs font-bold uppercase">
                        {req.status}
                      </span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Direct Row Edit Modal */}
      {editingRow && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4">
          <div
            ref={editModalRef}
            className="bg-white rounded-lg border border-light-outline-variant shadow-2xl max-w-lg w-full p-6 flex flex-col gap-4 max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-headline text-lg font-bold">
                Modify {TABLE_LABELS[editingRow.table]} Record
              </h3>
              <button
                type="button"
                onClick={() => setEditingRow(null)}
                className="p-1 rounded hover:bg-light-surface-container-low"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveEditedRow} className="flex flex-col gap-3">
              {editingRow.table === "users" && (
                <>
                  <label className="flex flex-col gap-1 text-xs font-semibold">
                    Full Name
                    <input
                      type="text"
                      value={String(editingRow.data.name || "")}
                      onChange={(e) =>
                        setEditingRow((prev) =>
                          prev ? { ...prev, data: { ...prev.data, name: e.target.value } } : null
                        )
                      }
                      className="px-3 py-2 rounded border border-light-outline-variant text-sm"
                    />
                  </label>
                  <label className="flex flex-col gap-1 text-xs font-semibold">
                    School / Department
                    <input
                      type="text"
                      value={String(editingRow.data.department || "")}
                      onChange={(e) =>
                        setEditingRow((prev) =>
                          prev
                            ? { ...prev, data: { ...prev.data, department: e.target.value } }
                            : null
                        )
                      }
                      className="px-3 py-2 rounded border border-light-outline-variant text-sm"
                    />
                  </label>
                  <div className="grid grid-cols-2 gap-3">
                    <label className="flex flex-col gap-1 text-xs font-semibold">
                      Role
                      <select
                        value={String(editingRow.data.role || "teacher")}
                        onChange={(e) =>
                          setEditingRow((prev) =>
                            prev ? { ...prev, data: { ...prev.data, role: e.target.value } } : null
                          )
                        }
                        className="px-3 py-2 rounded border border-light-outline-variant text-sm"
                      >
                        <option value="teacher">teacher</option>
                        <option value="admin">admin (Owner)</option>
                      </select>
                    </label>
                    <label className="flex flex-col gap-1 text-xs font-semibold">
                      Subscription Plan
                      <select
                        value={String(editingRow.data.plan || "free")}
                        onChange={(e) =>
                          setEditingRow((prev) =>
                            prev
                              ? {
                                  ...prev,
                                  data: {
                                    ...prev.data,
                                    plan: e.target.value as SubscriptionPlanId,
                                  },
                                }
                              : null
                          )
                        }
                        className="px-3 py-2 rounded border border-light-outline-variant text-sm"
                      >
                        <option value="free">Free Starter (10/day)</option>
                        <option value="pro_monthly">Educator Pro ($10/mo)</option>
                        <option value="pro_yearly">Educator Pro Annual ($79/yr)</option>
                        <option value="organization">School &amp; Organization ($29/mo)</option>
                      </select>
                    </label>
                  </div>
                  <label className="flex flex-col gap-1 text-xs font-semibold">
                    Custom Page Quota Override (leave empty for plan default)
                    <input
                      type="number"
                      min={0}
                      value={
                        editingRow.data.customPageLimit === null ||
                        editingRow.data.customPageLimit === undefined
                          ? ""
                          : String(editingRow.data.customPageLimit)
                      }
                      onChange={(e) =>
                        setEditingRow((prev) =>
                          prev
                            ? {
                                ...prev,
                                data: { ...prev.data, customPageLimit: e.target.value },
                              }
                            : null
                        )
                      }
                      placeholder="Default plan quota"
                      className="px-3 py-2 rounded border border-light-outline-variant text-sm font-mono"
                    />
                  </label>
                  <label className="inline-flex items-center gap-2 text-xs font-semibold pt-1">
                    <input
                      type="checkbox"
                      checked={Boolean(editingRow.data.resetUsage)}
                      onChange={(e) =>
                        setEditingRow((prev) =>
                          prev
                            ? {
                                ...prev,
                                data: { ...prev.data, resetUsage: e.target.checked },
                              }
                            : null
                        )
                      }
                    />
                    <span>Reset today&apos;s and this month&apos;s used page counters to 0</span>
                  </label>
                </>
              )}

              {editingRow.table === "exams" && (
                <>
                  <label className="flex flex-col gap-1 text-xs font-semibold">
                    Exam Title
                    <input
                      type="text"
                      value={String(editingRow.data.title || "")}
                      onChange={(e) =>
                        setEditingRow((prev) =>
                          prev ? { ...prev, data: { ...prev.data, title: e.target.value } } : null
                        )
                      }
                      className="px-3 py-2 rounded border border-light-outline-variant text-sm"
                    />
                  </label>
                  <div className="grid grid-cols-2 gap-3">
                    <label className="flex flex-col gap-1 text-xs font-semibold">
                      Subject
                      <input
                        type="text"
                        value={String(editingRow.data.subject || "")}
                        onChange={(e) =>
                          setEditingRow((prev) =>
                            prev
                              ? { ...prev, data: { ...prev.data, subject: e.target.value } }
                              : null
                          )
                        }
                        className="px-3 py-2 rounded border border-light-outline-variant text-sm"
                      />
                    </label>
                    <label className="flex flex-col gap-1 text-xs font-semibold">
                      Total Marks
                      <input
                        type="number"
                        step="0.5"
                        value={String(editingRow.data.totalMarks || 0)}
                        onChange={(e) =>
                          setEditingRow((prev) =>
                            prev
                              ? {
                                  ...prev,
                                  data: { ...prev.data, totalMarks: Number(e.target.value) },
                                }
                              : null
                          )
                        }
                        className="px-3 py-2 rounded border border-light-outline-variant text-sm font-mono"
                      />
                    </label>
                  </div>
                </>
              )}

              {editingRow.table === "questions" && (
                <>
                  <label className="flex flex-col gap-1 text-xs font-semibold">
                    Question Prompt
                    <textarea
                      rows={3}
                      value={String(editingRow.data.prompt || "")}
                      onChange={(e) =>
                        setEditingRow((prev) =>
                          prev
                            ? { ...prev, data: { ...prev.data, prompt: e.target.value } }
                            : null
                        )
                      }
                      className="px-3 py-2 rounded border border-light-outline-variant text-sm"
                    />
                  </label>
                  <label className="flex flex-col gap-1 text-xs font-semibold">
                    Reference Answer
                    <input
                      type="text"
                      value={String(editingRow.data.referenceAnswer || "")}
                      onChange={(e) =>
                        setEditingRow((prev) =>
                          prev
                            ? {
                                ...prev,
                                data: { ...prev.data, referenceAnswer: e.target.value },
                              }
                            : null
                        )
                      }
                      className="px-3 py-2 rounded border border-light-outline-variant text-sm"
                    />
                  </label>
                </>
              )}

              {editingRow.table === "submissions" && (
                <>
                  <div className="grid grid-cols-2 gap-3">
                    <label className="flex flex-col gap-1 text-xs font-semibold">
                      Student Name
                      <input
                        type="text"
                        value={String(editingRow.data.studentName || "")}
                        onChange={(e) =>
                          setEditingRow((prev) =>
                            prev
                              ? {
                                  ...prev,
                                  data: { ...prev.data, studentName: e.target.value },
                                }
                              : null
                          )
                        }
                        className="px-3 py-2 rounded border border-light-outline-variant text-sm"
                      />
                    </label>
                    <label className="flex flex-col gap-1 text-xs font-semibold">
                      Roll Number
                      <input
                        type="text"
                        value={String(editingRow.data.studentRollNo || "")}
                        onChange={(e) =>
                          setEditingRow((prev) =>
                            prev
                              ? {
                                  ...prev,
                                  data: { ...prev.data, studentRollNo: e.target.value },
                                }
                              : null
                          )
                        }
                        className="px-3 py-2 rounded border border-light-outline-variant text-sm font-mono"
                      />
                    </label>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <label className="flex flex-col gap-1 text-xs font-semibold">
                      Awarded Total Marks
                      <input
                        type="number"
                        step="0.5"
                        value={String(editingRow.data.totalMarks || 0)}
                        onChange={(e) =>
                          setEditingRow((prev) =>
                            prev
                              ? {
                                  ...prev,
                                  data: { ...prev.data, totalMarks: Number(e.target.value) },
                                }
                              : null
                          )
                        }
                        className="px-3 py-2 rounded border border-light-outline-variant text-sm font-mono"
                      />
                    </label>
                    <label className="flex flex-col gap-1 text-xs font-semibold">
                      Status
                      <select
                        value={String(editingRow.data.status || "needs_review")}
                        onChange={(e) =>
                          setEditingRow((prev) =>
                            prev
                              ? { ...prev, data: { ...prev.data, status: e.target.value } }
                              : null
                          )
                        }
                        className="px-3 py-2 rounded border border-light-outline-variant text-sm"
                      >
                        <option value="needs_review">needs_review</option>
                        <option value="auto_verified">auto_verified</option>
                        <option value="teacher_approved">teacher_approved</option>
                      </select>
                    </label>
                  </div>
                </>
              )}

              {editingRow.table === "gradedAnswers" && (
                <>
                  <label className="flex flex-col gap-1 text-xs font-semibold">
                    Extracted Student Answer
                    <textarea
                      rows={3}
                      value={String(editingRow.data.ocrText || "")}
                      onChange={(e) =>
                        setEditingRow((prev) =>
                          prev
                            ? { ...prev, data: { ...prev.data, ocrText: e.target.value } }
                            : null
                        )
                      }
                      className="px-3 py-2 rounded border border-light-outline-variant text-sm"
                    />
                  </label>
                  <label className="flex flex-col gap-1 text-xs font-semibold">
                    Awarded Marks
                    <input
                      type="number"
                      step="0.5"
                      value={String(editingRow.data.awardedMarks || 0)}
                      onChange={(e) =>
                        setEditingRow((prev) =>
                          prev
                            ? {
                                ...prev,
                                data: { ...prev.data, awardedMarks: Number(e.target.value) },
                              }
                            : null
                        )
                      }
                      className="px-3 py-2 rounded border border-light-outline-variant text-sm font-mono"
                    />
                  </label>
                </>
              )}

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-light-outline-variant">
                <button
                  type="button"
                  onClick={() => setEditingRow(null)}
                  className="px-4 py-2 rounded border border-light-outline-variant text-xs font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busyAction}
                  className="px-4 py-2 rounded bg-light-primary text-white hover:bg-light-primary-container text-xs font-semibold shadow-sm"
                >
                  {busyAction ? "Saving..." : "Save to Database"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
