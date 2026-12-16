"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  BrainCircuit,
  Check,
  Database,
  DollarSign,
  Download,
  Edit3,
  ExternalLink,
  KeyRound,
  Loader2,
  RefreshCw,
  Save,
  Search,
  Settings,
  ShieldAlert,
  Sparkles,
  Trash2,
  Users,
  Wallet,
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

type AdminTab = "database" | "requests" | "training" | "settings";
type DbTableName =
  | "users"
  | "exams"
  | "questions"
  | "submissions"
  | "gradedAnswers"
  | "subscriptionRequests"
  | "trainingSamples";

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
      amountUsd: number;
      amountPkr: number;
      paymentMethod: string;
      transactionId: string;
      senderAccount: string;
      receiptUrl: string;
      organizationName: string;
      notes: string;
      status: string;
      createdAt: string;
    }[];
    trainingSamples: {
      id: string;
      questionType: string;
      questionPrompt: string;
      referenceAnswer: string;
      sanitizedStudentAnswer: string;
      awardedMarks: number;
      maxMarks: number;
      normalizedScore: number;
      teacherVerified: boolean;
      trainedInModel: boolean;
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
  subscriptionRequests: "NayaPay Payments",
  trainingSamples: "Training Samples",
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

  const [activeTab, setActiveTab] = useState<AdminTab>("requests");
  const [selectedTable, setSelectedTable] = useState<DbTableName>("users");
  const [searchQuery, setSearchQuery] = useState("");
  const [adminData, setAdminData] = useState<AdminPayload | null>(null);
  const [configDraft, setConfigDraft] = useState<GlobalAppConfig>(DEFAULT_APP_CONFIG);
  const [busyAction, setBusyAction] = useState(false);
  const [trainingBusy, setTrainingBusy] = useState(false);
  const [receiptPreviewUrl, setReceiptPreviewUrl] = useState<string | null>(null);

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
      notify(`Deleted record from ${TABLE_LABELS[table]}.`);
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
      trainingSamples: "delete_row",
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

  const handleSaveAppConfig = async (
    nextCfg: GlobalAppConfig = configDraft,
    customMsg = "Live app settings & NayaPay details saved!"
  ) => {
    setBusyAction(true);
    try {
      const res = await fetch("/api/admin", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "save_app_config", config: nextCfg }),
      });
      if (res.ok) {
        notify(customMsg);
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
            ? "Verified NayaPay payment & activated Pro subscription!"
            : "Marked payment request as rejected."
        );
        await Promise.all([fetchAdminData(), refreshState()]);
      }
    } finally {
      setBusyAction(false);
    }
  };

  const handleTrainModelNow = async () => {
    setTrainingBusy(true);
    try {
      const res = await fetch("/api/admin", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "train_model_now" }),
      });
      const data = await res.json();
      if (res.ok) {
        notify(data.message || "Model training completed on user-shared data!");
        await Promise.all([fetchAdminData(), refreshState()]);
      }
    } finally {
      setTrainingBusy(false);
    }
  };

  const handleExportTrainingJsonl = () => {
    const samples = adminData?.tables.trainingSamples || [];
    const lines = samples.map((s) =>
      JSON.stringify({
        question_type: s.questionType,
        question: s.questionPrompt,
        reference_answer: s.referenceAnswer,
        student_answer: s.sanitizedStudentAnswer,
        normalized_score: s.normalizedScore,
        teacher_verified: s.teacherVerified,
      })
    );
    const blob = new Blob([lines.join("\n")], { type: "application/jsonl" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `examvision_user_training_data_${new Date().toISOString().slice(0, 10)}.jsonl`;
    a.click();
    URL.revokeObjectURL(url);
    notify(`Exported ${samples.length} anonymized training records (.jsonl).`);
  };

  const tables = adminData?.tables;
  const totalUsers = tables?.users.length ?? 0;
  const paidUsers =
    tables?.users.filter((u) => u.plan && u.plan !== "free").length ?? 0;

  const approvedRevenuePkr = useMemo(() => {
    if (!tables) return 0;
    return tables.subscriptionRequests
      .filter((r) => r.status === "approved")
      .reduce((acc, r) => acc + Number(r.amountPkr || 0), 0);
  }, [tables]);

  const approvedRevenueUsd = useMemo(() => {
    if (!tables) return 0;
    return tables.subscriptionRequests
      .filter((r) => r.status === "approved")
      .reduce((acc, r) => acc + Number(r.amountUsd || 0), 0);
  }, [tables]);

  const pendingReqCount =
    tables?.subscriptionRequests.filter((r) => r.status === "pending").length ?? 0;

  const totalDbRows = useMemo(() => {
    if (!tables) return 0;
    return (
      tables.users.length +
      tables.exams.length +
      tables.questions.length +
      tables.submissions.length +
      tables.gradedAnswers.length +
      tables.trainingSamples.length
    );
  }, [tables]);
  const estDbMb = Number(((totalDbRows * 1.8) / 1024).toFixed(2)); // vs 512 MB Neon free allowance

  const animUsers = useAnimatedNumber(totalUsers, 650, 0);
  const animPaid = useAnimatedNumber(paidUsers, 650, 0);
  const animPkr = useAnimatedNumber(approvedRevenuePkr, 750, 0);
  const animSamples = useAnimatedNumber(
    2530 + (tables?.trainingSamples.length ?? 0),
    750,
    0
  );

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
          <span className="text-[11px] text-light-emerald font-semibold">
            {animPaid} Pro / School active
          </span>
        </article>

        <article
          data-vintra-rise
          data-vintra-delay="60"
          className="vintra-glass-card bg-light-surface-container-lowest border border-light-outline-variant rounded-md p-5 shadow-sm flex flex-col gap-2"
        >
          <div className="flex items-center justify-between text-xs font-semibold text-light-on-surface-variant">
            <span>NayaPay Collected</span>
            <Wallet className="w-4 h-4 text-light-emerald" />
          </div>
          <p className="font-headline text-2xl font-bold tabular-nums">
            Rs. {Number(animPkr).toLocaleString()}
          </p>
          <span className="text-[11px] text-light-on-surface-variant truncate">
            ${approvedRevenueUsd.toFixed(0)} → {configDraft.paymentReceiver.accountName} (
            {configDraft.paymentReceiver.accountNumber})
          </span>
        </article>

        <article
          data-vintra-rise
          data-vintra-delay="120"
          className="vintra-glass-card bg-light-surface-container-lowest border border-light-outline-variant rounded-md p-5 shadow-sm flex flex-col gap-2"
        >
          <div className="flex items-center justify-between text-xs font-semibold text-light-on-surface-variant">
            <span>Model &amp; DB Cost</span>
            <DollarSign className="w-4 h-4 text-light-emerald" />
          </div>
          <p className="font-headline text-3xl font-bold text-light-emerald tabular-nums">
            $0.00
          </p>
          <span className="text-[11px] text-light-on-surface-variant">
            Self-Trained Model · DB {estDbMb} / 512 MB free
          </span>
        </article>

        <article
          data-vintra-rise
          data-vintra-delay="180"
          className="vintra-glass-card bg-light-surface-container-lowest border border-light-outline-variant rounded-md p-5 shadow-sm flex flex-col gap-2"
        >
          <div className="flex items-center justify-between text-xs font-semibold text-light-on-surface-variant">
            <span>Model Training Corpus</span>
            <BrainCircuit className="w-4 h-4 text-light-primary" />
          </div>
          <p className="font-headline text-3xl font-bold tabular-nums">
            {Number(animSamples).toLocaleString()}
          </p>
          <span className="text-[11px] text-light-primary font-semibold">
            {configDraft.continualTrainingMode ? "Training Mode: LIVE" : "Training Paused"}
          </span>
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
            onClick={() => setActiveTab("requests")}
            className={`inline-flex items-center gap-2 px-3.5 py-2 rounded text-xs sm:text-sm font-semibold transition-colors ${
              activeTab === "requests"
                ? "bg-light-primary text-white"
                : "bg-light-surface-container-low text-light-on-surface hover:bg-light-surface-container"
            }`}
          >
            <Wallet className="w-4 h-4" />
            <span>NayaPay Approvals &amp; Cost Ledger</span>
            {pendingReqCount > 0 && (
              <span className="px-2 py-0.5 rounded-full bg-amber-400 text-slate-950 font-mono text-xs font-bold">
                {pendingReqCount}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setActiveTab("training")}
            className={`inline-flex items-center gap-2 px-3.5 py-2 rounded text-xs sm:text-sm font-semibold transition-colors ${
              activeTab === "training"
                ? "bg-light-primary text-white"
                : "bg-light-surface-container-low text-light-on-surface hover:bg-light-surface-container"
            }`}
          >
            <BrainCircuit className="w-4 h-4" />
            <span>Model Training Mode</span>
          </button>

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
            <span>Live App &amp; NayaPay Settings</span>
          </button>
        </div>

        <button
          type="button"
          onClick={fetchAdminData}
          className="inline-flex items-center gap-1.5 px-3 py-2 rounded border border-light-outline-variant text-xs font-semibold hover:bg-light-surface-container-low"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          <span>Refresh</span>
        </button>
      </div>

      {/* TAB 1: NayaPay Payment Approvals & Self-Trained Model / Storage Cost Ledger */}
      {activeTab === "requests" && tables && (
        <div className="flex flex-col gap-5">
          {/* Revenue & Infrastructure Usage Ledger */}
          <section
            data-vintra-rise
            className="bg-sidebar text-on-sidebar rounded-md p-5 border border-slate-800 shadow-sm grid grid-cols-1 md:grid-cols-3 gap-4"
          >
            <div className="bg-sidebar-surface p-4 rounded border border-slate-700/80 flex flex-col gap-1">
              <span className="text-[11px] uppercase tracking-wider text-emerald-400 font-bold">
                1. Receiving Account (100% Direct)
              </span>
              <p className="text-base font-bold text-white">
                {configDraft.paymentReceiver.provider} ·{" "}
                {configDraft.paymentReceiver.accountName}
              </p>
              <p className="text-sm font-mono text-sky-300 font-bold">
                {configDraft.paymentReceiver.accountNumber}
              </p>
              <span className="text-[11px] text-sidebar-muted">
                All Pro &amp; School payments arrive directly in your NayaPay wallet.
              </span>
            </div>

            <div className="bg-sidebar-surface p-4 rounded border border-slate-700/80 flex flex-col gap-1">
              <span className="text-[11px] uppercase tracking-wider text-sky-400 font-bold">
                2. Grading Model Cost
              </span>
              <p className="text-base font-bold text-white">
                {configDraft.preferSelfTrainedModelOnly
                  ? "Self-Trained ExamVision Model ($0.00)"
                  : "Hybrid Self-Trained + External API"}
              </p>
              <span className="text-[11px] text-sidebar-muted">
                Using our own Kaggle GPU-trained model means $0 per-paper grading token fees.
              </span>
            </div>

            <div className="bg-sidebar-surface p-4 rounded border border-slate-700/80 flex flex-col gap-1">
              <span className="text-[11px] uppercase tracking-wider text-amber-300 font-bold">
                3. Database &amp; Scan Storage
              </span>
              <p className="text-base font-bold text-white">
                {estDbMb} MB / 512 MB Free Tier
              </p>
              <span className="text-[11px] text-sidebar-muted">
                {totalDbRows} database rows stored · $0.00 storage bill owed right now.
              </span>
            </div>
          </section>

          {/* NayaPay Payment Verification Queue */}
          <section
            data-vintra-rise
            className="bg-light-surface-container-lowest border border-light-outline-variant rounded-md p-5 shadow-sm flex flex-col gap-4"
          >
            <h3 className="font-headline text-base font-bold">
              Incoming NayaPay Subscription Payments ({tables.subscriptionRequests.length})
            </h3>
            {tables.subscriptionRequests.length === 0 ? (
              <p className="text-sm text-light-on-surface-variant py-6 text-center">
                No NayaPay subscription payments submitted yet. When a teacher buys Pro,
                their Transaction ID and receipt will appear here for 1-click approval.
              </p>
            ) : (
              <div className="flex flex-col gap-3">
                {tables.subscriptionRequests.map((req) => (
                  <div
                    key={req.id}
                    className="p-4 rounded border border-light-outline-variant bg-light-surface flex flex-wrap items-center justify-between gap-4"
                  >
                    <div className="flex flex-col gap-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-sm">{req.userName}</span>
                        <span className="text-xs font-mono text-light-on-surface-variant">
                          ({req.userEmail})
                        </span>
                        <span className="px-2 py-0.5 rounded-full bg-light-secondary-container text-light-primary text-[11px] font-bold uppercase">
                          {req.requestedPlan}
                        </span>
                        {req.amountPkr > 0 && (
                          <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-light-emerald font-mono text-[11px] font-bold">
                            Rs. {req.amountPkr.toLocaleString()} (${req.amountUsd})
                          </span>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-4 text-xs text-light-on-surface-variant">
                        <span>
                          <strong>{req.paymentMethod || "NayaPay"} TID:</strong>{" "}
                          <code className="px-1.5 py-0.5 rounded bg-white border border-light-outline-variant font-bold text-light-on-surface">
                            {req.transactionId || "—"}
                          </code>
                        </span>
                        {req.senderAccount && (
                          <span>
                            <strong>Sender:</strong> {req.senderAccount}
                          </span>
                        )}
                        {req.organizationName && (
                          <span>
                            <strong>School:</strong> {req.organizationName}
                          </span>
                        )}
                      </div>

                      {req.notes && (
                        <span className="text-xs text-light-on-surface-variant">
                          Note: {req.notes}
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {req.receiptUrl && (
                        <button
                          type="button"
                          onClick={() => setReceiptPreviewUrl(req.receiptUrl)}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded border border-light-outline-variant bg-white hover:bg-light-surface-container-low text-xs font-semibold"
                        >
                          <ExternalLink className="w-3.5 h-3.5 text-light-primary" />
                          <span>View Receipt</span>
                        </button>
                      )}

                      {req.status === "pending" ? (
                        <>
                          <button
                            type="button"
                            disabled={busyAction}
                            onClick={() => handleSubscriptionDecision(req.id, "approved")}
                            className="px-3.5 py-1.5 rounded bg-light-emerald text-white text-xs font-semibold shadow-xs"
                          >
                            Verify Payment &amp; Activate Plan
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
                        <span
                          className={`px-2.5 py-1 rounded-full text-xs font-bold uppercase ${
                            req.status === "approved"
                              ? "bg-emerald-100 text-light-emerald"
                              : "bg-red-100 text-light-error"
                          }`}
                        >
                          {req.status}
                        </span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      {/* TAB 2: Continual Model Training Studio (Learn from User-Shared Data) */}
      {activeTab === "training" && tables && (
        <div className="flex flex-col gap-5">
          <section
            data-vintra-rise
            className="bg-light-surface-container-lowest border border-light-outline-variant rounded-md p-6 shadow-sm flex flex-col gap-5"
          >
            <div className="flex flex-wrap items-start justify-between gap-4 border-b border-light-outline-variant pb-4">
              <div className="flex flex-col gap-1 max-w-2xl">
                <div className="flex items-center gap-2">
                  <span className="px-2.5 py-0.5 rounded-full bg-emerald-100 text-light-emerald text-xs font-bold">
                    {configDraft.continualTrainingMode
                      ? "● Training Mode Active"
                      : "○ Training Mode Paused"}
                  </span>
                  <span className="px-2.5 py-0.5 rounded-full bg-light-secondary-container text-light-primary text-xs font-bold">
                    {configDraft.preferSelfTrainedModelOnly
                      ? "Self-Trained Model Only ($0 Cost)"
                      : "Hybrid Mode"}
                  </span>
                </div>
                <h3 className="font-headline text-lg font-bold text-light-on-surface">
                  Continual Learning from User-Shared &amp; Teacher-Verified Papers
                </h3>
                <p className="text-xs text-light-on-surface-variant leading-relaxed">
                  Every graded paper — and every teacher mark correction or approval — is
                  automatically stripped of student names &amp; roll numbers and added to
                  your training dataset to continuously sharpen grading accuracy.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleExportTrainingJsonl}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded border border-light-outline-variant bg-white hover:bg-light-surface-container-low text-xs font-semibold"
                >
                  <Download className="w-4 h-4 text-light-primary" />
                  <span>Export Dataset (.jsonl)</span>
                </button>

                <button
                  type="button"
                  disabled={trainingBusy}
                  onClick={handleTrainModelNow}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded bg-light-primary text-white hover:bg-light-primary-container text-xs sm:text-sm font-semibold shadow-sm disabled:opacity-60"
                >
                  {trainingBusy ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Sparkles className="w-4 h-4" />
                  )}
                  <span>
                    {trainingBusy
                      ? "Training Live Model..."
                      : "Train Model Now on User Data"}
                  </span>
                </button>
              </div>
            </div>

            {/* Training Controls & Live Metrics */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="p-4 rounded border border-light-outline-variant bg-light-surface-container-low flex flex-col gap-3">
                <label className="inline-flex items-start gap-2.5 text-xs font-semibold cursor-pointer">
                  <input
                    type="checkbox"
                    checked={configDraft.continualTrainingMode}
                    onChange={(e) => {
                      const next = {
                        ...configDraft,
                        continualTrainingMode: e.target.checked,
                      };
                      setConfigDraft(next);
                      handleSaveAppConfig(
                        next,
                        e.target.checked
                          ? "Continual Training Mode enabled!"
                          : "Continual Training Mode paused."
                      );
                    }}
                    className="mt-0.5"
                  />
                  <span>
                    <strong>Continual Training Mode (Recommended):</strong> Automatically
                    collect anonymized answers &amp; teacher mark overrides to train and
                    calibrate our model.
                  </span>
                </label>

                <label className="inline-flex items-start gap-2.5 text-xs font-semibold cursor-pointer">
                  <input
                    type="checkbox"
                    checked={configDraft.preferSelfTrainedModelOnly}
                    onChange={(e) => {
                      const next = {
                        ...configDraft,
                        preferSelfTrainedModelOnly: e.target.checked,
                      };
                      setConfigDraft(next);
                      handleSaveAppConfig(
                        next,
                        e.target.checked
                          ? "Switched to 100% Self-Trained Model ($0 external grading cost)!"
                          : "Enabled optional external LLM rationale."
                      );
                    }}
                    className="mt-0.5"
                  />
                  <span>
                    <strong>Use Our Self-Trained Model Only ($0 Token Cost):</strong> Run
                    grading strictly on our own trained ML model without paying external
                    LLM grading APIs.
                  </span>
                </label>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div className="p-3.5 rounded border border-light-outline-variant bg-white flex flex-col justify-between">
                  <span className="text-[11px] font-semibold text-light-on-surface-variant">
                    User Samples Collected
                  </span>
                  <span className="font-headline text-2xl font-bold tabular-nums">
                    {tables.trainingSamples.length}
                  </span>
                  <span className="text-[10px] text-light-emerald font-semibold">
                    {tables.trainingSamples.filter((s) => s.teacherVerified).length}{" "}
                    teacher-verified
                  </span>
                </div>

                <div className="p-3.5 rounded border border-light-outline-variant bg-white flex flex-col justify-between">
                  <span className="text-[11px] font-semibold text-light-on-surface-variant">
                    Model Error (MAE)
                  </span>
                  <span className="font-headline text-2xl font-bold tabular-nums">
                    {configDraft.lastModelMetrics?.mae?.toFixed(3) ?? "0.518"}
                  </span>
                  <span className="text-[10px] text-light-on-surface-variant">
                    Lower is better
                  </span>
                </div>

                <div className="p-3.5 rounded border border-light-outline-variant bg-white flex flex-col justify-between">
                  <span className="text-[11px] font-semibold text-light-on-surface-variant">
                    Model Fit (R²)
                  </span>
                  <span className="font-headline text-2xl font-bold tabular-nums">
                    {configDraft.lastModelMetrics?.r2?.toFixed(3) ?? "0.440"}
                  </span>
                  <span className="text-[10px] text-light-primary font-semibold">
                    2,530 base + user data
                  </span>
                </div>
              </div>
            </div>

            {/* Latest Anonymized User-Shared Training Samples */}
            <div className="flex flex-col gap-2">
              <h4 className="text-xs font-bold uppercase tracking-wider text-light-on-surface-variant">
                Recent Anonymized User Training Samples ({tables.trainingSamples.length})
              </h4>
              {tables.trainingSamples.length === 0 ? (
                <p className="text-xs text-light-on-surface-variant py-4 text-center bg-light-surface rounded border border-light-outline-variant">
                  Training Mode is active! As soon as teachers grade or approve papers,
                  anonymized training pairs will appear here automatically.
                </p>
              ) : (
                <div className="overflow-x-auto border border-light-outline-variant rounded">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead className="bg-light-surface-container-low border-b border-light-outline-variant">
                      <tr>
                        <th className="px-3 py-2">Type</th>
                        <th className="px-3 py-2">Question</th>
                        <th className="px-3 py-2">Anonymized Student Answer</th>
                        <th className="px-3 py-2">Score</th>
                        <th className="px-3 py-2">Quality</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-light-outline-variant">
                      {tables.trainingSamples.slice(0, 12).map((ts) => (
                        <tr key={ts.id}>
                          <td className="px-3 py-2 font-mono font-bold">
                            {ts.questionType}
                          </td>
                          <td className="px-3 py-2 max-w-[200px] truncate">
                            {ts.questionPrompt}
                          </td>
                          <td className="px-3 py-2 max-w-[260px] truncate">
                            {ts.sanitizedStudentAnswer}
                          </td>
                          <td className="px-3 py-2 font-mono">
                            {ts.awardedMarks}/{ts.maxMarks}
                          </td>
                          <td className="px-3 py-2">
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                                ts.teacherVerified
                                  ? "bg-emerald-100 text-light-emerald"
                                  : "bg-light-surface-container text-light-on-surface-variant"
                              }`}
                            >
                              {ts.teacherVerified ? "Teacher Verified (3x weight)" : "Auto Graded"}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </section>
        </div>
      )}

      {/* TAB 3: Live Database Explorer & Direct Row Editor */}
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
                            {selectedTable !== "subscriptionRequests" &&
                              selectedTable !== "trainingSamples" && (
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

      {/* TAB 4: Live App, NayaPay Receiver & Pricing Settings */}
      {activeTab === "settings" && (
        <form
          data-vintra-rise
          onSubmit={(e) => {
            e.preventDefault();
            handleSaveAppConfig();
          }}
          className="bg-light-surface-container-lowest border border-light-outline-variant rounded-md p-6 shadow-sm flex flex-col gap-6"
        >
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-light-outline-variant pb-4">
            <div>
              <h3 className="font-headline text-lg font-bold text-light-on-surface">
                Live Application, NayaPay &amp; Subscription Controls
              </h3>
              <p className="text-xs text-light-on-surface-variant">
                Changes saved here apply immediately across the live app without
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

          {/* NayaPay Direct Payment Account Settings */}
          <div className="p-4 rounded-md border border-emerald-200 bg-emerald-50/40 grid grid-cols-1 md:grid-cols-4 gap-4">
            <div className="flex flex-col gap-1">
              <label className="text-xs font-semibold">Payment Wallet / Bank</label>
              <input
                type="text"
                value={configDraft.paymentReceiver.provider}
                onChange={(e) =>
                  setConfigDraft((prev) => ({
                    ...prev,
                    paymentReceiver: {
                      ...prev.paymentReceiver,
                      provider: e.target.value,
                    },
                  }))
                }
                className="px-3 py-2 rounded border border-light-outline-variant text-sm bg-white font-semibold"
              />
            </div>

            <div className="flex flex-col gap-1">
              <label className="text-xs font-semibold">Account Title / Owner Name</label>
              <input
                type="text"
                value={configDraft.paymentReceiver.accountName}
                onChange={(e) =>
                  setConfigDraft((prev) => ({
                    ...prev,
                    paymentReceiver: {
                      ...prev.paymentReceiver,
                      accountName: e.target.value,
                    },
                  }))
                }
                className="px-3 py-2 rounded border border-light-outline-variant text-sm bg-white font-semibold"
              />
            </div>

            <div className="flex flex-col gap-1">
              <label className="text-xs font-semibold">Account / Wallet Number</label>
              <input
                type="text"
                value={configDraft.paymentReceiver.accountNumber}
                onChange={(e) =>
                  setConfigDraft((prev) => ({
                    ...prev,
                    paymentReceiver: {
                      ...prev.paymentReceiver,
                      accountNumber: e.target.value,
                    },
                  }))
                }
                className="px-3 py-2 rounded border border-light-outline-variant text-sm bg-white font-mono font-bold"
              />
            </div>

            <div className="flex flex-col gap-1">
              <label className="text-xs font-semibold">USD → PKR Exchange Rate</label>
              <input
                type="number"
                min={1}
                value={configDraft.paymentReceiver.usdToPkrRate}
                onChange={(e) =>
                  setConfigDraft((prev) => ({
                    ...prev,
                    paymentReceiver: {
                      ...prev.paymentReceiver,
                      usdToPkrRate: Number(e.target.value) || 278,
                    },
                  }))
                }
                className="px-3 py-2 rounded border border-light-outline-variant text-sm bg-white font-mono"
              />
            </div>
          </div>

          {/* Global Switches, Announcement Banner & Optional Google Client ID */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="flex flex-col gap-1">
              <label className="text-xs font-semibold">
                Global Top Announcement Banner (optional)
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
                placeholder="e.g. Exam Season Offer: 34% off Annual Pro!"
                className="px-3 py-2 rounded border border-light-outline-variant text-sm"
              />
            </div>

            <div className="flex flex-col gap-1">
              <label className="text-xs font-semibold">
                Google OAuth Client ID (optional — enables 1-tap Google popup)
              </label>
              <input
                type="text"
                value={configDraft.googleClientId || ""}
                onChange={(e) =>
                  setConfigDraft((prev) => ({
                    ...prev,
                    googleClientId: e.target.value.trim(),
                  }))
                }
                placeholder="xxxx.apps.googleusercontent.com"
                className="px-3 py-2 rounded border border-light-outline-variant text-xs font-mono"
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
        </form>
      )}

      {/* Receipt Image Preview Modal */}
      {receiptPreviewUrl && (
        <div
          onClick={() => setReceiptPreviewUrl(null)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white rounded-lg p-4 max-w-lg w-full flex flex-col gap-3 shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <span className="text-sm font-bold">NayaPay Payment Receipt</span>
              <button
                type="button"
                onClick={() => setReceiptPreviewUrl(null)}
                className="p-1 rounded hover:bg-light-surface-container-low"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <img
              src={receiptPreviewUrl}
              alt="Payment Receipt"
              className="max-h-[72vh] w-full object-contain rounded border border-light-outline-variant"
            />
          </div>
        </div>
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
