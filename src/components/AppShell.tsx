"use client";

import React, { useEffect, useRef, useState } from "react";
import {
  BarChart3,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  FileText,
  HelpCircle,
  LayoutDashboard,
  Loader2,
  LogOut,
  Megaphone,
  Menu,
  Plus,
  ScanLine,
  Settings,
  Shield,
  X,
} from "lucide-react";
import { useExamVision } from "@/context/ExamVisionContext";
import { AuthScreen } from "@/components/AuthScreen";
import { UserGuideModal } from "@/components/UserGuideModal";
import { NavSection } from "@/types/exam";

interface NavItemDef {
  id: NavSection;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  showReviewBadge?: boolean;
}

export const MAIN_NAV_ITEMS: NavItemDef[] = [
  { id: "dashboard", label: "Overview", icon: LayoutDashboard },
  { id: "create-exam", label: "Exams", icon: FileText },
  { id: "live-scanner", label: "Scan & Grade", icon: ScanLine },
  { id: "grading-review", label: "Review Queue", icon: ClipboardCheck, showReviewBadge: true },
  { id: "analytics", label: "Results & Reports", icon: BarChart3 },
  { id: "settings", label: "Settings", icon: Settings },
  { id: "help", label: "Help", icon: HelpCircle },
];

export const SECTION_TITLES: Record<NavSection, string> = {
  dashboard: "Overview",
  "create-exam": "Exams",
  "live-scanner": "Scan & Grade",
  "grading-review": "Review Queue",
  analytics: "Results & Reports",
  settings: "Settings",
  help: "Help",
  pricing: "Settings",
  "owner-admin": "Administration",
};

