"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  BarChart3,
  BookOpen,
  CheckCircle2,
  Clock,
  CreditCard,
  FilePlus2,
  Flag,
  HelpCircle,
  LayoutDashboard,
  Loader2,
  LogOut,
  Megaphone,
  Menu,
  ScanLine,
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
  showQuotaBadge?: boolean;
  adminOnly?: boolean;
}

const BASE_NAV_ITEMS: NavItemDef[] = [
  { id: "dashboard", label: "Dashboard", icon: LayoutDashboard },
  { id: "create-exam", label: "Exams & Marking", icon: FilePlus2 },
  { id: "live-scanner", label: "Scan Papers", icon: ScanLine },
  { id: "grading-review", label: "Review Papers", icon: Flag, showReviewBadge: true },
  { id: "analytics", label: "Results & Reports", icon: BarChart3 },
  { id: "pricing", label: "Plans & Quota", icon: CreditCard, showQuotaBadge: true },
  { id: "owner-admin", label: "Owner Console", icon: Shield, adminOnly: true },
];

const SECTION_TITLES: Record<NavSection, string> = {
  dashboard: "Dashboard",
  "create-exam": "Exams & Marking Scheme",
  "live-scanner": "Scan Student Papers",
  "grading-review": "Review Graded Papers",
  analytics: "Class Results & Reports",
  pricing: "Subscription Plans & Scan Quota",
  "owner-admin": "Owner Control Center",
};

