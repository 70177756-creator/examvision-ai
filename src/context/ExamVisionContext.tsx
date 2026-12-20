"use client";

import React, { createContext, useCallback, useContext, useEffect, useState } from "react";
import { Exam, NavSection, StudentSubmission } from "@/types/exam";
import {
  DEFAULT_APP_CONFIG,
  GlobalAppConfig,
  SubscriptionPlanId,
  UserQuotaSnapshot,
} from "@/lib/appConfig";

export interface AuthenticatedUser {
  id: string;
  name: string;
  email: string;
  role: "teacher" | "admin";
  department: string;
}

interface ExamVisionContextValue {
  activeSection: NavSection;
  setActiveSection: (section: NavSection) => void;
  exams: Exam[];
  submissions: StudentSubmission[];
  currentUser: AuthenticatedUser | null;
  quota: UserQuotaSnapshot | null;
  setQuota: React.Dispatch<React.SetStateAction<UserQuotaSnapshot | null>>;
  appConfig: GlobalAppConfig;
  loading: boolean;
  stateError: boolean;
  selectedReviewId: string | null;
  setSelectedReviewId: (id: string | null) => void;
  selectedScannerExamId: string;
  setSelectedScannerExamId: (id: string) => void;
  refreshState: () => Promise<void>;
  saveExam: (exam: Exam) => Promise<Exam | null>;
  deleteExam: (examId: string) => Promise<void>;
  updateSubmission: (submission: StudentSubmission) => Promise<boolean>;
  addSubmissionLocal: (submission: StudentSubmission) => void;
  requestPlanUpgrade: (payload: {
    requestedPlan: SubscriptionPlanId;
    annual?: boolean;
    amountUsd?: number;
    amountPkr?: number;
    paymentMethod?: string;
    receivingAccountId?: string;
    receivingProvider?: string;
    receivingAccountNumber?: string;
    autoRenewRequested?: boolean;
    transactionId?: string;
    senderAccount?: string;
    receiptUrl?: string;
    organizationName?: string;
    notes?: string;
  }) => Promise<boolean>;
  toggleAutoRenew: (autoRenew: boolean) => Promise<void>;
  cancelSubscription: (immediate: boolean) => Promise<void>;
  loginOrRegister: (payload: {
    action: "login" | "register" | "login_otp" | "google_id_token" | "google_email_verify";
    email?: string;
    password?: string;
    name?: string;
    department?: string;
    otp?: string;
    credential?: string;
  }) => Promise<{
    ok: boolean;
    verifiedAndRegistered?: boolean;
    email?: string;
    message?: string;
    error?: string;
  }>;
  logout: () => Promise<void>;
  guideOpen: boolean;
  openGuide: () => void;
  closeGuide: () => void;
  toastMessage: string | null;
  notify: (msg: string) => void;
}

const ExamVisionContext = createContext<ExamVisionContextValue | null>(null);

const guideKey = (userId: string) => `examvision_guide_seen_${userId}`;

const VALID_NAV_SECTIONS: NavSection[] = [
  "dashboard",
  "create-exam",
  "live-scanner",
  "grading-review",
  "analytics",
  "settings",
  "help",
  "owner-admin",
];

function resolveSectionFromLocation(): NavSection {
  if (typeof window === "undefined") return "dashboard";
  if (window.location.pathname === "/admin") return "owner-admin";
  const tab = new URLSearchParams(window.location.search).get("tab") as NavSection | null;
  if (tab === "pricing") return "settings";
  if (tab && VALID_NAV_SECTIONS.includes(tab)) return tab;
  return "dashboard";
}

