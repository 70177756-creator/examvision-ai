"use client";

import React, { useEffect, useState } from "react";
import {
  BarChart3,
  CheckCircle2,
  Clock,
  Cpu,
  Database,
  FilePlus2,
  Flag,
  KeyRound,
  LayoutDashboard,
  Menu,
  ScanLine,
  ShieldCheck,
  X,
} from "lucide-react";
import { useExamVision } from "@/context/ExamVisionContext";
import { NavSection } from "@/types/exam";

const NAV_ITEMS: {
  id: NavSection;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  showReviewBadge?: boolean;
}[] = [
  { id: "dashboard", label: "Dashboard", icon: LayoutDashboard },
  { id: "create-exam", label: "Exam & Rubrics", icon: FilePlus2 },
  { id: "live-scanner", label: "Live Scanner", icon: ScanLine },
  { id: "grading-review", label: "Human Review", icon: Flag, showReviewBadge: true },
  { id: "analytics", label: "Analytics & Export", icon: BarChart3 },
];

const SECTION_TITLES: Record<NavSection, string> = {
  dashboard: "Teacher Dashboard",
  "create-exam": "Exam & Rubric Manager",
  "live-scanner": "Continuous Camera Page Scanner",
  "grading-review": "Grading & Human Review Queue",
  analytics: "Class Analytics & Marksheet Export",
};