function SidebarNavWithSlidingPills({
  items,
  activeSection,
  onSelect,
  pendingReviewCount,
  quotaBadgeText,
}: {
  items: NavItemDef[];
  activeSection: NavSection;
  onSelect: (id: NavSection) => void;
  pendingReviewCount: number;
  quotaBadgeText: string | null;
}) {
  const navRef = useRef<HTMLElement | null>(null);
  const btnRefs = useRef<Record<string, HTMLButtonElement | null>>({});

  const [activePill, setActivePill] = useState<{ top: number; height: number } | null>(
    null
  );
  const [hoverPill, setHoverPill] = useState<{
    top: number;
    height: number;
    visible: boolean;
  }>({ top: 0, height: 42, visible: false });

  useEffect(() => {
    const activeBtn = btnRefs.current[activeSection];
    if (activeBtn) {
      setActivePill({
        top: activeBtn.offsetTop,
        height: activeBtn.offsetHeight,
      });
    }
  }, [activeSection, items.length]);

  return (
    <nav
      ref={navRef}
      aria-label="Primary navigation"
      onMouseLeave={() => setHoverPill((prev) => ({ ...prev, visible: false }))}
      className="relative flex flex-col gap-1.5"
    >
      {/* Vintra-style Pointer-Following Hover Pill (0.14s cubic-bezier(.22,1,.36,1)) */}
      <span
        aria-hidden="true"
        style={{
          transform: `translateY(${hoverPill.top}px)`,
          height: `${hoverPill.height}px`,
          opacity: hoverPill.visible ? 1 : 0,
          transition:
            "transform 0.14s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.14s linear",
        }}
        className="pointer-events-none absolute left-0 right-0 rounded-md bg-white/[0.07]"
      />

      {/* Vintra-style Sliding Active Pill (0.3s cubic-bezier(.22,1,.36,1)) */}
      {activePill && (
        <span
          aria-hidden="true"
          style={{
            transform: `translateY(${activePill.top}px)`,
            height: `${activePill.height}px`,
            transition: "transform 0.3s cubic-bezier(0.22, 1, 0.36, 1)",
          }}
          className="pointer-events-none absolute left-0 right-0 rounded-md bg-light-primary-container shadow-sm"
        />
      )}

      {items.map((item) => {
        const Icon = item.icon;
        const isActive = activeSection === item.id;
        return (
          <button
            key={item.id}
            ref={(el) => {
              btnRefs.current[item.id] = el;
            }}
            type="button"
            onMouseEnter={(e) => {
              const btn = e.currentTarget;
              setHoverPill({
                top: btn.offsetTop,
                height: btn.offsetHeight,
                visible: true,
              });
            }}
            onClick={() => onSelect(item.id)}
            className={`relative z-10 flex items-center justify-between gap-2 px-3 py-2.5 rounded-md text-sm font-semibold transition-colors ${
              isActive
                ? "text-light-on-primary-container"
                : "text-on-sidebar-surface hover:text-white"
            }`}
          >
            <span className="flex items-center gap-2.5">
              <Icon className="w-[18px] h-[18px]" />
              <span>{item.label}</span>
            </span>

            {item.showReviewBadge && pendingReviewCount > 0 && (
              <span className="vintra-ping-dot px-2 py-0.5 rounded-full text-[11px] font-bold tabular-nums bg-light-amber-container text-light-on-amber-container">
                {pendingReviewCount}
              </span>
            )}

            {item.showQuotaBadge && quotaBadgeText && (
              <span className="px-2 py-0.5 rounded-full text-[10px] font-mono font-bold tabular-nums bg-slate-800 text-sky-300 border border-slate-700">
                {quotaBadgeText}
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
    quota,
    appConfig,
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

  const isAdmin = currentUser?.role === "admin";
  const visibleNavItems = useMemo(
    () =>
      BASE_NAV_ITEMS.filter(
        (item) => !item.adminOnly || isAdmin || activeSection === "owner-admin"
      ),
    [isAdmin, activeSection]
  );

  if (loading) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center gap-3 bg-light-surface text-light-on-surface">
        <img
          src="/logo-256.png?v=3"
          alt="ExamVision AI"
          className="w-14 h-14 object-contain"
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

  const quotaBadgeText = isAdmin
    ? "∞"
    : quota
    ? `${quota.remaining} left`
    : null;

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
            src="/logo-256.png?v=3"
            alt="ExamVision AI Logo"
            className="w-10 h-10 object-contain shrink-0"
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

        {/* Primary Navigation with Vintra Sliding Pills */}
        <SidebarNavWithSlidingPills
          items={visibleNavItems}
          activeSection={activeSection}
          onSelect={(id) => {
            setActiveSection(id);
            setMobileMenuOpen(false);
          }}
          pendingReviewCount={pendingReviewCount}
          quotaBadgeText={quotaBadgeText}
        />
      </div>

      {/* Bottom Quota Meter + User Guide + Teacher Account Profile + Sign Out */}
      <div className="flex flex-col gap-2.5">
        {quota && !isAdmin && (
          <button
            type="button"
            onClick={() => {
              setActiveSection("pricing");
              setMobileMenuOpen(false);
            }}
            className="px-3 py-2.5 rounded-md bg-sidebar-surface/90 hover:bg-sidebar-surface border border-slate-700/70 text-left flex flex-col gap-1.5 transition-colors"
          >
            <div className="flex items-center justify-between text-[11px] font-semibold">
              <span className="text-on-sidebar-surface">{quota.planLabel}</span>
              <span className="font-mono text-sky-300 tabular-nums">
                {quota.remaining}/{quota.limit} left
              </span>
            </div>
            <div className="w-full h-1.5 rounded-full bg-slate-800 overflow-hidden">
              <div
                className={`h-full rounded-full transition-all duration-500 ${
                  quota.remaining <= 2 ? "bg-amber-400" : "bg-sky-400"
                }`}
                style={{
                  width: `${Math.min(
                    100,
                    Math.round((quota.used / Math.max(1, quota.limit)) * 100)
                  )}%`,
                }}
              />
            </div>
            <span className="text-[10px] text-sidebar-muted">
              {quota.isDailyLimited
                ? "Free daily scans · Tap to upgrade ($10/mo)"
                : `Monthly scan pool · Tap to manage`}
            </span>
          </button>
        )}

        <button
          type="button"
          onClick={() => {
            setMobileMenuOpen(false);
            openGuide();
          }}
          className="flex items-center gap-2.5 px-3 py-2 rounded-md bg-sidebar-surface/70 hover:bg-sidebar-surface border border-slate-700/60 text-xs font-semibold text-on-sidebar-surface transition-colors"
        >
          <BookOpen className="w-4 h-4 text-sky-400 shrink-0" />
          <span>User Guide &amp; Help</span>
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
                {isAdmin ? "Owner · Admin" : currentUser.department || currentUser.email}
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

      <UserGuideModal />

      {/* Main Workspace */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Live Owner-Controlled Announcement / Maintenance Banner */}
        {(appConfig.maintenanceMode || appConfig.announcementBanner) && (
          <div
            className={`px-4 py-2 text-xs font-semibold flex items-center justify-center gap-2 ${
              appConfig.maintenanceMode
                ? "bg-amber-100 text-amber-950 border-b border-amber-300"
                : "bg-light-primary text-white"
            }`}
          >
            <Megaphone className="w-3.5 h-3.5 shrink-0" />
            <span>
              {appConfig.maintenanceMode
                ? "Scheduled maintenance is underway — some actions may be temporarily slower."
                : appConfig.announcementBanner}
            </span>
          </div>
        )}

        <header className="sticky top-0 z-20 bg-light-surface-container-lowest/90 backdrop-blur-md border-b border-light-outline-variant px-4 sm:px-6 py-3 flex items-center justify-between gap-3">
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
              src="/logo-256.png?v=3"
              alt="ExamVision AI"
              className="w-8 h-8 object-contain shrink-0"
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