export function ExamVisionProvider({ children }: { children: React.ReactNode }) {
  const [activeSection, setActiveSectionState] = useState<NavSection>("dashboard");

  // Sync initial tab from URL & listen to browser/mobile Back & Forward buttons (`popstate`)
  useEffect(() => {
    if (typeof window === "undefined") return;
    const initial = resolveSectionFromLocation();
    setActiveSectionState(initial);
    try {
      const currentState = window.history.state || {};
      if (!currentState.examVisionSection) {
        window.history.replaceState(
          { ...currentState, examVisionSection: initial },
          "",
          window.location.href
        );
      }
    } catch {
      // ignore restricted history environments
    }

    const onPopState = (e: PopStateEvent) => {
      const stateSection = e.state?.examVisionSection as NavSection | undefined;
      const next =
        stateSection && VALID_NAV_SECTIONS.includes(stateSection)
          ? stateSection
          : resolveSectionFromLocation();
      setActiveSectionState(next);
    };

    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  const setActiveSection = useCallback((next: NavSection) => {
    setActiveSectionState((prev) => {
      if (typeof window !== "undefined" && prev !== next) {
        try {
          const targetUrl = next === "dashboard" ? "/" : `/?tab=${next}`;
          window.history.pushState(
            { examVisionSection: next },
            "",
            targetUrl
          );
        } catch {
          // ignore
        }
      }
      return next;
    });
  }, []);
  const [exams, setExams] = useState<Exam[]>([]);
  const [submissions, setSubmissions] = useState<StudentSubmission[]>([]);
  const [currentUser, setCurrentUser] = useState<AuthenticatedUser | null>(null);
  const [quota, setQuota] = useState<UserQuotaSnapshot | null>(null);
  const [appConfig, setAppConfig] = useState<GlobalAppConfig>(DEFAULT_APP_CONFIG);
  const [stateError, setStateError] = useState(false);
  const [loading, setLoading] = useState<boolean>(true);
  const [selectedReviewId, setSelectedReviewId] = useState<string | null>(null);
  const [selectedScannerExamId, setSelectedScannerExamId] = useState<string>("");
  const [guideOpen, setGuideOpen] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const notify = useCallback((msg: string) => {
    setToastMessage(msg);
    setTimeout(() => {
      setToastMessage((curr) => (curr === msg ? null : curr));
    }, 4000);
  }, []);

  const refreshState = useCallback(async () => {
    try {
      const res = await fetch("/api/state", { cache: "no-store" });
      if (res.ok) {
        const data = await res.json();
        setStateError(false);
        setCurrentUser(data.currentUser || null);
        setExams(data.exams || []);
        setSubmissions(data.submissions || []);
        setQuota(data.quota || null);
        if (data.appConfig) setAppConfig({ ...DEFAULT_APP_CONFIG, ...data.appConfig });

        if (data.exams?.length) {
          setSelectedScannerExamId((curr) =>
            curr && data.exams.some((e: Exam) => e.id === curr) ? curr : data.exams[0].id
          );
        } else {
          setSelectedScannerExamId("");
        }
      } else setStateError(true);
    } catch {
      setStateError(true);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refreshState();
  }, [refreshState]);

  useEffect(() => {
    if (!currentUser) return;
    try {
      if (!localStorage.getItem(guideKey(currentUser.id))) {
        setGuideOpen(true);
      }
    } catch {
      // storage unavailable
    }
  }, [currentUser]);

  const openGuide = useCallback(() => setGuideOpen(true), []);
  const closeGuide = useCallback(() => {
    setGuideOpen(false);
    if (currentUser) {
      try {
        localStorage.setItem(guideKey(currentUser.id), "1");
      } catch {
        // storage unavailable
      }
    }
  }, [currentUser]);

  const saveExam = useCallback(
    async (exam: Exam) => {
      const res = await fetch("/api/state", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "save_exam", exam }),
      });
      if (!res.ok) {
        notify("Could not save the exam. Please try again.");
        return null;
      }
      const data = await res.json();
      const persisted = data.exam as Exam;
      setExams((prev) => {
        const exists = prev.some((e) => e.id === persisted.id);
        return exists
          ? prev.map((e) => (e.id === persisted.id ? persisted : e))
          : [persisted, ...prev];
      });
      setSelectedScannerExamId((curr) => curr || persisted.id);
      notify(`Exam "${persisted.title}" saved.`);
      return persisted;
    },
    [notify]
  );

  const deleteExam = useCallback(
    async (examId: string) => {
      const res = await fetch("/api/state", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "delete_exam", examId }),
      });
      if (res.ok) {
        setExams((prev) => prev.filter((e) => e.id !== examId));
        setSubmissions((prev) => prev.filter((s) => s.examId !== examId));
        setSelectedScannerExamId((curr) => (curr === examId ? "" : curr));
        notify("Exam deleted.");
      } else {
        notify("Could not delete the exam. Please try again.");
      }
    },
    [notify]
  );

  const updateSubmission = useCallback(async (submission: StudentSubmission) => {
    try {
      const res = await fetch("/api/state", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "update_submission", submission }),
      });
      if (res.status===409){notify("This result changed elsewhere. Refresh before editing.");return false;}
      if (!res.ok) throw new Error();
      const data = await res.json();
      setSubmissions(prev => prev.map(s => s.id === submission.id ? data.submission : s));
      return true;
    } catch {
      notify("Unable to save changes. Please retry.");
      return false;
    }
  }, [notify]);

  const addSubmissionLocal = useCallback((submission: StudentSubmission) => {
    setSubmissions((prev) => [submission, ...prev.filter(s=>s.id!==submission.id)]);
  }, []);

  const requestPlanUpgrade = useCallback(
    async (payload: {
      requestedPlan: SubscriptionPlanId;
      annual?: boolean;
      amountUsd?: number;
      amountPkr?: number;
      paymentMethod?: string;
      receivingAccountId?: string;
      receivingProvider?: string;
      receivingAccountNumber?: string;
      autoRenewRequested?: boolean;
      transactionId?: string;
      senderAccount?: string;
      receiptUrl?: string;
      organizationName?: string;
      notes?: string;
    }) => {
      const res = await fetch("/api/state", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "request_plan_upgrade",
          ...payload,
        }),
      });
      if (res.ok) {
        await refreshState();
        notify(
          "Payment details submitted! Your subscription will activate right after verification."
        );
        return true;
      }
      notify("Could not submit payment details. Please try again.");
      return false;
    },
    [notify, refreshState]
  );

  const toggleAutoRenew = useCallback(
    async (autoRenew: boolean) => {
      const res = await fetch("/api/state", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "toggle_auto_renew", autoRenew }),
      });
      if (res.ok) {
        const data = await res.json();
        if (data.quota) setQuota(data.quota);
        notify(
          autoRenew
            ? "Auto-renewal enabled for your subscription."
            : "Auto-renewal turned off. Your plan stays active until the end of your billing cycle."
        );
      } else {
        notify("Could not update auto-renewal preference.");
      }
    },
    [notify]
  );

  const cancelSubscription = useCallback(
    async (immediate: boolean) => {
      const res = await fetch("/api/state", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "cancel_subscription", immediate }),
      });
      if (res.ok) {
        const data = await res.json();
        if (data.quota) setQuota(data.quota);
        notify(
          immediate
            ? "Subscription canceled and switched to Free Starter (10 pages/day)."
            : "Subscription scheduled to cancel at period end. You keep full Pro access until then."
        );
      } else {
        notify("Could not cancel subscription. Please try again.");
      }
    },
    [notify]
  );

  const loginOrRegister = useCallback(
    async (payload: {
      action: "login" | "register" | "login_otp" | "google_id_token" | "google_email_verify";
      email?: string;
      password?: string;
      name?: string;
      department?: string;
      otp?: string;
      credential?: string;
    }) => {
      try {
        const res = await fetch("/api/auth", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        const data = await res.json();
        if (!res.ok) {
          return { ok: false, error: data.error || "Something went wrong. Please try again." };
        }
        if (data.verifiedAndRegistered) {
          return {
            ok: true,
            verifiedAndRegistered: true,
            email: data.email,
            message:
              data.message || "Email verified! Please sign in with your verified email.",
          };
        }
        setActiveSection("dashboard");
        setLoading(true);
        await refreshState();
        notify(`Welcome back, ${data.user.name}!`);
        return { ok: true };
      } catch {
        return { ok: false, error: "Network error. Please check your connection." };
      }
    },
    [notify, refreshState, setActiveSection]
  );

  const logout = useCallback(async () => {
    const response = await fetch("/api/auth", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "logout" }),
    }).catch(() => undefined);
    if (!response?.ok) {
      notify("Sign out failed. Stay on this device and retry when connected.");
      return;
    }
    sessionStorage.removeItem("examvision-scanner-draft-v1");
    setStateError(false);
    setCurrentUser(null);
    setExams([]);
    setSubmissions([]);
    setQuota(null);
    setSelectedReviewId(null);
    setSelectedScannerExamId("");
    setGuideOpen(false);
    setActiveSectionState("dashboard");
    if (typeof window !== "undefined") {
      try {
        window.history.replaceState({ examVisionSection: "dashboard" }, "", "/");
      } catch {
        // ignore
      }
    }
  }, [notify]);

  return (
    <ExamVisionContext.Provider
      value={{
        activeSection,
        setActiveSection,
        exams,
        submissions,
        currentUser,
        quota,
        setQuota,
        appConfig,
        loading,
        stateError,
        selectedReviewId,
        setSelectedReviewId,
        selectedScannerExamId,
        setSelectedScannerExamId,
        refreshState,
        saveExam,
        deleteExam,
        updateSubmission,
        addSubmissionLocal,
        requestPlanUpgrade,
        toggleAutoRenew,
        cancelSubscription,
        loginOrRegister,
        logout,
        guideOpen,
        openGuide,
        closeGuide,
        toastMessage,
        notify,
      }}
    >
      {children}
    </ExamVisionContext.Provider>
  );
}

export function useExamVision(): ExamVisionContextValue {
  const ctx = useContext(ExamVisionContext);
  if (!ctx) {
    throw new Error("useExamVision must be used within ExamVisionProvider");
  }
  return ctx;
}