export function AppShell({ children }: { children: React.ReactNode }) {
  const {
    activeSection,
    setActiveSection,
    submissions,
    currentUser,
    dbStatus,
    fastApiOnline,
    loginOrRegister,
    toastMessage,
  } = useExamVision();

  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [liveClock, setLiveClock] = useState<string>("");

  useEffect(() => {
    const updateClock = () => {
      const now = new Date();
      setLiveClock(
        now.toLocaleString(undefined, {
          weekday: "short",
          day: "2-digit",
          month: "short",
          year: "numeric",
          hour: "2-digit",
          minute: "2-digit",
          second: "2-digit",
        })
      );
    };
    updateClock();
    const id = setInterval(updateClock, 1000);
    return () => clearInterval(id);
  }, []);
  const [authMode, setAuthMode] = useState<"login" | "register">("login");
  const [email, setEmail] = useState("admin@examvision.edu.pk");
  const [password, setPassword] = useState("Admin@2026");
  const [name, setName] = useState("");
  const [role, setRole] = useState<"teacher" | "admin">("teacher");
  const [authError, setAuthError] = useState<string | null>(null);
  const [authBusy, setAuthBusy] = useState(false);

  const pendingReviewCount = submissions.filter(
    (s) => s.needsHumanReview && s.reviewStatus !== "teacher_approved"
  ).length;

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    setAuthBusy(true);
    try {
      const res = await loginOrRegister({
        action: authMode,
        email,
        password,
        name: authMode === "register" ? name : undefined,
        role: authMode === "register" ? role : undefined,
      });
      if (!res.ok) {
        setAuthError(res.error || "Authentication failed");
      } else {
        setAuthModalOpen(false);
      }
    } finally {
      setAuthBusy(false);
    }
  };

  const initials = (currentUser?.name || "ML")
    .split(" ")
    .map((p) => p[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();

  const renderSidebarContent = () => (
    <div className="flex flex-col justify-between h-full p-4">
      <div className="flex flex-col gap-6">
        {/* Brand Lockup with logo.png */}
        <button
          type="button"
          onClick={() => {
            setActiveSection("dashboard");
            setMobileMenuOpen(false);
          }}
          className="flex items-center gap-3 px-2 py-1.5 text-left rounded-md hover:bg-sidebar-surface transition-colors"
        >
          <img
            src="/logo-256.png"
            alt="ExamVision AI Logo"
            className="w-10 h-10 rounded-md object-contain bg-white/95 p-0.5 shrink-0 shadow-sm"
          />
          <div className="flex flex-col">
            <span className="text-[16px] font-semibold leading-tight text-on-sidebar">
              ExamVision AI
            </span>
            <span className="text-[11px] font-semibold tracking-wide uppercase text-sidebar-muted">
              Grading Platform
            </span>
          </div>
        </button>

        {/* Primary Navigation */}
        <nav aria-label="Primary navigation" className="flex flex-col gap-1.5">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = activeSection === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setActiveSection(item.id);
                  setMobileMenuOpen(false);
                }}
                className={`flex items-center justify-between gap-2 px-3 py-2.5 rounded text-sm font-semibold transition-colors ${
                  isActive
                    ? "bg-light-primary-container text-light-on-primary-container shadow-sm"
                    : "text-on-sidebar-surface hover:bg-sidebar-surface"
                }`}
              >
                <span className="flex items-center gap-2.5">
                  <Icon className="w-[18px] h-[18px]" />
                  <span>{item.label}</span>
                </span>
                {item.showReviewBadge && (
                  <span
                    className={`px-2 py-0.5 rounded-full text-[11px] font-bold tabular-nums ${
                      pendingReviewCount > 0
                        ? "bg-light-amber-container text-light-on-amber-container"
                        : "bg-light-emerald-container text-light-on-emerald-container"
                    }`}
                  >
                    {pendingReviewCount}
                  </span>
                )}
              </button>
            );
          })}
        </nav>
      </div>

      {/* Bottom Postgres + PII Masking + ML Status + Teacher/Admin Auth Profile */}
      <div className="flex flex-col gap-2.5">
        <div className="px-3 py-2.5 rounded-md bg-sidebar-surface/80 border border-slate-700/60 text-xs flex flex-col gap-1.5">
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-1.5 text-on-sidebar-surface font-semibold">
              <Database className="w-3.5 h-3.5 text-emerald-400" />
              PostgreSQL
            </span>
            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/20 text-emerald-300">
              {dbStatus?.isNeonCloud
                ? "Neon Cloud"
                : dbStatus?.driver === "in-memory-fallback"
                ? "In-Memory Ready"
                : "PG16 Active"}
            </span>
          </div>
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-1.5 text-on-sidebar-surface font-semibold">
              <Cpu className="w-3.5 h-3.5 text-sky-400" />
              ML Pipeline
            </span>
            <span
              className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                fastApiOnline
                  ? "bg-emerald-500/20 text-emerald-300"
                  : "bg-amber-500/20 text-amber-300"
              }`}
            >
              {fastApiOnline ? "FastAPI Live" : "Fallback"}
            </span>
          </div>
          <div className="flex items-center gap-1 text-[10px] text-sky-300 pt-0.5 border-t border-slate-700/50">
            <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
            <span>Roll-No PII Masking Enabled</span>
          </div>
        </div>

        <div className="border-t border-sidebar-surface pt-3 flex items-center justify-between gap-2 px-1">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-full bg-light-primary-container text-white font-bold text-xs flex items-center justify-center shrink-0">
              {initials}
            </div>
            <div className="flex flex-col min-w-0">
              <span className="text-sm font-semibold text-on-sidebar truncate">
                {currentUser?.name || "Dr. Maya Lin"}
              </span>
              <span className="text-[11px] font-semibold text-sidebar-muted truncate uppercase">
                {currentUser?.role || "teacher"} · {currentUser?.department || "STEM"}
              </span>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setAuthModalOpen(true)}
            title="Switch Teacher / Admin Account"
            className="p-1.5 rounded bg-sidebar-surface hover:bg-slate-700 text-sidebar-muted hover:text-white transition-colors"
          >
            <KeyRound className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex bg-light-surface text-light-on-surface">
      {/* Desktop Slate Navy Sidebar */}
      <aside className="hidden lg:flex w-64 shrink-0 min-h-screen bg-sidebar text-on-sidebar flex-col sticky top-0 h-screen">
        {renderSidebarContent()}
      </aside>

      {/* Mobile Drawer Overlay */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-950/60"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside className="relative z-10 w-72 max-w-[82vw] bg-sidebar text-on-sidebar h-full flex flex-col">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(false)}
              aria-label="Close navigation"
              className="absolute top-3 right-3 p-1.5 rounded text-sidebar-muted hover:text-white"
            >
              <X className="w-5 h-5" />
            </button>
            {renderSidebarContent()}
          </aside>
        </div>
      )}

      {/* Teacher / Admin Auth Modal (`users` table JWT login & registration) */}
      {authModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <div className="bg-white rounded-md border border-light-outline-variant shadow-xl max-w-md w-full p-6 flex flex-col gap-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <img src="/logo-256.png" alt="Logo" className="w-7 h-7 object-contain" />
                <h3 className="font-headline text-lg font-bold text-light-on-surface">
                  Teacher &amp; Admin Authentication
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setAuthModalOpen(false)}
                className="p-1 text-light-on-surface-variant hover:text-black"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2 bg-light-surface-container-low p-1 rounded">
              <button
                type="button"
                onClick={() => setAuthMode("login")}
                className={`py-1.5 rounded text-xs font-semibold ${
                  authMode === "login"
                    ? "bg-white shadow-sm text-light-primary"
                    : "text-light-on-surface-variant"
                }`}
              >
                Sign In
              </button>
              <button
                type="button"
                onClick={() => setAuthMode("register")}
                className={`py-1.5 rounded text-xs font-semibold ${
                  authMode === "register"
                    ? "bg-white shadow-sm text-light-primary"
                    : "text-light-on-surface-variant"
                }`}
              >
                Register Account
              </button>
            </div>

            <form onSubmit={handleAuthSubmit} className="flex flex-col gap-3">
              {authMode === "register" && (
                <>
                  <div className="flex flex-col gap-1">
                    <label className="text-xs font-semibold">Full Name</label>
                    <input
                      type="text"
                      required
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="Prof. Kamran Ali"
                      className="px-3 py-2 rounded border border-light-outline-variant text-sm"
                    />
                  </div>
                  <div className="flex flex-col gap-1">
                    <label className="text-xs font-semibold">Role (`users.role`)</label>
                    <select
                      value={role}
                      onChange={(e) => setRole(e.target.value as "teacher" | "admin")}
                      className="px-3 py-2 rounded border border-light-outline-variant text-sm"
                    >
                      <option value="teacher">Teacher</option>
                      <option value="admin">Admin</option>
                    </select>
                  </div>
                </>
              )}

              <div className="flex flex-col gap-1">
                <label className="text-xs font-semibold">Email</label>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="px-3 py-2 rounded border border-light-outline-variant text-sm"
                />
              </div>

              <div className="flex flex-col gap-1">
                <label className="text-xs font-semibold">Password</label>
                <input
                  type="password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="px-3 py-2 rounded border border-light-outline-variant text-sm"
                />
              </div>

              {authError && (
                <p className="text-xs text-light-error bg-red-50 px-3 py-2 rounded">
                  {authError}
                </p>
              )}

              <p className="text-[11px] text-light-on-surface-variant bg-light-surface-container-low p-2.5 rounded">
                Seeded PostgreSQL accounts: <code>maya.lin@examvision.edu.pk</code> (
                <code>Teacher@2026</code>) or <code>admin@examvision.edu.pk</code> (
                <code>Admin@2026</code>).
              </p>

              <button
                type="submit"
                disabled={authBusy}
                className="w-full py-2.5 rounded bg-light-primary text-white hover:bg-light-primary-container font-semibold text-sm"
              >
                {authBusy
                  ? "Authenticating..."
                  : authMode === "login"
                  ? "Sign In with PostgreSQL"
                  : "Create Account in PostgreSQL"}
              </button>
            </form>
          </div>
        </div>
      )}

      {/* Main Workspace */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Navbar with logo.png */}
        <header className="sticky top-0 z-20 bg-light-surface-container-lowest border-b border-light-outline-variant px-4 sm:px-6 py-3 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open menu"
              className="lg:hidden p-2 rounded border border-light-outline-variant text-light-on-surface hover:bg-light-surface-container-low"
            >
              <Menu className="w-5 h-5" />
            </button>
            <img
              src="/logo-256.png"
              alt="ExamVision AI"
              className="w-8 h-8 rounded object-contain bg-slate-900/5 p-0.5"
            />
            <h1 className="text-base sm:text-lg font-semibold text-light-on-surface">
              {SECTION_TITLES[activeSection]}
            </h1>
          </div>

          <div className="flex items-center gap-2">
            {liveClock && (
              <div
                title="Live Real-Time System Clock"
                className="hidden md:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-light-surface-container-low border border-light-outline-variant text-xs font-mono font-semibold text-light-on-surface tabular-nums"
              >
                <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
                <Clock className="w-3.5 h-3.5 text-light-primary" />
                <span>{liveClock}</span>
              </div>
            )}
            <button
              type="button"
              onClick={() => setAuthModalOpen(true)}
              className="hidden sm:inline-flex items-center gap-1.5 px-3 py-2 rounded border border-light-outline-variant text-xs font-semibold hover:bg-light-surface-container-low"
            >
              <KeyRound className="w-3.5 h-3.5 text-light-primary" />
              <span>{currentUser?.role === "admin" ? "Admin" : "Teacher"} Auth</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveSection("create-exam")}
              className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded bg-light-surface-container-lowest text-light-on-surface border border-light-outline-variant hover:bg-light-surface-container-low text-xs sm:text-sm font-semibold transition-colors"
            >
              <FilePlus2 className="w-4 h-4 text-light-primary" />
              <span className="hidden sm:inline">Create Exam</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveSection("live-scanner")}
              className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded bg-light-primary text-light-on-primary hover:bg-light-primary-container text-xs sm:text-sm font-semibold transition-colors shadow-sm"
            >
              <ScanLine className="w-4 h-4" />
              <span>Scan Sheets</span>
            </button>
          </div>
        </header>

        {/* Live Toast Notification */}
        {toastMessage && (
          <div className="fixed bottom-5 right-5 z-50 max-w-md bg-sidebar text-on-sidebar px-4 py-3 rounded-md shadow-lg border border-slate-700 flex items-center gap-2.5 text-sm font-medium">
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            <span>{toastMessage}</span>
          </div>
        )}

        <main className="flex-1 p-4 sm:p-6 max-w-6xl w-full mx-auto flex flex-col gap-6">
          {children}
        </main>
      </div>
    </div>
  );
}
