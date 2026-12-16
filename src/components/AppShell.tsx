"use client";

import React, { useEffect, useState } from "react";
import {
  BarChart3,
  BookOpen,
  CheckCircle2,
  Clock,
  FilePlus2,
  Flag,
  HelpCircle,
  LayoutDashboard,
  Loader2,
  LogOut,
  Menu,
  ScanLine,
  X,
} from "lucide-react";
import { useExamVision } from "@/context/ExamVisionContext";
import { AuthScreen } from "@/components/AuthScreen";
import { UserGuideModal } from "@/components/UserGuideModal";
import { NavSection } from "@/types/exam";

const NAV_ITEMS: {
  id: NavSection;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  showReviewBadge?: boolean;
}[] = [
  { id: "dashboard", label: "Dashboard", icon: LayoutDashboard },
  { id: "create-exam", label: "Exams & Marking", icon: FilePlus2 },
  { id: "live-scanner", label: "Scan Papers", icon: ScanLine },
  { id: "grading-review", label: "Review Papers", icon: Flag, showReviewBadge: true },
  { id: "analytics", label: "Results & Reports", icon: BarChart3 },
];

const SECTION_TITLES: Record<NavSection, string> = {
  dashboard: "Dashboard",
  "create-exam": "Exams & Marking Scheme",
  "live-scanner": "Scan Student Papers",
  "grading-review": "Review Graded Papers",
  analytics: "Class Results & Reports",
};

export function AppShell({ children }: { children: React.ReactNode }) {
  const {
    activeSection,
    setActiveSection,
    submissions,
    currentUser,
    loading,
    logout,
    openGuide,
    toastMessage,
  } = useExamVision();

  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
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

  if (loading) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center gap-3 bg-light-surface text-light-on-surface">
        <img
          src="/logo-256.png"
          alt="ExamVision AI"
          className="w-14 h-14 rounded-md object-contain"
        />
        <div className="flex items-center gap-2 text-sm font-semibold text-light-on-surface-variant">
          <Loader2 className="w-4 h-4 animate-spin text-light-primary" />
          <span>Loading ExamVision AI...</span>
        </div>
      </div>
    );
  }

  if (!currentUser) {
    return <AuthScreen />;
  }

  const pendingReviewCount = submissions.filter(
    (s) => s.needsHumanReview && s.reviewStatus !== "teacher_approved"
  ).length;

  const initials = (currentUser.name || "T")
    .split(" ")
    .filter(Boolean)
    .map((p) => p[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();

  const renderSidebarContent = () => (
    <div className="flex flex-col justify-between h-full p-4">
      <div className="flex flex-col gap-6">
        {/* Brand Lockup */}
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
              Smart Exam Grading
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
                {item.showReviewBadge && pendingReviewCount > 0 && (
                  <span className="px-2 py-0.5 rounded-full text-[11px] font-bold tabular-nums bg-light-amber-container text-light-on-amber-container">
                    {pendingReviewCount}
                  </span>
                )}
              </button>
            );
          })}
        </nav>
      </div>

      {/* Bottom User Guide shortcut + Teacher Account Profile + Sign Out */}
      <div className="flex flex-col gap-3">
        <button
          type="button"
          onClick={() => {
            setMobileMenuOpen(false);
            openGuide();
          }}
          className="flex items-center gap-2.5 px-3 py-2.5 rounded-md bg-sidebar-surface/80 hover:bg-sidebar-surface border border-slate-700/60 text-xs font-semibold text-on-sidebar-surface transition-colors"
        >
          <BookOpen className="w-4 h-4 text-sky-400 shrink-0" />
          <div className="flex flex-col text-left">
            <span>User Guide &amp; Help</span>
            <span className="text-[10px] font-normal text-sidebar-muted">
              Step-by-step tour of every tab
            </span>
          </div>
        </button>

        <div className="border-t border-sidebar-surface pt-3 flex items-center justify-between gap-2 px-1">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-full bg-light-primary-container text-white font-bold text-xs flex items-center justify-center shrink-0">
              {initials}
            </div>
            <div className="flex flex-col min-w-0">
              <span className="text-sm font-semibold text-on-sidebar truncate">
                {currentUser.name}
              </span>
              <span className="text-[11px] text-sidebar-muted truncate">
                {currentUser.department || currentUser.email}
              </span>
            </div>
          </div>
          <button
            type="button"
            onClick={logout}
            title="Sign out"
            aria-label="Sign out"
            className="p-2 rounded bg-sidebar-surface hover:bg-slate-700 text-sidebar-muted hover:text-white transition-colors"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex bg-light-surface text-light-on-surface">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex w-64 shrink-0 min-h-screen bg-sidebar text-on-sidebar flex-col sticky top-0 h-screen">
        {renderSidebarContent()}
      </aside>

      {/* Mobile Drawer */}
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

      {/* Interactive First-Time / On-Demand User Guide */}
      <UserGuideModal />

      {/* Main Workspace */}
      <div className="flex-1 min-w-0 flex flex-col">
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
                title="Current Date & Time"
                className="hidden md:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-light-surface-container-low border border-light-outline-variant text-xs font-mono font-semibold text-light-on-surface tabular-nums"
              >
                <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
                <Clock className="w-3.5 h-3.5 text-light-primary" />
                <span>{liveClock}</span>
              </div>
            )}
            <button
              type="button"
              onClick={openGuide}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded border border-light-outline-variant text-xs font-semibold hover:bg-light-surface-container-low"
            >
              <HelpCircle className="w-4 h-4 text-light-primary" />
              <span className="hidden sm:inline">User Guide</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveSection("create-exam")}
              className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded bg-light-surface-container-lowest text-light-on-surface border border-light-outline-variant hover:bg-light-surface-container-low text-xs sm:text-sm font-semibold transition-colors"
            >
              <FilePlus2 className="w-4 h-4 text-light-primary" />
              <span className="hidden sm:inline">New Exam</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveSection("live-scanner")}
              className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded bg-light-primary text-light-on-primary hover:bg-light-primary-container text-xs sm:text-sm font-semibold transition-colors shadow-sm"
            >
              <ScanLine className="w-4 h-4" />
              <span>Scan Papers</span>
            </button>
          </div>
        </header>

        {/* Toast Notification */}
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
