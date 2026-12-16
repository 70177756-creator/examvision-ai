"use client";

import React, { createContext, useCallback, useContext, useEffect, useState } from "react";
import { Exam, NavSection, StudentSubmission } from "@/types/exam";

export interface AuthenticatedUser {
  id: string;
  name: string;
  email: string;
  role: "teacher" | "admin";
  department: string;
}

export interface DatabaseStatusInfo {
  driver: "neon-serverless" | "pglite-postgresql" | "in-memory-fallback";
  isNeonCloud: boolean;
  hostPreview: string;
}

interface ExamVisionContextValue {
  activeSection: NavSection;
  setActiveSection: (section: NavSection) => void;
  exams: Exam[];
  submissions: StudentSubmission[];
  currentUser: AuthenticatedUser | null;
  dbStatus: DatabaseStatusInfo | null;
  fastApiOnline: boolean;
  loading: boolean;
  selectedReviewId: string | null;
  setSelectedReviewId: (id: string | null) => void;
  selectedScannerExamId: string;
  setSelectedScannerExamId: (id: string) => void;
  refreshState: () => Promise<boolean | void>;
  saveExam: (exam: Exam) => Promise<void>;
  updateSubmission: (submission: StudentSubmission) => Promise<void>;
  addSubmissionLocal: (submission: StudentSubmission) => void;
  loginOrRegister: (payload: {
    action: "login" | "register";
    email: string;
    password: string;
    name?: string;
    role?: "teacher" | "admin";
  }) => Promise<{ ok: boolean; error?: string }>;
  logout: () => Promise<void>;
  toastMessage: string | null;
  notify: (msg: string) => void;
}

const ExamVisionContext = createContext<ExamVisionContextValue | null>(null);

export function ExamVisionProvider({ children }: { children: React.ReactNode }) {
  const [activeSection, setActiveSection] = useState<NavSection>("dashboard");
  const [exams, setExams] = useState<Exam[]>([]);
  const [submissions, setSubmissions] = useState<StudentSubmission[]>([]);
  const [currentUser, setCurrentUser] = useState<AuthenticatedUser | null>(null);
  const [dbStatus, setDbStatus] = useState<DatabaseStatusInfo | null>(null);
  const [fastApiOnline, setFastApiOnline] = useState<boolean>(false);
  const [loading, setLoading] = useState<boolean>(true);
  const [selectedReviewId, setSelectedReviewId] = useState<string | null>(null);
  const [selectedScannerExamId, setSelectedScannerExamId] = useState<string>("");
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const notify = useCallback((msg: string) => {
    setToastMessage(msg);
    setTimeout(() => {
      setToastMessage((curr) => (curr === msg ? null : curr));
    }, 3800);
  }, []);

  const refreshState = useCallback(async () => {
    try {
      const res = await fetch("/api/state", { cache: "no-store" });
      if (res.ok) {
        const data = await res.json();
        setExams(data.exams || []);
        setSubmissions(data.submissions || []);
        setCurrentUser(data.currentUser || null);
        setDbStatus(data.database || null);
        const online = Boolean(data.fastApiOnline);
        setFastApiOnline(online);
        if (data.exams?.length) {
          setSelectedScannerExamId((curr) => curr || data.exams[0].id);
        }
        return online;
      }
    } finally {
      setLoading(false);
    }
    return false;
  }, []);

  useEffect(() => {
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    refreshState().then((online) => {
      // If Render Free Tier was sleeping during initial load, auto-recheck after 12s
      if (!online) {
        retryTimer = setTimeout(() => {
          refreshState();
        }, 12000);
      }
    });
    return () => {
      if (retryTimer) clearTimeout(retryTimer);
    };
  }, [refreshState]);

  const saveExam = useCallback(
    async (exam: Exam) => {
      const res = await fetch("/api/state", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "save_exam", exam }),
      });
      if (res.ok) {
        const data = await res.json();
        const persisted = data.exam as Exam;
        setExams((prev) => {
          const exists = prev.some((e) => e.id === persisted.id);
          return exists
            ? prev.map((e) => (e.id === persisted.id ? persisted : e))
            : [persisted, ...prev];
        });
        notify(`Persisted exam "${persisted.title}" to PostgreSQL.`);
      }
    },
    [notify]
  );

  const updateSubmission = useCallback(async (submission: StudentSubmission) => {
    setSubmissions((prev) =>
      prev.map((s) => (s.id === submission.id ? submission : s))
    );
    const res = await fetch("/api/state", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "update_submission", submission }),
    });
    if (res.ok) {
      const data = await res.json();
      if (data.submission) {
        setSubmissions((prev) =>
          prev.map((s) => (s.id === data.submission.id ? data.submission : s))
        );
      }
    }
  }, []);

  const addSubmissionLocal = useCallback((submission: StudentSubmission) => {
    setSubmissions((prev) => [submission, ...prev]);
  }, []);

  const loginOrRegister = useCallback(
    async (payload: {
      action: "login" | "register";
      email: string;
      password: string;
      name?: string;
      role?: "teacher" | "admin";
    }) => {
      const res = await fetch("/api/auth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        return { ok: false, error: data.error || "Authentication failed." };
      }
      setCurrentUser(data.user);
      notify(`Signed in as ${data.user.name} (${data.user.role.toUpperCase()}).`);
      return { ok: true };
    },
    [notify]
  );

  const logout = useCallback(async () => {
    await fetch("/api/auth", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "logout" }),
    });
    await refreshState();
    notify("Session cleared.");
  }, [notify, refreshState]);

  return (
    <ExamVisionContext.Provider
      value={{
        activeSection,
        setActiveSection,
        exams,
        submissions,
        currentUser,
        dbStatus,
        fastApiOnline,
        loading,
        selectedReviewId,
        setSelectedReviewId,
        selectedScannerExamId,
        setSelectedScannerExamId,
        refreshState,
        saveExam,
        updateSubmission,
        addSubmissionLocal,
        loginOrRegister,
        logout,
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