function SidebarNav({
  items,
  activeSection,
  onSelect,
  pendingReviewCount,
}: {
  items: NavItemDef[];
  activeSection: NavSection;
  onSelect: (id: NavSection) => void;
  pendingReviewCount: number;
}) {
  const btnRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const [activePill, setActivePill] = useState<{ top: number; height: number } | null>(null);
  const normalizedActive: NavSection = activeSection === "pricing" ? "settings" : activeSection;

  useEffect(() => {
    const activeBtn = btnRefs.current[normalizedActive];
    if (activeBtn) {
      setActivePill({ top: activeBtn.offsetTop, height: activeBtn.offsetHeight });
    } else {
      setActivePill(null);
    }
  }, [normalizedActive, items.length]);

  return (
    <nav aria-label="Primary navigation" className="relative flex flex-col gap-1">
      {activePill && (
        <span
          aria-hidden="true"
          style={{
            transform: `translateY(${activePill.top}px)`,
            height: `${activePill.height}px`,
            transition: "transform 0.24s cubic-bezier(0.22, 1, 0.36, 1)",
          }}
          className="pointer-events-none absolute left-0 right-0 rounded-md bg-gradient-to-r from-blue-600 to-indigo-600 shadow-sm"
        />
      )}

      {items.map((item) => {
        const Icon = item.icon;
        const isActive = normalizedActive === item.id;
        return (
          <button
            key={item.id}
            ref={(el) => {
              btnRefs.current[item.id] = el;
            }}
            type="button"
            aria-current={isActive ? "page" : undefined}
            onClick={() => onSelect(item.id)}
            className={`relative z-10 flex items-center justify-between gap-2.5 px-3 py-2.5 rounded-md text-sm font-medium transition-colors ${
              isActive
                ? "text-white font-semibold"
                : "text-slate-300 hover:text-white hover:bg-white/[0.06]"
            }`}
          >
            <span className="flex items-center gap-3 min-w-0">
              <Icon className={`w-[18px] h-[18px] shrink-0 ${isActive ? "text-white" : "text-slate-400"}`} />
              <span className="truncate">{item.label}</span>
            </span>

            {item.showReviewBadge && pendingReviewCount > 0 && (
              <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold tabular-nums bg-amber-400/20 text-amber-300 border border-amber-400/30">
                {pendingReviewCount}
              </span>
            )}
          </button>
        );
      })}
    </nav>
  );
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const {
    activeSection,
    setActiveSection,
    submissions,
    currentUser,
    appConfig,
    loading,
    stateError,
    refreshState,
    logout,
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
          hour: "2-digit",
          minute: "2-digit",
        })
      );
    };
    updateClock();
    const id = setInterval(updateClock, 15000);
    return () => clearInterval(id);
  }, []);

  const isAdmin = currentUser?.role === "admin";
  const showAdminLink = isAdmin;

  if (stateError && !currentUser) {
    return (
      <main className="grid min-h-screen place-content-center gap-4 p-6 text-center">
        <p role="alert">The workspace could not be loaded. Check your connection.</p>
        <button type="button" className="font-semibold underline" onClick={() => void refreshState()}>Retry loading workspace</button>
      </main>
    );
  }

  if (loading) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center gap-3 bg-slate-50 text-slate-900">
        <img
          src="/logo-256.png?v=3"
          alt="ExamVision AI"
          className="w-12 h-12 object-contain"
        />
        <div className="flex items-center gap-2 text-sm font-medium text-slate-600">
          <Loader2 className="w-4 h-4 animate-spin text-indigo-600" />
          <span>Loading ExamVision AI workspace...</span>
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
    <div className="flex flex-col justify-between h-full px-3.5 py-5">
      <div className="flex flex-col gap-6 min-h-0">
        {/* Brand Lockup */}
        <button
          type="button"
          onClick={() => {
            setActiveSection("dashboard");
            setMobileMenuOpen(false);
          }}
          className="flex items-center gap-3 px-2 py-1 text-left rounded-lg hover:bg-white/[0.05] transition-colors"
        >
          <img
            src="/logo-256.png?v=3"
            alt="ExamVision AI"
            className="w-9 h-9 object-contain shrink-0"
          />
          <div className="flex flex-col min-w-0">
            <span className="font-headline text-[16px] font-bold tracking-tight text-white leading-tight truncate">
              ExamVision AI
            </span>
            <span className="text-[11px] font-medium text-slate-400 truncate">
              AI Grading Workspace
            </span>
          </div>
        </button>

        {/* Primary Teacher Navigation */}
        <div className="flex flex-col gap-5 overflow-y-auto pr-0.5">
          <div>
            <p className="px-3 mb-2 text-[10px] font-semibold uppercase tracking-[0.1em] text-slate-500">
              Workspace
            </p>
            <SidebarNav
              items={MAIN_NAV_ITEMS}
              activeSection={activeSection}
              onSelect={(id) => {
                setActiveSection(id);
                setMobileMenuOpen(false);
              }}
              pendingReviewCount={pendingReviewCount}
            />
          </div>

          {showAdminLink && (
            <div className="pt-4 border-t border-slate-800/90">
              <p className="px-3 mb-2 text-[10px] font-semibold uppercase tracking-[0.1em] text-slate-500">
                Restricted
              </p>
              <button
                type="button"
                aria-current={activeSection === "owner-admin" ? "page" : undefined}
                onClick={() => {
                  setActiveSection("owner-admin");
                  setMobileMenuOpen(false);
                }}
                className={`w-full flex items-center justify-between gap-2.5 px-3 py-2.5 rounded-md text-sm font-medium transition-colors ${
                  activeSection === "owner-admin"
                    ? "bg-gradient-to-r from-blue-600 to-indigo-600 text-white font-semibold shadow-sm"
                    : "text-slate-300 hover:text-white hover:bg-white/[0.06]"
                }`}
              >
                <span className="flex items-center gap-3">
                  <Shield className="w-[18px] h-[18px] shrink-0" />
                  <span>Administration</span>
                </span>
                <span className="text-[10px] font-semibold uppercase tracking-wide px-1.5 py-0.5 rounded bg-slate-800 text-slate-300">
                  Admin
                </span>
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Account Footer */}
      <div className="pt-4 border-t border-slate-800/90 flex items-center justify-between gap-2 px-1">
        <button
          type="button"
          onClick={() => {
            setActiveSection("settings");
            setMobileMenuOpen(false);
          }}
          className="flex items-center gap-2.5 min-w-0 text-left hover:opacity-90 transition-opacity"
        >
          <div className="w-9 h-9 rounded-full bg-indigo-500/20 border border-indigo-400/30 text-indigo-200 font-semibold text-xs flex items-center justify-center shrink-0">
            {initials}
          </div>
          <div className="min-w-0">
            <p className="text-xs font-semibold text-white truncate">
              {currentUser.name}
            </p>
            <p className="text-[11px] text-slate-400 truncate">
              {isAdmin ? "Administrator" : currentUser.department || "Educator"}
            </p>
          </div>
        </button>

        <button
          type="button"
          onClick={logout}
          title="Sign out"
          aria-label="Sign out"
          className="p-2 rounded-md text-slate-400 hover:text-white hover:bg-white/[0.08] transition-colors shrink-0"
        >
          <LogOut className="w-4 h-4" />
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex bg-slate-50 text-slate-900">
      {/* Desktop Deep-Navy Sidebar */}
      <aside className="hidden lg:flex lg:flex-col w-64 shrink-0 bg-sidebar border-r border-slate-800/80 sticky top-0 h-screen">
        {renderSidebarContent()}
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-50 lg:hidden flex"
          role="dialog"
          aria-modal="true"
          aria-label="Navigation menu"
        >
          <div
            className="fixed inset-0 bg-slate-950/60 backdrop-blur-[2px]"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside className="relative z-10 w-72 max-w-[85vw] bg-sidebar h-full shadow-2xl flex flex-col">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(false)}
              aria-label="Close navigation menu"
              className="absolute top-4 right-3 p-1.5 rounded-md text-slate-400 hover:text-white hover:bg-white/10"
            >
              <X className="w-5 h-5" />
            </button>
            {renderSidebarContent()}
          </aside>
        </div>
      )}

      {/* Main Workspace Area */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Bar */}
        <header className="sticky top-0 z-30 h-16 bg-white/90 backdrop-blur-md border-b border-slate-200/90 px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden p-2 -ml-1 rounded-md text-slate-600 hover:text-slate-900 hover:bg-slate-100"
            >
              <Menu className="w-5 h-5" />
            </button>

            <div className="flex items-center gap-2 min-w-0">
              <span className="hidden sm:inline text-xs font-medium text-slate-400">
                ExamVision AI
              </span>
              <span className="hidden sm:inline text-slate-300">/</span>
              <h1 className="font-headline text-base sm:text-lg font-semibold text-slate-900 truncate">
                {SECTION_TITLES[activeSection] || "Overview"}
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            {liveClock && (
              <div className="hidden md:flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-slate-100/80 border border-slate-200/80 text-xs font-medium text-slate-600 tabular-nums">
                <Clock className="w-3.5 h-3.5 text-slate-400" />
                <span>{liveClock}</span>
              </div>
            )}

            {activeSection !== "create-exam" && (
              <button
                type="button"
                onClick={() => setActiveSection("create-exam")}
                className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold transition-colors"
              >
                <Plus className="w-3.5 h-3.5 text-indigo-600" />
                <span>New Exam</span>
              </button>
            )}

            {activeSection !== "live-scanner" && (
              <button
                type="button"
                onClick={() => setActiveSection("live-scanner")}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold shadow-saas-sm transition-colors"
              >
                <ScanLine className="w-3.5 h-3.5" />
                <span className="hidden xs:inline sm:inline">Scan &amp; Grade</span>
              </button>
            )}
          </div>
        </header>

        {stateError && <div role="alert" className="bg-amber-100 p-3 text-amber-950">
          Saved changes may not be visible.{" "}
          <button type="button" className="underline" onClick={() => void refreshState()}>Retry loading workspace</button>
        </div>}
        {/* Optional Admin Announcement Banner */}
        {appConfig.announcementBanner?.trim() && (
          <div className="bg-indigo-50 border-b border-indigo-100 px-4 sm:px-6 lg:px-8 py-2.5 flex items-center gap-2.5 text-xs font-medium text-indigo-900">
            <Megaphone className="w-4 h-4 text-indigo-600 shrink-0" />
            <span className="truncate">{appConfig.announcementBanner}</span>
          </div>
        )}

        {/* Page Content */}
        <main className="flex-1 w-full max-w-[1360px] mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-7">
          {children}
        </main>
      </div>

      {/* Interactive User Guide Modal */}
      <UserGuideModal />

      {/* Toast Notification */}
      {toastMessage && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-5 right-5 z-50 max-w-sm bg-slate-900 text-white px-4 py-3 rounded-lg shadow-xl border border-slate-700/80 flex items-center gap-2.5 text-sm font-medium"
        >
          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          <span>{toastMessage}</span>
        </div>
      )}
    </div>
  );
}
